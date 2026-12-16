import {
  BufferJSON,
  proto,
  type WAMessage,
  type AnyMessageContent,
  type MiscMessageGenerationOptions,
} from "@whiskeysockets/baileys";
import { generateLog } from "../utils/logger";
import { sock } from "../core/bot";
import { getDb } from "./database";
import { InspectService } from "./inspect-service";
import { SnipeStore, unwrapViewOnceMessage } from "./snipe-store";

interface SendTask {
  jid: string;
  content: AnyMessageContent;
  options?: MiscMessageGenerationOptions;
  resolve: (msg: WAMessage | undefined) => void;
  reject: (err: unknown) => void;
}

/**
 * SQLite-backed message store with hot in-memory LRU cache,
 * Bun 1.4 memoryPressure cache eviction, and anti-spam send queue.
 */
export class Messages {
  private static cache = new Map<string, WAMessage>();
  private static cacheLimit = 500;
  private static dbLimit = 50_000;
  private static memoryPressureBound = false;
  public static pendingDeletes = new Map<
    string,
    ReturnType<typeof setTimeout>
  >();

  private static sendQueue: SendTask[] = [];
  private static isQueueProcessing = false;
  private static lastSentAt = 0;

  private constructor() {}

  private static pruneDbIfNeeded(): void {
    const db = getDb();
    const row = db.query("SELECT COUNT(*) as total FROM messages").get() as {
      total: number;
    };
    if (row && row.total > this.dbLimit) {
      const excess = row.total - this.dbLimit;
      db.query(
        `DELETE FROM messages WHERE id IN (
           SELECT id FROM messages ORDER BY timestamp ASC LIMIT ?1
         )`,
      ).run(excess);
    }
  }

  public static add(message: WAMessage): void {
    const id = message.key?.id;
    if (!id || !message.message) return;

    if (this.pendingDeletes.has(id)) {
      clearTimeout(this.pendingDeletes.get(id)!);
      this.pendingDeletes.delete(id);
    }

    if (this.cache.size >= this.cacheLimit) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey) this.cache.delete(oldestKey);
    }
    this.cache.set(id, message);

    try {
      const db = getDb();
      const ts =
        typeof message.messageTimestamp === "number"
          ? message.messageTimestamp
          : Number(message.messageTimestamp ?? Math.floor(Date.now() / 1000));

      db.query(
        `INSERT OR REPLACE INTO messages (id, remote_jid, from_me, timestamp, payload)
         VALUES (?1, ?2, ?3, ?4, ?5)`,
      ).run(
        id,
        message.key.remoteJid ?? null,
        message.key.fromMe ? 1 : 0,
        ts,
        JSON.stringify(
          {
            key: message.key,
            message: message.message,
            messageTimestamp: message.messageTimestamp,
            pushName: message.pushName,
          },
          BufferJSON.replacer,
        ),
      );
    } catch (error) {
      generateLog(
        { type: "error", system: "MessageStore" },
        "Failed to persist message to SQLite:",
        error,
      );
    }
  }

  public static scheduleDelete(id: string): void {
    if (this.pendingDeletes.has(id)) {
      clearTimeout(this.pendingDeletes.get(id)!);
    }

    const timer = setTimeout(() => {
      this.cache.delete(id);
      this.pendingDeletes.delete(id);
      try {
        getDb().query("DELETE FROM messages WHERE id = ?1").run(id);
      } catch {
        // Ignore
      }
    }, 10_000);

    this.pendingDeletes.set(id, timer);
  }

  public static async get(id: string): Promise<WAMessage | undefined> {
    let found = this.cache.get(id);
    if (!found) {
      try {
        const row = getDb()
          .query<{ payload: string }, [string]>(
            "SELECT payload FROM messages WHERE id = ?1",
          )
          .get(id);
        if (row) {
          found = JSON.parse(row.payload, BufferJSON.reviver) as WAMessage;
          this.cache.set(id, found);
        }
      } catch (error) {
        generateLog(
          { type: "error", system: "MessageStore" },
          `Error reading message ${id} from SQLite:`,
          error,
        );
      }
    }
    return found;
  }

  public static listRecentByChat(
    remoteJid: string,
    limit = 15,
    excludeId?: string,
  ): WAMessage[] {
    try {
      const safeLimit = Math.max(1, Math.min(limit, 50));
      const rows = excludeId
        ? getDb()
            .query<{ payload: string }, [string, string, number]>(
              `SELECT payload FROM messages
               WHERE remote_jid = ?1 AND id != ?2
               ORDER BY timestamp DESC, rowid DESC
               LIMIT ?3`,
            )
            .all(remoteJid, excludeId, safeLimit)
        : getDb()
            .query<{ payload: string }, [string, number]>(
              `SELECT payload FROM messages
               WHERE remote_jid = ?1
               ORDER BY timestamp DESC, rowid DESC
               LIMIT ?2`,
            )
            .all(remoteJid, safeLimit);

      const results: WAMessage[] = [];
      for (const row of rows) {
        try {
          results.push(
            JSON.parse(row.payload, BufferJSON.reviver) as WAMessage,
          );
        } catch {
          // Skip malformed rows
        }
      }
      return results;
    } catch (error) {
      generateLog(
        { type: "error", system: "MessageStore" },
        `Error listing recent messages for ${remoteJid}:`,
        error,
      );
      return [];
    }
  }

  public static clearAll(): void {
    this.cache.clear();
    try {
      getDb().exec("DELETE FROM messages;");
    } catch {
      // Ignore
    }
  }

  private static async processQueue(): Promise<void> {
    if (this.isQueueProcessing) return;
    this.isQueueProcessing = true;

    while (this.sendQueue.length > 0) {
      const task = this.sendQueue.shift()!;
      try {
        const minGapMs =
          this.sendQueue.length >= 5
            ? 1200 + Math.floor(Math.random() * 800)
            : 850 + Math.floor(Math.random() * 600);
        const elapsed = Date.now() - this.lastSentAt;
        if (this.lastSentAt > 0 && elapsed < minGapMs) {
          await Bun.sleep(minGapMs - elapsed);
        }

        const sentMsg = await sock.sendMessage(
          task.jid,
          task.content,
          task.options,
        );
        task.resolve(sentMsg);
      } catch (error) {
        generateLog(
          { type: "error", system: "MessageQueue" },
          `Failed to send message to ${task.jid}:`,
          error,
        );
        task.reject(error);
      } finally {
        this.lastSentAt = Date.now();
      }
    }

    this.isQueueProcessing = false;
  }

  public static send(
    jid: string,
    content: AnyMessageContent,
    _isSystemMsg = true,
    options?: MiscMessageGenerationOptions,
  ): Promise<WAMessage | undefined> {
    return new Promise((resolve, reject) => {
      if (!sock || typeof sock.sendMessage !== "function") {
        return reject(
          new Error(
            "MessageStore is not bound to an active socket yet. Cannot send message.",
          ),
        );
      }

      this.sendQueue.push({ jid, content, options, resolve, reject });
      if (!this.isQueueProcessing) {
        this.processQueue();
      }
    });
  }

  public static async bind(limit = 50_000): Promise<void> {
    this.dbLimit = limit;
    getDb();
    this.pruneDbIfNeeded();

    if (!this.memoryPressureBound) {
      this.memoryPressureBound = true;
      (process as NodeJS.EventEmitter).on("memoryPressure", () => {
        const half = Math.floor(this.cache.size / 2);
        let removed = 0;
        for (const key of this.cache.keys()) {
          if (removed >= half) break;
          this.cache.delete(key);
          removed++;
        }
        generateLog(
          { type: "warn", system: "MessageStore" },
          `Memory pressure: evicted ${removed} cached messages.`,
        );
      });
    }

    sock.ev.on("messages.upsert", async ({ messages }) => {
      for (const msg of messages) {
        if (!msg?.message) continue;

        const innerMsg = msg.message.ephemeralMessage?.message || msg.message;
        const protocolMsg = innerMsg?.protocolMessage;

        // Tangkap pesan yang dihapus (REVOKE) sebelum hilang
        if (
          protocolMsg?.type === proto.Message.ProtocolMessage.Type.REVOKE &&
          protocolMsg.key?.id
        ) {
          const targetId = protocolMsg.key.id;
          const chatJid = protocolMsg.key.remoteJid || msg.key.remoteJid;
          const deletedBy =
            msg.key.participant ||
            (msg.key.fromMe ? "me" : msg.key.remoteJid) ||
            null;
          const original = await this.get(targetId);
          if (original && chatJid) {
            SnipeStore.recordDeleted(chatJid, original, deletedBy);
          }
          continue;
        }

        // Tangkap media sekali lihat (view-once) saat masuk
        if (msg.key.remoteJid && unwrapViewOnceMessage(msg.message)) {
          SnipeStore.recordViewOnce(msg.key.remoteJid, msg);
        }

        this.add(msg);

        // Hook pasif untuk .inspect watch (one-shot, anti-spam)
        void InspectService.handleIncomingMessage(msg);
      }
    });

    sock.ev.on("messaging-history.set", ({ messages }) => {
      const db = getDb();
      const stmt = db.query(
        `INSERT OR IGNORE INTO messages (id, remote_jid, from_me, timestamp, payload)
         VALUES (?1, ?2, ?3, ?4, ?5)`,
      );
      const tx = db.transaction(() => {
        for (const msg of messages) {
          if (!msg.key?.id || !msg.message) continue;
          const ts =
            typeof msg.messageTimestamp === "number"
              ? msg.messageTimestamp
              : Number(msg.messageTimestamp ?? Math.floor(Date.now() / 1000));
          stmt.run(
            msg.key.id,
            msg.key.remoteJid ?? null,
            msg.key.fromMe ? 1 : 0,
            ts,
            JSON.stringify(
              {
                key: msg.key,
                message: msg.message,
                messageTimestamp: msg.messageTimestamp,
              },
              BufferJSON.replacer,
            ),
          );
        }
      });
      tx();
      this.pruneDbIfNeeded();
      generateLog(
        { type: "info", system: "MessageStore" },
        `Synced ${messages.length} historical messages into SQLite.`,
      );
    });

    sock.ev.on("messages.delete", async (deleteInfo) => {
      if ("keys" in deleteInfo) {
        for (const key of deleteInfo.keys) {
          if (!key.id) continue;
          const original = await this.get(key.id);
          const chatJid = key.remoteJid || original?.key?.remoteJid;
          if (original && chatJid) {
            SnipeStore.recordDeleted(
              chatJid,
              original,
              key.participant ?? null,
            );
          }
          this.scheduleDelete(key.id);
        }
      }
    });

    generateLog(
      { type: "success", system: "MessageStore" },
      "SQLite message store bound.",
    );
  }
}

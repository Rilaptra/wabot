import path from "node:path";
import type {
  WAMessage,
  WAMessageKey,
  proto,
  AnyMessageContent,
  MiscMessageGenerationOptions,
} from "@whiskeysockets/baileys";
import { generateLog } from "../utils/logger";
import { sock } from "../core/bot";

interface MinimalMessage {
  key: WAMessageKey;
  message: proto.IMessage | null | undefined;
  messageTimestamp: number | Long | null | undefined;
}

interface SendTask {
  jid: string;
  content: AnyMessageContent;
  options?: MiscMessageGenerationOptions;
  resolve: (msg: WAMessage | undefined) => void;
  reject: (err: unknown) => void;
}

/**
 * A static class to store recent messages, with persistence and a smart sending queue.
 */
export class Messages {
  private static store = new Map<string, WAMessage>();
  private static limit: number = 200;
  private static dbPath = path.join(process.cwd(), "messages.json");
  private static saveTimeout: ReturnType<typeof setTimeout> | null = null;
  private static memoryPressureBound = false;
  public static pendingDeletes = new Map<
    string,
    ReturnType<typeof setTimeout>
  >();

  private static sendQueue: SendTask[] = [];
  private static isQueueProcessing = false;

  private constructor() {}

  private static toMinimalMessage(msg: WAMessage): MinimalMessage {
    return {
      key: msg.key,
      message: msg.message,
      messageTimestamp: msg.messageTimestamp,
    };
  }

  private static saveStore() {
    if (this.saveTimeout) clearTimeout(this.saveTimeout);
    this.saveTimeout = setTimeout(async () => {
      try {
        const messagesToSave = Array.from(this.store.values()).map(
          this.toMinimalMessage,
        );
        await Bun.write(this.dbPath, JSON.stringify(messagesToSave));
      } catch (error) {
        generateLog(
          { type: "error", system: "MessageStore" },
          "Failed to save message store:",
          error,
        );
      }
    }, 1000);
  }

  private static async loadStore() {
    try {
      const file = Bun.file(this.dbPath);
      if (!(await file.exists())) {
        generateLog(
          { type: "info", system: "MessageStore" },
          "messages.json not found. Starting fresh.",
        );
        return;
      }

      const messages = (await file.json()) as MinimalMessage[];
      const recentMessages = messages.slice(-this.limit);
      for (const msg of recentMessages) {
        if (msg.key?.id) {
          this.store.set(msg.key.id, msg as WAMessage);
        }
      }
      generateLog(
        { type: "info", system: "MessageStore" },
        `Loaded ${this.store.size} messages from disk.`,
      );
    } catch (error) {
      generateLog(
        { type: "error", system: "MessageStore" },
        "Failed to load message store:",
        error,
      );
    }
  }

  public static scheduleDelete(id: string) {
    if (this.pendingDeletes.has(id)) {
      clearTimeout(this.pendingDeletes.get(id)!);
    }

    generateLog(
      { type: "warn", system: "MessageStore" },
      `Message ${id} scheduled for deletion in 10s.`,
    );

    const timer = setTimeout(() => {
      this.store.delete(id);
      this.pendingDeletes.delete(id);
      generateLog(
        { type: "info", system: "MessageStore" },
        `Message ${id} permanently deleted from store.`,
      );
      this.saveStore();
    }, 10000);

    this.pendingDeletes.set(id, timer);
  }

  public static add(message: WAMessage): void {
    const id = message.key?.id;
    if (!id || !message.message) {
      return;
    }

    if (this.pendingDeletes.has(id)) {
      clearTimeout(this.pendingDeletes.get(id)!);
      this.pendingDeletes.delete(id);
      generateLog(
        { type: "info", system: "MessageStore" },
        `Deletion for message ${id} cancelled as it was re-added.`,
      );
    }

    if (this.store.size >= this.limit) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey) this.store.delete(oldestKey);
    }
    this.store.set(id, message);
    this.saveStore();
  }

  public static async get(id: string): Promise<WAMessage | undefined> {
    let foundMessage = this.store.get(id);

    if (!foundMessage) {
      try {
        const file = Bun.file(this.dbPath);
        if (await file.exists()) {
          const messages = (await file.json()) as MinimalMessage[];
          foundMessage = messages.find((msg) => msg.key?.id === id) as
            WAMessage | undefined;

          if (foundMessage) {
            this.add(foundMessage);
            generateLog(
              { type: "info", system: "MessageStore" },
              `Fetched message ${id} from disk.`,
            );
          }
        }
      } catch (error) {
        generateLog(
          { type: "error", system: "MessageStore" },
          `Error reading store for get(${id}):`,
          error,
        );
      }
    }

    if (foundMessage && this.pendingDeletes.has(id)) {
      generateLog(
        { type: "info", system: "MessageStore" },
        `Access to message ${id} reset its deletion timer.`,
      );
      this.scheduleDelete(id);
    }

    return foundMessage;
  }

  private static async processQueue() {
    if (this.isQueueProcessing) return;
    this.isQueueProcessing = true;
    generateLog(
      { type: "info", system: "MessageQueue" },
      "Starting queue processing...",
    );

    while (this.sendQueue.length > 0) {
      const task = this.sendQueue.shift()!;

      try {
        if (this.sendQueue.length >= 100) {
          const randomDelay = Math.floor(Math.random() * 201) + 100;
          generateLog(
            { type: "warn", system: "MessageQueue" },
            `Queue is large (${this.sendQueue.length} items). Delaying for ${randomDelay}ms.`,
          );
          await Bun.sleep(randomDelay);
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
      }
    }

    this.isQueueProcessing = false;
    generateLog(
      { type: "info", system: "MessageQueue" },
      "Queue processing finished.",
    );
  }

  public static send(
    jid: string,
    content: AnyMessageContent,
    _isSystemMsg = true,
    options?: MiscMessageGenerationOptions,
  ): Promise<WAMessage | undefined> {
    return new Promise((resolve, reject) => {
      if (!sock) {
        return reject(
          new Error(
            "MessageStore is not bound to a socket yet. Cannot send message.",
          ),
        );
      }

      this.sendQueue.push({
        jid,
        content,
        options,
        resolve,
        reject,
      });

      if (!this.isQueueProcessing) {
        this.processQueue();
      }
    });
  }

  public static async bind(limit: number = 200): Promise<void> {
    this.limit = limit;
    await this.loadStore();

    if (!this.memoryPressureBound) {
      this.memoryPressureBound = true;
      (process as NodeJS.EventEmitter).on("memoryPressure", () => {
        const target = Math.floor(this.store.size / 2);
        let removed = 0;
        for (const key of this.store.keys()) {
          if (removed >= target) break;
          this.store.delete(key);
          removed++;
        }
        generateLog(
          { type: "warn", system: "MessageStore" },
          `Memory pressure detected: trimmed ${removed} cached messages.`,
        );
      });
    }

    generateLog(
      { type: "info", system: "MessageStore" },
      `Store bound with limit: ${this.limit}.`,
    );

    sock.ev.on("messages.upsert", ({ messages }) =>
      messages.forEach((msg) => this.add(msg)),
    );
    sock.ev.on("messaging-history.set", ({ messages }) => {
      generateLog(
        { type: "info", system: "MessageStore" },
        `Syncing ${messages.length} historical messages.`,
      );
      messages.forEach((msg) => this.add(msg));
    });
    sock.ev.on("messages.delete", (deleteInfo) => {
      if ("keys" in deleteInfo) {
        for (const key of deleteInfo.keys) {
          if (key.id) this.scheduleDelete(key.id);
        }
      }
    });

    generateLog(
      { type: "success", system: "MessageStore" },
      "Socket bound. Ready to handle sends and deletions gracefully.",
    );
  }
}

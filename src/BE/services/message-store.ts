import { promises as fs } from "fs";
import path from "path";
import {
  proto,
  AnyMessageContent,
  MiscMessageGenerationOptions,
} from "@whiskeysockets/baileys";
import { generateLog } from "../utils/logger.js";
import { sock } from "../core/bot.js";

/**
 * Interface for the minimal message structure to be saved in JSON.
 */
interface MinimalMessage {
  key: proto.IMessageKey;
  message: proto.IMessage | null | undefined;
  messageTimestamp: number | Long | null | undefined;
}

/**
 * Interface for a task in the send queue.
 */
interface SendTask {
  jid: string;
  content: AnyMessageContent;
  options?: MiscMessageGenerationOptions;
  resolve: (msg: proto.WebMessageInfo | undefined) => void;
  reject: (err: any) => void;
}

/**
 * A static class to store recent messages, with persistence and a smart sending queue.
 */
export class Messages {
  private static store = new Map<string, proto.IWebMessageInfo>();
  private static limit: number = 200;
  private static dbPath = path.join(process.cwd(), "messages.json");
  private static saveTimeout: NodeJS.Timeout | null = null;
  public static pendingDeletes = new Map<string, NodeJS.Timeout>();

  private static sendQueue: SendTask[] = [];
  private static isQueueProcessing = false;

  private constructor() {}

  private static toMinimalMessage(msg: proto.IWebMessageInfo): MinimalMessage {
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
          this.toMinimalMessage
        );
        await fs.writeFile(
          this.dbPath,
          JSON.stringify(messagesToSave, null, 2)
        );
      } catch (error) {
        generateLog(
          { type: "error", system: "MessageStore" },
          "Failed to save message store:",
          error
        );
      }
    }, 1000);
  }

  private static async loadStore() {
    try {
      const data = await fs.readFile(this.dbPath, "utf-8");
      const messages = JSON.parse(data) as MinimalMessage[];
      const recentMessages = messages.slice(-this.limit);
      for (const msg of recentMessages) {
        if (msg.key.id) {
          this.store.set(msg.key.id, msg as proto.IWebMessageInfo);
        }
      }
      generateLog(
        { type: "info", system: "MessageStore" },
        `Loaded ${this.store.size} messages from disk.`
      );
    } catch (error: any) {
      if (error.code === "ENOENT") {
        generateLog(
          { type: "info", system: "MessageStore" },
          "messages.json not found. Starting fresh."
        );
      } else {
        generateLog(
          { type: "error", system: "MessageStore" },
          "Failed to load message store:",
          error
        );
      }
    }
  }

  public static scheduleDelete(id: string) {
    if (this.pendingDeletes.has(id)) {
      clearTimeout(this.pendingDeletes.get(id)!);
    }

    generateLog(
      { type: "warn", system: "MessageStore" },
      `Message ${id} scheduled for deletion in 10s.`
    );

    const timer = setTimeout(() => {
      this.store.delete(id);
      this.pendingDeletes.delete(id);
      generateLog(
        { type: "info", system: "MessageStore" },
        `Message ${id} permanently deleted from store.`
      );
      this.saveStore();
    }, 10000);

    this.pendingDeletes.set(id, timer);
  }

  public static add(message: proto.IWebMessageInfo): void {
    const id = message.key.id;
    if (!id || !message.message) {
      return;
    }

    if (this.pendingDeletes.has(id)) {
      clearTimeout(this.pendingDeletes.get(id)!);
      this.pendingDeletes.delete(id);
      generateLog(
        { type: "info", system: "MessageStore" },
        `Deletion for message ${id} cancelled as it was re-added.`
      );
    }

    if (this.store.size >= this.limit) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey) this.store.delete(oldestKey);
    }
    this.store.set(id, message);
    this.saveStore();
  }

  public static async get(
    id: string
  ): Promise<proto.IWebMessageInfo | undefined> {
    let foundMessage = this.store.get(id);

    if (!foundMessage) {
      try {
        const data = await fs.readFile(this.dbPath, "utf-8");
        const messages: MinimalMessage[] = JSON.parse(data);
        foundMessage = messages.find((msg) => msg.key.id === id) as
          | proto.IWebMessageInfo
          | undefined;

        if (foundMessage) {
          this.add(foundMessage);
          generateLog(
            { type: "info", system: "MessageStore" },
            `Fetched message ${id} from disk.`
          );
        }
      } catch (error: any) {
        if (error.code !== "ENOENT") {
          generateLog(
            { type: "error", system: "MessageStore" },
            `Error reading store for get(${id}):`,
            error
          );
        }
      }
    }

    if (foundMessage && this.pendingDeletes.has(id)) {
      generateLog(
        { type: "info", system: "MessageStore" },
        `Access to message ${id} reset its deletion timer.`
      );
      this.scheduleDelete(id);
    }

    return foundMessage;
  }

  // --- [2] NEW SENDING LOGIC ---

  /**
   * Processes the message queue one by one, with anti-spam delays.
   */
  private static async processQueue() {
    if (this.isQueueProcessing) return;
    this.isQueueProcessing = true;
    generateLog(
      { type: "info", system: "MessageQueue" },
      `Starting queue processing...`
    );

    while (this.sendQueue.length > 0) {
      const task = this.sendQueue.shift()!;

      try {
        // If the queue is still flooded, apply a random delay.
        if (this.sendQueue.length >= 100) {
          const randomDelay = Math.floor(Math.random() * (300 - 100 + 1)) + 100; // Delay between 100ms and 300ms
          generateLog(
            { type: "warn", system: "MessageQueue" },
            `Queue is large (${this.sendQueue.length} items). Delaying for ${randomDelay}ms.`
          );
          await new Promise((res) => setTimeout(res, randomDelay));
        }

        const sentMsg = await sock.sendMessage(
          task.jid,
          task.content,
          task.options
        );
        task.resolve(sentMsg);
      } catch (error) {
        generateLog(
          { type: "error", system: "MessageQueue" },
          `Failed to send message to ${task.jid}:`,
          error
        );
        task.reject(error);
      }
    }

    this.isQueueProcessing = false;
    generateLog(
      { type: "info", system: "MessageQueue" },
      `Queue processing finished.`
    );
  }

  /**
   * Enqueues a message to be sent. Use this instead of sock.sendMessage.
   * @returns A Promise that resolves with the message info once it's sent.
   */
  public static send(
    jid: string,
    content: AnyMessageContent,
    isSystemMsg = true,
    options?: MiscMessageGenerationOptions
  ): Promise<proto.WebMessageInfo | undefined> {
    return new Promise((resolve, reject) => {
      if (!sock) {
        return reject(
          new Error(
            "MessageStore is not bound to a socket yet. Cannot send message."
          )
        );
      }

      // Add the sending task to the queue.
      this.sendQueue.push({
        jid,
        content,
        // "text" in content
        //   ? typeof content.text === "object"
        //     ? { text: `\`\`\`${JSON.stringify(content.text, null, 2)}\`\`\`` }
        //     : isSystemMsg
        //     ? { text: `> _*${content.text}*_` }
        //     : content
        //   : content,
        options,
        resolve,
        reject,
      });

      // If the queue processor isn't running, start it.
      if (!this.isQueueProcessing) {
        this.processQueue();
      }
    });
  }

  public static async bind(limit: number = 200): Promise<void> {
    this.limit = limit;
    await this.loadStore();

    generateLog(
      { type: "info", system: "MessageStore" },
      `Store bound with limit: ${this.limit}.`
    );

    sock.ev.on("messages.upsert", ({ messages }) =>
      messages.forEach((msg) => this.add(msg))
    );
    sock.ev.on("messaging-history.set", ({ messages }) => {
      generateLog(
        { type: "info", system: "MessageStore" },
        `Syncing ${messages.length} historical messages.`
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
      "Socket bound. Ready to handle sends and deletions gracefully."
    );
  }
}

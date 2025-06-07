import { promises as fs } from "fs";
import path from "path";
import { proto } from "@whiskeysockets/baileys";
import { generateLog } from "./utils";
import { sock } from "./socket";

/**
 * Interface for the minimal message structure to be saved in JSON.
 * This keeps the file size small by only storing essential data.
 */
interface MinimalMessage {
  key: proto.IMessageKey;
  message: proto.IMessage | null | undefined;
  messageTimestamp: number | Long | null | undefined;
}

/**
 * A static class to store recent messages, with persistence to a local JSON file.
 * It ensures a single, globally accessible message store (Singleton).
 * Use its methods directly, e.g., `Messages.get(id)`.
 */
export class Messages {
  // Static properties belong to the class itself.
  private static store = new Map<string, proto.IWebMessageInfo>();
  private static limit: number = 200;
  private static dbPath = path.join(process.cwd(), "messages.json");
  private static saveTimeout: NodeJS.Timeout | null = null;

  /**
   * The constructor is private to prevent creating instances with `new Messages()`.
   */
  private constructor() {}

  /**
   * Serializes a full message object to our minimal structure for saving.
   * @param msg The full message object from Baileys.
   * @returns A minimal message object.
   */
  private static toMinimalMessage(msg: proto.IWebMessageInfo): MinimalMessage {
    return {
      key: msg.key,
      message: msg.message,
      messageTimestamp: msg.messageTimestamp,
    };
  }

  /**
   * Saves the current message store to `messages.json`.
   * This function is debounced to prevent excessive disk writes during message floods.
   */
  private static saveStore() {
    // Clear any existing timeout to reset the timer.
    if (this.saveTimeout) {
      clearTimeout(this.saveTimeout);
    }

    // Set a new timeout to save the store after 1 second of inactivity.
    this.saveTimeout = setTimeout(async () => {
      try {
        const messagesToSave = Array.from(this.store.values()).map(
          this.toMinimalMessage
        );
        await fs.writeFile(
          this.dbPath,
          JSON.stringify(messagesToSave, null, 2)
        );
        // We can disable this log to reduce console spam on frequent saves.
        // generateLog({ type: 'info', system: 'MessageStore' }, `Message store saved to ${this.dbPath}`);
      } catch (error) {
        generateLog(
          { type: "error", system: "MessageStore" },
          "Failed to save message store:",
          error
        );
      }
    }, 1000); // Debounce time: 1000ms
  }

  /**
   * Loads the message store from `messages.json` on startup.
   */
  private static async loadStore() {
    try {
      // Attempt to read the file.
      const data = await fs.readFile(this.dbPath, "utf-8");
      const messages = JSON.parse(data) as MinimalMessage[];

      // To respect the limit, we only load the most recent messages from the file.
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
          "messages.json not found. Starting with an empty store."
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

  /**
   * Adds a new message to the store and triggers a debounced save.
   * @param message The message object to add.
   */
  public static add(message: proto.IWebMessageInfo): void {
    const id = message.key.id;
    if (!id || !message.message) {
      return;
    }

    if (this.store.size >= this.limit) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey) {
        this.store.delete(oldestKey);
      }
    }
    this.store.set(id, message);

    // Trigger a save operation every time a message is added.
    this.saveStore();
  }

  /**
   * [1] Make the get method async as it might perform file I/O.
   * Retrieves a message by its ID, first from the in-memory store,
   * then falling back to the JSON file on disk.
   * @param id The ID of the message to retrieve.
   */
  public static async get(
    id: string
  ): Promise<proto.IWebMessageInfo | undefined> {
    // First, try the fast in-memory store
    const messageFromStore = this.store.get(id);
    if (messageFromStore) {
      return messageFromStore;
    }

    // [2] If not in memory, try searching the JSON file as a fallback.
    // This is slower but allows access to a larger history.
    try {
      const data = await fs.readFile(this.dbPath, "utf-8");
      const messages: MinimalMessage[] = JSON.parse(data);
      const foundMessage = messages.find((msg) => msg.key.id === id);

      if (foundMessage) {
        // [3] OPTIONAL: If found on disk, add it to the in-memory store for faster access next time.
        this.add(foundMessage as proto.IWebMessageInfo);
        generateLog(
          { type: "info", system: "MessageStore" },
          `Fetched message ${id} from disk.`
        );
        return foundMessage as proto.IWebMessageInfo;
      }
    } catch (error: any) {
      // Ignore ENOENT (file not found) errors, but log others.
      if (error.code !== "ENOENT") {
        generateLog(
          { type: "error", system: "MessageStore" },
          `Error reading store from disk for get(${id}):`,
          error
        );
      }
    }

    // If not found anywhere, return undefined.
    return undefined;
  }

  /**
   * Binds the store to the socket, loads initial data, and sets up listeners.
   */
  public static async bind(limit: number = 200): Promise<void> {
    this.limit = limit;

    // Load the existing store from disk before binding events.
    await this.loadStore();

    generateLog(
      { type: "info", system: "MessageStore" },
      `Message store bound with a limit of ${this.limit} messages.`
    );

    // Listeners for new and historical messages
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

    generateLog(
      { type: "success", system: "MessageStore" },
      "Successfully bound to the socket. Ready to cache and persist messages."
    );
  }
}

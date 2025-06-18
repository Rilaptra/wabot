import {
  makeWASocket,
  useMultiFileAuthState,
  makeCacheableSignalKeyStore,
  BaileysEventMap,
} from "@whiskeysockets/baileys";
import P from "pino";
import { readdirSync } from "fs";
import path from "path"; // Added dirname import
import { fileURLToPath, pathToFileURL } from "url"; // Added fileURLToPath import
import { generateLog } from "../utils/logger.js";
import { baileysEvents } from "./constants.js";
import { MessageCommands, BaileysSocket } from "../../lib/types";
import { Messages } from "../services/message-store.js";
import { loadConfig } from "./config.js";

let sock: BaileysSocket = {} as BaileysSocket;
// --- PERUBAHAN UTAMA DI SINI ---
// Mendeteksi apakah kita sedang menjalankan file .ts (development) atau .js (production)
const currentFilePath = fileURLToPath(import.meta.url);
const isDevelopment =
  currentFilePath.includes(path.join("src", "BE")) &&
  !currentFilePath.includes("dist");
const rootDir = isDevelopment ? "src" : "dist/src"; // Menyesuaikan root directory
const fileExtension = isDevelopment ? ".ts" : ".js"; // Menyesuaikan ekstensi file

export async function connectToWhatsApp(): Promise<BaileysSocket> {
  const logger = P({ level: "silent" }, P.destination("baileys.log"));
  const { state, saveCreds } = await useMultiFileAuthState(
    "baileys_auth_session"
  );

  sock = makeWASocket({
    auth: {
      creds: state.creds,
      keys: makeCacheableSignalKeyStore(state.keys, logger),
    },
    logger,
    browser: ["ios", "Chrome", "10.15.7"],
    generateHighQualityLinkPreview: true,
    // Provide a default getMessage function for our store to patch
    // This is important for Baileys v6+
  }) as BaileysSocket;

  Messages.bind(50_000);
  sock.saveCreds = saveCreds;
  sock.commands = new Map<string, MessageCommands>();

  await loadCommands();
  await loadEvents();
  loadConfig();

  return sock;
}

async function loadCommands() {
  const counter = { group: 0, chat: 0, total: 0 };
  // Path sekarang dinamis berdasarkan lingkungan (dev/prod)
  const commandsBasePath = path.join(process.cwd(), rootDir, "BE/commands");

  try {
    const commandCategories = readdirSync(commandsBasePath, {
      withFileTypes: true,
    })
      .filter((dirent) => dirent.isDirectory())
      .map((dirent) => dirent.name);

    for (const category of commandCategories) {
      const categoryPath = path.join(commandsBasePath, category);
      const roles = readdirSync(categoryPath, { withFileTypes: true })
        .filter((dirent) => dirent.isDirectory())
        .map((dirent) => dirent.name);

      for (const role of roles) {
        const rolePath = path.join(categoryPath, role);
        // Hanya mencari file dengan ekstensi yang benar (.js di production)
        const commandFiles = readdirSync(rolePath).filter((file) =>
          file.endsWith(fileExtension)
        );

        for (const file of commandFiles) {
          const commandPath = path.join(rolePath, file);
          const command: MessageCommands = (await import(
            pathToFileURL(commandPath).href
          )).default;

          command.category = command.category || [category as "group" | "chat"];
          command.isAdminCommand = command.isAdminCommand || role === "admin";

          sock.commands.set(command.name, command);
          counter.total++;
          if (command.category.includes("group")) counter.group++;
          if (command.category.includes("chat")) counter.chat++;

          if (command.aliases) {
            command.aliases.forEach((alias) =>
              sock.commands.set(alias, command)
            );
          }
        }
      }
    }
    generateLog(
      { type: "info", system: "loadCommands" },
      `Loaded ${counter.total} commands (${counter.group} group, ${counter.chat} chat).`
    );
  } catch (error) {
    generateLog(
      { type: "error", system: "loadCommands" },
      "Error loading commands:",
      error
    );
  }
}

async function loadEvents() {
  const eventsPath = path.join(process.cwd(), rootDir, "BE/events");
  const eventFiles = readdirSync(eventsPath).filter((file) =>
    file.endsWith(fileExtension)
  );

  let loadedCount = 0;
  for (const file of eventFiles) {
    try {
      const eventName = path.basename(
        file,
        path.extname(file)
      ) as keyof BaileysEventMap;
      if (!baileysEvents.includes(eventName)) {
        generateLog(
          { type: "warn", system: "loadEvents" },
          `Skipping unknown event: ${eventName}`
        );
        continue;
      }
      const eventHandler = (await import(
        pathToFileURL(path.join(eventsPath, file)).href
      )).default;
      sock.ev.on(eventName, eventHandler);
      loadedCount++;
    } catch (error) {
      generateLog(
        { type: "error", system: "loadEvents" },
        `Failed to load event from ${file}:`,
        error
      );
    }
  }

  generateLog(
    { type: "info", system: "loadEvents" },
    `Loaded ${loadedCount}/${eventFiles.length} events.`
  );
}

export { sock };

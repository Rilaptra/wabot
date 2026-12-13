import makeWASocket, {
  useMultiFileAuthState,
  makeCacheableSignalKeyStore,
  type BaileysEventMap,
} from "@whiskeysockets/baileys";
import P from "pino";
import path from "node:path";
import { generateLog } from "../utils/logger";
import { baileysEvents } from "./constants";
import type { MessageCommands, BaileysSocket } from "../../lib/types";
import { Messages } from "../services/message-store";
import { loadConfig } from "./config";

let sock: BaileysSocket = {} as BaileysSocket;

const COMMANDS_DIR = path.resolve(import.meta.dir, "../commands");
const EVENTS_DIR = path.resolve(import.meta.dir, "../events");

export async function connectToWhatsApp(): Promise<BaileysSocket> {
  await loadConfig();

  const logger = P({ level: "silent" }, P.destination("baileys.log"));
  const { state, saveCreds } = await useMultiFileAuthState(
    "baileys_auth_session",
  );

  sock = makeWASocket({
    auth: {
      creds: state.creds,
      keys: makeCacheableSignalKeyStore(state.keys, logger),
    },
    logger,
    browser: ["ios", "Chrome", "10.15.7"],
    generateHighQualityLinkPreview: true,
  }) as BaileysSocket;

  await Messages.bind(50_000);
  sock.saveCreds = saveCreds;
  sock.commands = new Map<string, MessageCommands>();

  await loadCommands();
  await loadEvents();

  return sock;
}

async function loadCommands(): Promise<void> {
  const counter = { group: 0, chat: 0, total: 0 };
  const glob = new Bun.Glob("*/*/*.ts");

  try {
    for await (const relFile of glob.scan({ cwd: COMMANDS_DIR })) {
      const [category, role] = relFile.split(/[\\/]/);
      const commandPath = path.join(COMMANDS_DIR, relFile);
      const mod = await import(commandPath);
      const command: MessageCommands | undefined = mod.default;

      if (!command?.name) continue;

      command.category = command.category || [category as "group" | "chat"];
      command.isAdminCommand = command.isAdminCommand || role === "admin";

      sock.commands.set(command.name, command);
      counter.total++;
      if (command.category.includes("group")) counter.group++;
      if (command.category.includes("chat")) counter.chat++;

      if (command.aliases) {
        for (const alias of command.aliases) {
          sock.commands.set(alias, command);
        }
      }
    }

    generateLog(
      { type: "info", system: "loadCommands" },
      `Loaded ${counter.total} commands (${counter.group} group, ${counter.chat} chat).`,
    );
  } catch (error) {
    generateLog(
      { type: "error", system: "loadCommands" },
      "Error loading commands:",
      error,
    );
  }
}

async function loadEvents(): Promise<void> {
  const glob = new Bun.Glob("*.ts");
  let loadedCount = 0;
  let totalFiles = 0;

  try {
    for await (const file of glob.scan({ cwd: EVENTS_DIR })) {
      totalFiles++;
      try {
        const eventName = path.basename(
          file,
          path.extname(file),
        ) as keyof BaileysEventMap;

        if (!baileysEvents.includes(eventName)) {
          generateLog(
            { type: "warn", system: "loadEvents" },
            `Skipping unknown event: ${eventName}`,
          );
          continue;
        }

        const mod = await import(path.join(EVENTS_DIR, file));
        const eventHandler = mod.default;
        if (typeof eventHandler === "function") {
          sock.ev.on(eventName, eventHandler);
          loadedCount++;
        }
      } catch (error) {
        generateLog(
          { type: "error", system: "loadEvents" },
          `Failed to load event from ${file}:`,
          error,
        );
      }
    }
  } catch (error) {
    generateLog(
      { type: "error", system: "loadEvents" },
      "Error scanning events directory:",
      error,
    );
  }

  generateLog(
    { type: "info", system: "loadEvents" },
    `Loaded ${loadedCount}/${totalFiles} events.`,
  );
}

export { sock };

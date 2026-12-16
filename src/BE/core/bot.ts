import makeWASocket, {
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
import { useSQLiteAuthState } from "./sqlite-auth";
import { Server } from "./server";

let sock: BaileysSocket = {} as BaileysSocket;
let clearAuthFn: (() => void) | null = null;

const COMMANDS_DIR = path.resolve(import.meta.dir, "../commands");
const EVENTS_DIR = path.resolve(import.meta.dir, "../events");

export function clearActiveAuthState(): void {
  clearAuthFn?.();
}

export async function connectToWhatsApp(): Promise<BaileysSocket> {
  await loadConfig();

  const logger = P({ level: "silent" }, P.destination("baileys.log"));
  const { state, saveCreds, clearAuthState } = await useSQLiteAuthState();
  clearAuthFn = clearAuthState;

  sock = makeWASocket({
    auth: {
      creds: state.creds,
      keys: makeCacheableSignalKeyStore(state.keys, logger),
    },
    logger,
    browser: ["Ubuntu", "Chrome", "128.0.0"],
    generateHighQualityLinkPreview: true,
    markOnlineOnConnect: false,
  }) as BaileysSocket;

  await Messages.bind(50_000);
  sock.saveCreds = saveCreds;
  sock.commands = new Map<string, MessageCommands>();
  sock.ready = false;

  await loadCommands();
  await loadEvents();

  Server.botInstance = sock;
  Server.updateBotState({ connection: "connecting" });

  return sock;
}

export async function requestBotPairingCode(
  phoneNumber: string,
  customCode = "SIPILDEV",
): Promise<string> {
  const sanitized = phoneNumber.replace(/\D/g, "");
  if (!sanitized || sanitized.length < 10) {
    throw new Error("Nomor HP tidak valid (contoh: 6281234567890).");
  }
  if (
    Server.botState.connection === "close" ||
    !sock ||
    typeof sock.requestPairingCode !== "function"
  ) {
    await connectToWhatsApp();
    await Bun.sleep(2000);
  }
  if (!sock || typeof sock.requestPairingCode !== "function") {
    throw new Error("Socket bot belum siap. Coba klik Connect/QR dulu.");
  }
  const code = await sock.requestPairingCode(sanitized, customCode);
  Server.updateBotState({ pairingCode: code });
  return code;
}

export async function logoutBot(): Promise<void> {
  if (sock && typeof sock.logout === "function") {
    try {
      await sock.logout("Logged out via dashboard/API");
    } catch {
      // Proceed to clear local state
    }
    try {
      sock.end(new Error("Logout via dashboard/API"));
    } catch {
      // Ignore
    }
  }
  clearActiveAuthState();
  Messages.clearAll();
  Server.updateBotState({
    connection: "close",
    qr: undefined,
    qrDataUrl: undefined,
    pairingCode: undefined,
    user: undefined,
  });
}

export async function restartBot(): Promise<void> {
  if (sock && typeof sock.end === "function") {
    try {
      sock.end(new Error("Restarting bot"));
    } catch {
      // Ignore
    }
  }
  await connectToWhatsApp();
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

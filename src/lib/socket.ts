// src/lib/socket.ts

import makeWASocket, {
  useMultiFileAuthState,
  makeCacheableSignalKeyStore,
} from "@whiskeysockets/baileys";
import { makeWASocket as BaileysSocket } from "../socket"; // Menggunakan alias agar tidak bentrok
import P from "pino";
import { readdirSync } from "fs";
import { generateLog } from "./utils";
import { baileysEvents } from "./constants";
import { BaileysEventMap } from "@whiskeysockets/baileys";
import { MessageCommands } from "./interfaces";

let sock: BaileysSocket.Socket;

export async function connectToWhatsApp() {
  const logger = P({ level: "trace" }, P.destination({ dest: "baileys.log" }));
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
  }) as BaileysSocket.Socket;

  sock.saveCreds = saveCreds;
  sock.commands = new Map();

  loadEvents();
  loadCommands();

  return sock;
}

function loadCommands() {
  const counter = {
    group: 0,
    chat: 0,
  };
  const commandsFolder = readdirSync("./src/commands");

  try {
    for (const category of commandsFolder.filter(
      (cate) => cate === "group" || cate === "chat"
    )) {
      for (const role of readdirSync(`./src/commands/${category}`).filter(
        (role) => role === "admin" || role === "user"
      )) {
        for (const commandFile of readdirSync(
          `./src/commands/${category}/${role}`
        ).filter((file) => file.endsWith(".ts") || file.endsWith(".js"))) {
          const command =
            require(`../commands/${category}/${role}/${commandFile}`)
              .default as MessageCommands;
          if (!command.category) {
            command.category = [category];
          } else if (
            command.category.length === 1 &&
            !command.category.includes(category)
          ) {
            command.category.push(category);
          }
          if (!command.role) {
            command.role = [role];
          } else if (
            command.role.length === 1 &&
            !command.role.includes(role)
          ) {
            command.role.push(role);
          }
          sock.commands.set(command.name, command);
          if (command.aliases && command.aliases.length > 0)
            command.aliases.forEach((alias) =>
              sock.commands.set(alias, command)
            );

          if (command.category.includes("group")) counter.group++;
          if (command.category.includes("chat")) counter.chat++;
        }
      }
    }
  } catch (error) {
    generateLog(
      { type: "error", system: "loadCommands" },
      "Error loading commands:",
      error
    );
  }

  generateLog(
    { type: "info", system: "loadCommands" },
    `Commands loaded:\n\t\t- Group: ${counter.group}\n\t\t- Chat: ${counter.chat}`
  );
}

function loadEvents() {
  const counter = {
    total: 0,
    loaded: 0,
  };
  const eventsFolder = readdirSync("./src/events").filter(
    (file) => file.endsWith(".ts") || file.endsWith(".js")
  );

  for (const fileEvent of eventsFolder) {
    const eventName = fileEvent.replace(
      /\.(ts|js)/,
      ""
    ) as keyof BaileysEventMap;
    const event = require(`../events/${eventName}`).default;

    counter.total++;

    if (!baileysEvents.includes(eventName)) {
      generateLog(
        { type: "error", system: "loadEvents" },
        "Event not found:",
        eventName
      );
      continue;
    }

    if (event && typeof event === "function") {
      sock.ev.on(eventName, (...args) => event(...args));
    }

    counter.loaded++;
  }

  generateLog(
    { type: "info", system: "loadEvents" },
    "Events loaded:",
    counter.loaded,
    "/",
    counter.total
  );
}

export { sock };

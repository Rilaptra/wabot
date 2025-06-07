import { WASocket } from "@whiskeysockets/baileys";
import { MessageCommands } from "./lib/interfaces";

export type BaileysSocket = WASocket & {
  saveCreds: () => Promise<void>;
  commands: Map<string, MessageCommands>;
};

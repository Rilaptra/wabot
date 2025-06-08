import makeWASocket, { WASocket } from "@whiskeysockets/baileys";
import { MessageCommands } from "./lib/interfaces";

export type BaileysSocket = WASocket & {
  saveCreds: () => Promise<void>;
  commands: Map<string, MessageCommands>;
  ready: boolean;
  requestPairingCode: (
    phoneNumber: string,
    custom_pairing_code?: string
  ) => Promise<string>;
};

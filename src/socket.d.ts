import makeWASocket from "@whiskeysockets/baileys";
import { MessageCommands } from "./lib/interfaces";

namespace makeWASocket {
  export type Socket = ReturnType<typeof makeWASocket> & {
    saveCreds: () => Promise<void>;
    commands: Map<string, MessageCommands>;
  };
}

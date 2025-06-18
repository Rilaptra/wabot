import { delay } from "@whiskeysockets/baileys";
import { sock } from "../../../core/bot.js";
import { Messages } from "../../../services/message-store.js";
import { MessageCommands } from "../../../../lib/types";

export default {
  name: "test",
  description: "Test command.",
  usage: "test",
  async execute(message, args, chat) {
    Messages.send(chat.id, { text: "test" });
    delay(1000);
    await sock.presenceSubscribe(chat.id);
  },
} as MessageCommands;

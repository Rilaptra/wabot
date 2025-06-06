import { MessageCommands } from "../../../lib/interfaces";
import { sock } from "../../../lib/socket";

export default {
  name: "ping",
  aliases: ["p"],
  description: "pong",
  async execute(message, args, chat, messages) {
    await sock.sendMessage(chat.id, { text: "> _pong!_" });
  },
} as MessageCommands;

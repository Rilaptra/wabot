import { MessageCommands } from "../../../../lib/types";
import { Messages } from "../../../services/message-store.js";

export default {
  name: "spam",
  description: "spam command.",
  usage: "spam <amount> [message]",
  async execute(message, args, chat) {
    const [amount, msg] = args;
    if (parseInt(amount) > 100)
      return await Messages.send(chat.id, { text: "spam too much." });

    for (let i = 0; i < parseInt(amount); i++) {
      await Messages.send(chat.id, {
        text: msg || `Spam from \`${message.key.participant || "me"}\`!`,
      });
    }
  },
} as MessageCommands;

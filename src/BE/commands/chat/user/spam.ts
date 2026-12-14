import type { MessageCommands } from "../../../../lib/types";
import { Messages } from "../../../services/message-store";

export default {
  name: "spam",
  description: "spam command (admin only).",
  isAdminCommand: true,
  usage: "spam <amount> [message]",
  async execute(message, args, chat) {
    const [amount, ...rest] = args;
    const count = parseInt(amount, 10);
    const msg = rest.join(" ");

    if (Number.isNaN(count) || count <= 0) {
      await Messages.send(chat.id, { text: "Please provide a valid amount." });
      return;
    }

    if (count > 100) {
      await Messages.send(chat.id, { text: "spam too much." });
      return;
    }

    for (let i = 0; i < count; i++) {
      await Messages.send(chat.id, {
        text: msg || `Spam from \`${message.key.participant || "me"}\`!`,
      });
    }
  },
} as MessageCommands;

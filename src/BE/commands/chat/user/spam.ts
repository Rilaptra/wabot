import type { MessageCommands } from "../../../../lib/types";
import { Messages } from "../../../services/message-store";

const MAX_SPAM_COUNT = 10;
const activeSpamChats = new Set<string>();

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

    if (count > MAX_SPAM_COUNT) {
      await Messages.send(chat.id, {
        text: `Maksimal ${MAX_SPAM_COUNT} pesan per perintah demi keamanan akun.`,
      });
      return;
    }

    if (activeSpamChats.has(chat.id)) {
      await Messages.send(chat.id, {
        text: "Perintah spam sebelumnya di chat ini masih berjalan.",
      });
      return;
    }

    activeSpamChats.add(chat.id);
    try {
      for (let i = 0; i < count; i++) {
        if (i > 0) {
          await Bun.sleep(1500 + Math.floor(Math.random() * 700));
        }
        await Messages.send(chat.id, {
          text: msg || `Spam from \`${message.key.participant || "me"}\`!`,
        });
      }
    } finally {
      activeSpamChats.delete(chat.id);
    }
  },
} as MessageCommands;

import { MessageCommands } from "../../../../lib/types";
import { config, saveConfig } from "../../../core/config.js";
import { Messages } from "../../../services/message-store.js";

export default {
  name: "prefix",
  description: "Mengubah prefix bot.",
  isAdminCommand: true,
  category: ["chat", "group"],
  aliases: ["setprefix"],
  usage: "prefix <new_prefix>", // Menambahkan 'usage'

  async execute(message, args, chat) {
    if (args.length === 0) {
      await Messages.send(chat.id, {
        text: `Prefix saat ini adalah: \`*${config.prefix.join(
          ", "
        )}\`\nGunakan: ${config.prefix[0]}prefix <new_prefix>`,
      });
      return;
    }

    const newPrefix = args[0];
    if (newPrefix.length > 2) {
      await Messages.send(chat.id, {
        text: `Prefix tidak boleh lebih dari 2 karakter.*`,
      });
      return;
    }

    config.prefix.push(newPrefix);
    try {
      await saveConfig();
      await Messages.send(chat.id, {
        text: `Prefix berhasil diubah menjadi: ${newPrefix}*`,
      });
    } catch (error) {
      await Messages.send(chat.id, {
        text: `Gagal menyimpan prefix baru.*`,
      });
    }
  },
} as MessageCommands;

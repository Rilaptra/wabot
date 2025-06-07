import { MessageCommands } from "../../../lib/interfaces";
import { sock } from "../../../lib/socket";
import { getConfig, saveConfig } from "../../../lib/config";

export default {
  name: "prefix",
  description: "Mengubah prefix bot.",
  isAdminCommand: true,
  category: ["chat", "group"],
  aliases: ["setprefix"],
  usage: "prefix <new_prefix>", // Menambahkan 'usage'

  async execute(message, args, chat) {
    const config = getConfig();

    if (args.length === 0) {
      await sock.sendMessage(chat.id, {
        text: `> _Prefix saat ini adalah: *${config.prefix.join(
          ", "
        )}*_\n> _Gunakan: ${config.prefix[0]}prefix <new_prefix>_`,
      });
      return;
    }

    const newPrefix = args[0];
    if (newPrefix.length > 2) {
      await sock.sendMessage(chat.id, {
        text: `> _*Prefix tidak boleh lebih dari 2 karakter.*_`,
      });
      return;
    }

    config.prefix = [newPrefix];

    try {
      await saveConfig();
      await sock.sendMessage(chat.id, {
        text: `> _*Prefix berhasil diubah menjadi: ${newPrefix}*_`,
      });
    } catch (error) {
      await sock.sendMessage(chat.id, {
        text: `> _*Gagal menyimpan prefix baru.*_`,
      });
    }
  },
} as MessageCommands;

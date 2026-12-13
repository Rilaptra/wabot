import type { MessageCommands } from "../../../../lib/types";
import { sock } from "../../../core/bot";
import { Messages } from "../../../services/message-store";

export default {
  name: "groupinfo",
  description: "Menampilkan informasi detail grup atau chat saat ini.",
  aliases: ["ginfo", "info"],
  category: ["chat", "group"],
  usage: "groupinfo",
  async execute(message, _args, chat) {
    if (!chat.isGroup) {
      await Messages.send(chat.id, {
        text: [
          "ℹ️ *Chat Info*",
          `├ JID: \`${chat.id}\``,
          `├ Push Name: \`${message.pushName || "-"}\``,
          `└ Tipe: \`Personal Chat\``,
        ].join("\n"),
      });
      return;
    }

    const meta = await sock.groupMetadata(chat.id);
    const admins = meta.participants.filter((p) => p.admin).length;

    await Messages.send(chat.id, {
      text: [
        `👥 *${meta.subject}*`,
        `├ ID: \`${meta.id}\``,
        `├ Anggota: \`${meta.participants.length}\` (Admin: \`${admins}\`)`,
        `├ Hanya Admin Kirim Pesan: \`${meta.announce ? "Ya" : "Tidak"}\``,
        `└ Deskripsi:\n${meta.desc || "_Tidak ada deskripsi._"}`,
      ].join("\n"),
    });
  },
} as MessageCommands;

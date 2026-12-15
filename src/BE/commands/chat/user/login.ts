import type { MessageCommands } from "../../../../lib/types";
import { config } from "../../../core/config";
import {
  ErzyshAuth,
  resolveMessageSenderIds,
} from "../../../services/erzysh-auth";
import { Messages } from "../../../services/message-store";

export default {
  name: "login",
  description:
    "Login ke akun Erzysh dari WhatsApp (khusus DM agar password aman). Akun admin Erzysh otomatis terdeteksi sebagai admin bot.",
  aliases: ["signin", "masuk"],
  category: ["chat"],
  usage: "login <username> <password>",
  async execute(message, args, chat) {
    const p = config.prefix[0] || ".";
    if (args.length < 2) {
      await Messages.send(
        chat.id,
        {
          text: [
            "🔐 *Login Akun Erzysh*",
            `Gunakan: \`${p}login <username> <password>\``,
            "",
            "_Khusus di chat pribadi (DM) agar password tidak terlihat di grup._",
            `_Belum punya akun? Daftar lewat \`${p}register <username> <password>\`._`,
          ].join("\n"),
        },
        true,
        { quoted: message },
      );
      return;
    }

    const username = args[0]!.trim();
    const password = args.slice(1).join(" ");
    const { candidates } = await resolveMessageSenderIds(message);

    await Messages.send(chat.id, {
      text: `> _Memverifikasi login untuk \`${username}\`..._`,
    });

    const result = await ErzyshAuth.login(
      Array.from(candidates),
      username,
      password,
    );

    if (!result.ok) {
      await Messages.send(
        chat.id,
        { text: `❌ *Login gagal:* ${result.error}` },
        true,
        { quoted: message },
      );
      return;
    }

    const s = result.session;
    const roleLabel = s.isAdmin
      ? "👑 Admin Erzysh (Akses Admin Aktif)"
      : "👤 User";
    await Messages.send(
      chat.id,
      {
        text: [
          "✅ *Login Erzysh Berhasil!*",
          `├ Username: \`${s.username}\``,
          `├ Role: ${roleLabel}`,
          `├ Email: \`${s.email || "-"}\``,
          `└ Semua aksi Erzysh sekarang tercatat atas nama akunmu. Hapus pesan password tadi jika ingin lebih aman.`,
        ].join("\n"),
      },
      true,
      { quoted: message },
    );
  },
} as MessageCommands;

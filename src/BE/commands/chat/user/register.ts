import type { MessageCommands } from "../../../../lib/types";
import { config } from "../../../core/config";
import {
  ErzyshAuth,
  resolveMessageSenderIds,
} from "../../../services/erzysh-auth";
import { Messages } from "../../../services/message-store";

export default {
  name: "register",
  description:
    "Daftar akun Erzysh baru langsung dari WhatsApp (khusus DM) lalu otomatis login.",
  aliases: ["signup", "daftar"],
  category: ["chat"],
  usage: "register <username> <password>",
  async execute(message, args, chat) {
    const p = config.prefix[0] || ".";
    if (args.length < 2) {
      await Messages.send(
        chat.id,
        {
          text: [
            "📝 *Daftar Akun Erzysh*",
            `Gunakan: \`${p}register <username> <password>\``,
            "",
            "_Khusus di chat pribadi (DM) agar password tetap aman._",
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
      text: `> _Mendaftarkan akun \`${username}\` ke Erzysh..._`,
    });

    const result = await ErzyshAuth.register(
      Array.from(candidates),
      username,
      password,
    );

    if (!result.ok) {
      await Messages.send(
        chat.id,
        { text: `❌ *Registrasi gagal:* ${result.error}` },
        true,
        { quoted: message },
      );
      return;
    }

    const s = result.session;
    await Messages.send(
      chat.id,
      {
        text: [
          "🎉 *Akun Erzysh Berhasil Dibuat & Login!*",
          `├ Username: \`${s.username}\``,
          `├ Role: ${s.isAdmin ? "👑 Admin" : "👤 User"}`,
          `└ Lengkapi profil kapan saja dengan \`${p}profile edit bio <teks>\` atau \`${p}profile edit email <email>\`.`,
        ].join("\n"),
      },
      true,
      { quoted: message },
    );
  },
} as MessageCommands;

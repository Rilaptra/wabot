import type { MessageCommands } from "../../../../lib/types";
import { config } from "../../../core/config";
import {
  ErzyshAuth,
  resolveMessageSenderIds,
} from "../../../services/erzysh-auth";
import { Messages } from "../../../services/message-store";

function formatWibDate(ms: number): string {
  return new Date(ms).toLocaleString("id-ID", {
    timeZone: "Asia/Jakarta",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default {
  name: "profile",
  description:
    "Lihat atau perbarui profil akun Erzysh yang sedang login di WhatsApp.",
  aliases: ["me", "akun", "account"],
  category: ["chat", "group"],
  usage: "profile [refresh | edit <bio|title|email> <nilai>]",
  async execute(message, args, chat) {
    const p = config.prefix[0] || ".";
    const session = await ErzyshAuth.requireSession(message, chat);
    if (!session) return;

    const { candidates } = await resolveMessageSenderIds(message);
    const idList = Array.from(candidates);
    const sub = (args[0] || "").toLowerCase();

    if (sub === "refresh" || sub === "sync") {
      const refreshed = await ErzyshAuth.refreshProfile(idList);
      const s = refreshed || session;
      await Messages.send(
        chat.id,
        {
          text: [
            "🔄 *Profil Erzysh Disinkronkan*",
            `├ Username: \`${s.username}\``,
            `├ Role: ${s.isAdmin ? "👑 Admin" : "👤 User"}`,
            `├ Title: \`${s.title || "-"}\``,
            `├ Email: \`${s.email || "-"}\``,
            `└ Bio: ${s.description || "_(kosong)_"}`,
          ].join("\n"),
        },
        true,
        { quoted: message },
      );
      return;
    }

    if (sub === "edit" || sub === "set") {
      const field = (args[1] || "").toLowerCase();
      const value = args.slice(2).join(" ").trim();
      if (!field || !value) {
        await Messages.send(
          chat.id,
          {
            text: [
              "✏️ *Edit Profil Erzysh*",
              `• \`${p}profile edit bio <deskripsi baru>\``,
              `• \`${p}profile edit title <gelar/label>\``,
              `• \`${p}profile edit email <email@domain.com>\``,
            ].join("\n"),
          },
          true,
          { quoted: message },
        );
        return;
      }

      const patch: { email?: string; title?: string; description?: string } =
        {};
      if (field === "bio" || field === "desc" || field === "description") {
        patch.description = value;
      } else if (field === "title" || field === "label") {
        patch.title = value;
      } else if (field === "email") {
        patch.email = value;
      } else {
        await Messages.send(
          chat.id,
          {
            text: `> _Field \`${field}\` tidak dikenal. Pilih: \`bio\`, \`title\`, atau \`email\`._`,
          },
          true,
          { quoted: message },
        );
        return;
      }

      const res = await ErzyshAuth.updateProfile(idList, patch);
      if (!res.ok) {
        await Messages.send(
          chat.id,
          { text: `❌ *Gagal update profil:* ${res.error}` },
          true,
          { quoted: message },
        );
        return;
      }

      await Messages.send(
        chat.id,
        {
          text: `✅ *Profil diperbarui!* Field \`${field}\` sekarang: \`${value}\``,
        },
        true,
        { quoted: message },
      );
      return;
    }

    await Messages.send(
      chat.id,
      {
        text: [
          "╭─「 *👤 Profil Akun Erzysh* 」",
          `├ Username: \`${session.username}\``,
          `├ Role: ${session.isAdmin ? "👑 Admin Erzysh (Admin Bot Aktif)" : "👤 User"}`,
          `├ Title: \`${session.title || "-"}\``,
          `├ Email: \`${session.email || "-"}\``,
          `├ Bio: ${session.description || "_(kosong)_"}`,
          `├ Login sejak: \`${formatWibDate(session.loggedInAt)} WIB\``,
          `╰───「 \`${p}profile refresh\` • \`${p}logout\` 」`,
        ].join("\n"),
      },
      true,
      { quoted: message },
    );
  },
} as MessageCommands;

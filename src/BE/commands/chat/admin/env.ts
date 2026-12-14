import type { MessageCommands } from "../../../../lib/types";
import {
  applyEnvChanges,
  getEnvOverview,
  isAllowedEnvKey,
  MANAGED_ENV_KEYS,
  maskEnvValue,
  pullRemoteBotEnv,
  pushRemoteBotEnv,
} from "../../../core/env-store";
import { Messages } from "../../../services/message-store";

export default {
  name: "env",
  description:
    "Kelola environment variables (.env) Wabot secara live & tersinkron terenkripsi ke website Erzysh (khusus admin).",
  aliases: ["setenv", "secrets"],
  category: ["chat", "group"],
  isAdminCommand: true,
  usage: "env [list|set <KEY> <VALUE>|del <KEY>|pull]",

  async execute(message, args, chat) {
    const sub = (args[0] || "list").toLowerCase();

    if (sub === "list" || sub === "ls" || sub === "status") {
      const items = getEnvOverview();
      const lines = ["╭─「 *🔐 Wabot Environment (.env)* 」"];
      for (const item of items) {
        const badge = item.isSet ? `\`${item.maskedValue}\`` : "_(kosong)_";
        lines.push(`├ ${item.isSet ? "🟢" : "⚪"} *${item.key}*: ${badge}`);
      }
      lines.push("│");
      lines.push("├ 💡 Set (DM only): `.env set <KEY> <VALUE>`");
      lines.push("├ 🗑️ Hapus: `.env del <KEY>` | 🔄 Sync: `.env pull`");
      lines.push("╰───「 *Erzy.sh Ghost Hub* 」");

      await Messages.send(chat.id, { text: lines.join("\n") }, true, {
        quoted: message,
      });
      return;
    }

    if (sub === "pull" || sub === "sync") {
      const ok = await pullRemoteBotEnv();
      await Messages.send(
        chat.id,
        {
          text: ok
            ? "✅ *.env berhasil ditarik dari Erzysh Hub & langsung aktif!*"
            : "⚠️ Tidak ada perubahan / belum ada `.env` tersimpan di Erzysh Hub.",
        },
        true,
        { quoted: message },
      );
      return;
    }

    if (sub === "set") {
      if (chat.isGroup) {
        await Messages.send(
          chat.id,
          {
            text: "⛔ Demi keamanan, `.env set` *hanya boleh digunakan di personal chat (DM)* agar API key/token tidak bocor ke grup!",
          },
          true,
          { quoted: message },
        );
        return;
      }

      const key = (args[1] || "").trim().toUpperCase();
      const value = args.slice(2).join(" ").trim();

      if (!key || !value) {
        const allowed = MANAGED_ENV_KEYS.map((k) => `\`${k.key}\``).join(", ");
        await Messages.send(chat.id, {
          text: `Gunakan: \`.env set <KEY> <VALUE>\`\n\nKey yang didukung:\n${allowed}`,
        });
        return;
      }

      if (!isAllowedEnvKey(key)) {
        const allowed = MANAGED_ENV_KEYS.map((k) => `\`${k.key}\``).join(", ");
        await Messages.send(chat.id, {
          text: `⛔ Key \`${key}\` tidak termasuk daftar yang diizinkan.\n\nKey yang didukung:\n${allowed}`,
        });
        return;
      }

      await applyEnvChanges({ set: { [key]: value } });
      const sync = await pushRemoteBotEnv({ set: { [key]: value } });
      const masked = maskEnvValue(key, value);

      await Messages.send(
        chat.id,
        {
          text: [
            `✅ *\`${key}\` berhasil disimpan & langsung aktif!*`,
            `• Nilai: \`${masked}\``,
            sync.synced
              ? "• Cloud Sync: 🟢 Tersinkron terenkripsi ke Erzysh Hub"
              : `• Cloud Sync: ⚠️ ${sync.error || "Lokal saja"}`,
          ].join("\n"),
        },
        true,
        { quoted: message },
      );
      return;
    }

    if (sub === "del" || sub === "delete" || sub === "unset" || sub === "rm") {
      if (chat.isGroup) {
        await Messages.send(
          chat.id,
          {
            text: "⛔ Demi keamanan, `.env del` hanya boleh digunakan di personal chat (DM).",
          },
          true,
          { quoted: message },
        );
        return;
      }

      const key = (args[1] || "").trim().toUpperCase();
      if (!key || !isAllowedEnvKey(key)) {
        const allowed = MANAGED_ENV_KEYS.map((k) => `\`${k.key}\``).join(", ");
        await Messages.send(chat.id, {
          text: `Gunakan: \`.env del <KEY>\`\n\nKey yang didukung:\n${allowed}`,
        });
        return;
      }

      await applyEnvChanges({ unset: [key] });
      const sync = await pushRemoteBotEnv({ unset: [key] });

      await Messages.send(
        chat.id,
        {
          text: [
            `🗑️ *\`${key}\` telah dihapus dari .env & memori aktif.*`,
            sync.synced
              ? "• Cloud Sync: 🟢 Ikut dihapus dari Erzysh Hub"
              : `• Cloud Sync: ⚠️ ${sync.error || "Lokal saja"}`,
          ].join("\n"),
        },
        true,
        { quoted: message },
      );
      return;
    }

    await Messages.send(chat.id, {
      text: "Subcommand tidak dikenali. Gunakan: `.env list`, `.env set <KEY> <VALUE>` (DM only), `.env del <KEY>`, atau `.env pull`.",
    });
  },
} as MessageCommands;

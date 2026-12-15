import type { MessageCommands } from "../../../../lib/types";
import { config, saveConfig } from "../../../core/config";
import { ErzyshAuth } from "../../../services/erzysh-auth";
import { Messages } from "../../../services/message-store";

function normalizeAdminPhone(raw: string): string | null {
  const digits = raw.replace(/\D/g, "");
  if (!digits) return null;
  if (digits.startsWith("08")) {
    const converted = `62${digits.slice(1)}`;
    return /^628[0-9]{7,11}$/.test(converted) ? converted : null;
  }
  if (/^628[0-9]{7,11}$/.test(digits)) return digits;
  return null;
}

export default {
  name: "admin",
  aliases: ["addbot", "perms", "setperms", "permission", "setpermission"],
  description:
    "Kelola daftar admin bot (list, add, remove) termasuk deteksi otomatis dari akun Erzysh admin yang login.",
  isAdminCommand: true,
  category: ["chat", "group"],
  usage: "admin [list | add <nomor/@mention> | remove <nomor/@mention>]",
  execute: async (message, args, chat) => {
    const p = config.prefix[0] || ".";
    const sub = (args[0] || "list").toLowerCase();

    // 1. List admin (nomor config + akun Erzysh admin yang login)
    if (sub === "list" || sub === "ls" || sub === "all") {
      const phoneAdmins = config.admins;
      const erzyshAdmins = ErzyshAuth.listAdminSessions();

      const lines = ["╭─「 *👑 Daftar Admin Wabot* 」"];
      lines.push(`├ *Nomor Admin (${phoneAdmins.length}):*`);
      if (phoneAdmins.length === 0) {
        lines.push("│  _(belum ada nomor admin di config)_");
      } else {
        phoneAdmins.forEach((num, idx) => {
          lines.push(`│  ${idx + 1}. \`${num}\``);
        });
      }

      lines.push(`├ *Akun Erzysh Admin Login (${erzyshAdmins.length}):*`);
      if (erzyshAdmins.length === 0) {
        lines.push("│  _(belum ada akun admin Erzysh yang login)_");
      } else {
        erzyshAdmins.forEach((s, idx) => {
          lines.push(`│  ${idx + 1}. \`${s.username}\` (WA: \`${s.waId}\`)`);
        });
      }

      lines.push(
        `╰───「 \`${p}admin add <nomor>\` • \`${p}admin remove <nomor>\` 」`,
      );

      await Messages.send(chat.id, { text: lines.join("\n") }, true, {
        quoted: message,
      });
      return;
    }

    // Kumpulkan target nomor dari argumen maupun @mention
    const mentionedJids =
      message.message?.extendedTextMessage?.contextInfo?.mentionedJid || [];
    const isRemove = ["remove", "rm", "del", "delete"].includes(sub);
    const isAdd = sub === "add";
    const rawTargets = isAdd || isRemove ? args.slice(1) : args;

    const normalizedTargets: string[] = [];
    for (const token of rawTargets) {
      const norm = normalizeAdminPhone(token);
      if (norm && !normalizedTargets.includes(norm)) {
        normalizedTargets.push(norm);
      }
    }
    for (const jid of mentionedJids) {
      const norm = normalizeAdminPhone(jid.split("@")[0] || "");
      if (norm && !normalizedTargets.includes(norm)) {
        normalizedTargets.push(norm);
      }
    }

    if (normalizedTargets.length === 0) {
      await Messages.send(
        chat.id,
        {
          text: [
            "⚠️ *Nomor tidak valid atau kosong.*",
            `Contoh:`,
            `• \`${p}admin list\``,
            `• \`${p}admin add 6281234567890\``,
            `• \`${p}admin remove 6281234567890\``,
          ].join("\n"),
        },
        true,
        { quoted: message },
      );
      return;
    }

    if (isRemove) {
      const before = config.admins.length;
      const toRemove = new Set(normalizedTargets);
      config.admins = config.admins.filter((a) => !toRemove.has(a));
      const removedCount = before - config.admins.length;
      if (removedCount > 0) {
        await saveConfig();
      }
      await Messages.send(
        chat.id,
        {
          text:
            removedCount > 0
              ? `✅ *${removedCount} admin dihapus:* ${normalizedTargets.map((n) => `\`${n}\``).join(", ")}`
              : "> _Nomor tersebut tidak ada di daftar admin config._",
        },
        true,
        { quoted: message },
      );
      return;
    }

    // Default: add
    const newAdmins = normalizedTargets.filter(
      (user) => !config.admins.includes(user),
    );
    if (newAdmins.length > 0) {
      config.admins.push(...newAdmins);
      await saveConfig();
    }

    await Messages.send(
      chat.id,
      {
        text:
          newAdmins.length > 0
            ? `✅ *Admin ditambahkan:* ${newAdmins.map((n) => `\`${n}\``).join(", ")}`
            : "> _Semua nomor tersebut sudah ada di daftar admin._",
      },
      true,
      { quoted: message },
    );
  },
} as MessageCommands;

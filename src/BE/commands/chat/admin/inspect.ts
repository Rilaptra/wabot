import path from "node:path";
import type { WAMessage } from "@whiskeysockets/baileys";
import type { MessageCommands } from "../../../../lib/types";
import { config } from "../../../core/config";
import {
  analyzeMessageProto,
  buildShortPreview,
  dumpMessageForInspect,
  InspectService,
  type InspectResult,
} from "../../../services/inspect-service";
import { Messages } from "../../../services/message-store";

const COOLDOWN_MS = 2000;
const lastInspectAt = new Map<string, number>();

function formatWibShort(ts: WAMessage["messageTimestamp"] | number): string {
  if (!ts) return "-";
  const num = typeof ts === "number" ? ts : Number(ts);
  if (!Number.isFinite(num) || num <= 0) return "-";
  const ms = num < 1e12 ? num * 1000 : num;
  return new Date(ms).toLocaleTimeString("id-ID", {
    timeZone: "Asia/Jakarta",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function formatInspectReply(
  result: InspectResult,
  title = "Inspect Selesai",
): string {
  const { analysis } = result;
  const chainStr =
    analysis.wrapperChain.length > 0
      ? `${analysis.wrapperChain.join(" -> ")} -> ${analysis.primaryType}`
      : analysis.primaryType;

  const lines = [
    `🔍 *${title}*`,
    `├ Type: \`${chainStr}\``,
    `├ ID: \`${result.stanzaId}\` (SQLite: \`${result.foundInSqlite ? "ya" : "tidak"}\`)`,
    `├ Top Keys: \`${analysis.topKeys.join(", ") || "-"}\``,
    `├ Content Keys: \`${analysis.contentKeys.join(", ") || "-"}\``,
  ];

  if (analysis.highlights.length > 0) {
    lines.push(`├ Highlights: ${analysis.highlights.join(" | ")}`);
  }
  if (result.mediaSummary) {
    lines.push(`├ ${result.mediaSummary}`);
  }
  if (analysis.schemaTree.length > 0) {
    const previewTree = analysis.schemaTree.slice(0, 12).join("\n");
    lines.push(`├ Schema:\n\`\`\`\n${previewTree}\n\`\`\``);
  }
  lines.push(
    `└ Dump: \`debug_inspect/latest-message.json\` & \`snapshots/${path.basename(result.snapshotFile)}\``,
  );

  const full = lines.join("\n");
  return full.length > 1600 ? `${full.slice(0, 1590)}\n...` : full;
}

export default {
  name: "inspect",
  description:
    "Universal message debugger untuk segala jenis pesan WhatsApp (reply, pesan terbaru tanpa reply, list, ID, atau watch pasif) — hemat & anti-ban.",
  aliases: ["debugmsg", "dump", "dbg"],
  isAdminCommand: true,
  category: ["chat", "group"],
  usage:
    "inspect [nomor | list [N] | id <msgId> | watch [detik] [--silent] | watch off | dumps | clear] [--nomedia]",
  async execute(message, args, chat) {
    const p = config.prefix[0] || ".";

    // Anti-spam cooldown ringan per chat
    const now = Date.now();
    const prev = lastInspectAt.get(chat.id) || 0;
    if (now - prev < COOLDOWN_MS) return;
    lastInspectAt.set(chat.id, now);

    const flags = new Set(
      args.filter((a) => a.startsWith("--")).map((a) => a.toLowerCase()),
    );
    const positional = args.filter((a) => !a.startsWith("--"));
    const sub = (positional[0] || "").toLowerCase();
    const arg2 = positional[1] || "";
    const skipMedia = flags.has("--nomedia");
    const silentWatch = flags.has("--silent");

    // 1. Subcommand: clear
    if (sub === "clear" || sub === "reset") {
      const count = InspectService.clearDumps();
      await Messages.send(
        chat.id,
        {
          text: `> _Folder \`debug_inspect/\` dibersihkan (${count} snapshot dihapus)._`,
        },
        true,
        { quoted: message },
      );
      return;
    }

    // 2. Subcommand: dumps
    if (sub === "dumps" || sub === "files") {
      const snaps = InspectService.listSnapshots();
      if (snaps.length === 0) {
        await Messages.send(
          chat.id,
          { text: "> _Belum ada file dump di `debug_inspect/snapshots/`._" },
          true,
          { quoted: message },
        );
        return;
      }
      const rows = snaps.slice(0, 15).map((s, i) => {
        const kb = (s.sizeBytes / 1024).toFixed(1);
        return `*${i + 1}.* \`${s.name}\` (${kb} KB)`;
      });
      await Messages.send(
        chat.id,
        {
          text: `🗂️ *Daftar Dump Inspect* (${snaps.length}/20)\n\n${rows.join("\n")}\n\n> _Gunakan \`${p}inspect clear\` untuk membersihkan._`,
        },
        true,
        { quoted: message },
      );
      return;
    }

    // 3. Subcommand: watch [detik | off] [--silent]
    if (sub === "watch" || sub === "arm") {
      if (arg2.toLowerCase() === "off" || arg2.toLowerCase() === "stop") {
        const stopped = InspectService.disarmWatch(chat.id);
        await Messages.send(
          chat.id,
          {
            text: stopped
              ? "> _Mode `inspect watch` di chat ini dimatikan._"
              : "> _Mode `inspect watch` sedang tidak aktif di chat ini._",
          },
          true,
          { quoted: message },
        );
        return;
      }

      const sec = /^\d+$/.test(arg2) ? parseInt(arg2, 10) : 60;
      const { durationSec } = InspectService.armWatch(
        chat.id,
        sec,
        silentWatch,
        async (result) => {
          await Messages.send(chat.id, {
            text: formatInspectReply(result, "Inspect Watch Tertangkap"),
          });
        },
      );

      await Messages.send(
        chat.id,
        {
          text: `👁️ *Inspect Watch Aktif* (${durationSec} detik, one-shot${silentWatch ? ", silent" : ""})\n> _Kirim atau teruskan pesan apapun (button, interactive, stiker, poll, dll.) ke chat ini—pesan berikutnya otomatis di-dump ke \`debug_inspect/latest-message.json\` lalu watch mati otomatis._`,
        },
        true,
        { quoted: message },
      );
      return;
    }

    // 4. Subcommand: list [N]
    if (sub === "list" || sub === "recent") {
      const limit = /^\d+$/.test(arg2)
        ? Math.max(1, Math.min(20, parseInt(arg2, 10)))
        : 10;
      const recent = Messages.listRecentByChat(
        chat.id,
        limit,
        message.key.id || undefined,
      );

      if (recent.length === 0) {
        await Messages.send(
          chat.id,
          {
            text: "> _Belum ada riwayat pesan tersimpan di chat ini._",
          },
          true,
          { quoted: message },
        );
        return;
      }

      const rows = recent.map((m, i) => {
        const protoInfo = analyzeMessageProto(m.message);
        const sender = m.key.fromMe ? "Saya" : m.pushName || "User";
        const preview = buildShortPreview(m);
        return `*${i + 1}.* \`${protoInfo.primaryType}\` • ${sender} (${formatWibShort(m.messageTimestamp)})\n   ↳ ${preview}`;
      });

      await Messages.send(
        chat.id,
        {
          text: `📋 *Pesan Terbaru di Chat Ini* (${recent.length})\n\n${rows.join("\n")}\n\n> _Ketik \`${p}inspect <nomor>\` untuk dump lengkap pesan tanpa perlu reply._`,
        },
        true,
        { quoted: message },
      );
      return;
    }

    // 5. Subcommand: id <messageId>
    if (sub === "id" && arg2) {
      const stored = await Messages.get(arg2);
      if (!stored) {
        await Messages.send(
          chat.id,
          {
            text: `> _Pesan dengan ID \`${arg2}\` tidak ditemukan di SQLite._`,
          },
          true,
          { quoted: message },
        );
        return;
      }
      const result = await dumpMessageForInspect(stored, {
        source: "by-id",
        foundInSqlite: true,
        skipMedia,
      });
      await Messages.send(chat.id, { text: formatInspectReply(result) }, true, {
        quoted: message,
      });
      return;
    }

    // 6. Mode Reply (jika user me-reply pesan)
    const ext = message.message?.extendedTextMessage;
    const ctx = ext?.contextInfo;
    const quoted = ctx?.quotedMessage;
    const stanzaId = ctx?.stanzaId;

    if ((quoted || stanzaId) && !/^\d+$/.test(sub)) {
      const storedMsg = stanzaId ? await Messages.get(stanzaId) : undefined;
      const targetMsg: WAMessage =
        storedMsg ||
        ({
          key: {
            remoteJid: chat.id,
            id: stanzaId || "quoted",
            fromMe: false,
          },
          message: quoted,
        } as WAMessage);

      const result = await dumpMessageForInspect(targetMsg, {
        source: "reply",
        foundInSqlite: Boolean(storedMsg),
        quotedMessage: quoted ?? null,
        skipMedia,
      });

      await Messages.send(chat.id, { text: formatInspectReply(result) }, true, {
        quoted: message,
      });
      return;
    }

    // 7. Mode Tanpa Reply: .inspect (terbaru) atau .inspect <nomor>
    const idx = /^\d+$/.test(sub) ? Math.max(1, parseInt(sub, 10)) : 1;
    const recent = Messages.listRecentByChat(
      chat.id,
      Math.max(idx, 1),
      message.key.id || undefined,
    );
    const targetMsg = recent[idx - 1];

    if (!targetMsg) {
      await Messages.send(
        chat.id,
        {
          text: `> _Pesan urutan ke-${idx} tidak ditemukan di chat ini. Coba \`${p}inspect list\` atau aktifkan \`${p}inspect watch\`._`,
        },
        true,
        { quoted: message },
      );
      return;
    }

    const result = await dumpMessageForInspect(targetMsg, {
      source: `recent-#${idx}`,
      foundInSqlite: true,
      skipMedia,
    });

    await Messages.send(
      chat.id,
      { text: formatInspectReply(result, `Inspect Pesan #${idx}`) },
      true,
      { quoted: message },
    );
  },
} as MessageCommands;

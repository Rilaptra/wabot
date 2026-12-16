import {
  downloadMediaMessage,
  extractMessageContent,
  generateWAMessageFromContent,
  prepareWAMessageMedia,
  proto,
  type WAMessage,
} from "@whiskeysockets/baileys";
import type { MessageCommands } from "../../../../lib/types";
import { sock } from "../../../core/bot";
import { config } from "../../../core/config";
import { Messages } from "../../../services/message-store";
import {
  extractStickerFromMessage,
  SnipeStore,
  type SnipeEntry,
  type SnipeKind,
  type SnipeMediaType,
  unwrapViewOnceMessage,
} from "../../../services/snipe-store";

const MEDIA_LABELS: Record<SnipeMediaType, string> = {
  text: "Teks",
  image: "Gambar",
  video: "Video",
  audio: "Audio/VN",
  sticker: "Stiker",
  document: "Dokumen",
  other: "Lainnya",
};

function formatWibTime(msOrSec: number | null): string {
  if (!msOrSec) return "-";
  const ms = msOrSec < 1e12 ? msOrSec * 1000 : msOrSec;
  return new Date(ms).toLocaleString("id-ID", {
    timeZone: "Asia/Jakarta",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function formatSender(
  senderJid: string | null,
  senderName: string | null,
): { label: string; mention?: string } {
  if (!senderJid || senderJid === "me") {
    return { label: senderName || "Saya" };
  }
  const number = senderJid.split("@")[0].split(":")[0];
  if (senderName) {
    return { label: `${senderName} (@${number})`, mention: senderJid };
  }
  return { label: `@${number}`, mention: senderJid };
}

async function sendViewOnceFromMessage(
  chatId: string,
  targetMsg: WAMessage,
  quotedMessage: WAMessage,
  headerLines: string[],
  mentions: string[],
): Promise<boolean> {
  const vo = unwrapViewOnceMessage(targetMsg.message);
  if (!vo) return false;

  const unwrappedMsg: WAMessage = {
    ...targetMsg,
    message: vo.innerMessage,
  };

  const buffer = (await downloadMediaMessage(
    unwrappedMsg,
    "buffer",
    {},
  )) as Buffer;

  const captionLines = [...headerLines];
  if (vo.caption) {
    captionLines.push("", `💬 *Caption:*\n${vo.caption}`);
  }
  const caption = captionLines.join("\n");

  if (vo.mediaType === "image") {
    await Messages.send(chatId, { image: buffer, caption, mentions }, true, {
      quoted: quotedMessage,
    });
    return true;
  }

  if (vo.mediaType === "video") {
    await Messages.send(chatId, { video: buffer, caption, mentions }, true, {
      quoted: quotedMessage,
    });
    return true;
  }

  if (vo.mediaType === "audio") {
    const isPtt = Boolean(vo.innerMessage.audioMessage?.ptt);
    const mimetype =
      vo.innerMessage.audioMessage?.mimetype || "audio/ogg; codecs=opus";
    await Messages.send(chatId, { text: caption, mentions }, true, {
      quoted: quotedMessage,
    });
    await Messages.send(chatId, { audio: buffer, mimetype, ptt: isPtt }, true, {
      quoted: quotedMessage,
    });
    return true;
  }

  return false;
}

async function sendSnipedEntry(
  chatId: string,
  entry: SnipeEntry,
  index: number,
  total: number,
  quotedMessage: WAMessage,
): Promise<void> {
  const { label: senderLabel, mention } = formatSender(
    entry.senderJid,
    entry.senderName,
  );
  const mentions = mention ? [mention] : [];
  const isViewOnce = entry.kind === "viewonce";

  const headerLines = isViewOnce
    ? [
        `👁️ *SNIPE SEKALI LIHAT* (#${index}/${total})`,
        `👤 *Pengirim:* ${senderLabel}`,
        `🕒 *Dikirim:* ${formatWibTime(entry.originalTimestamp ?? entry.capturedAt)} WIB`,
        `📦 *Tipe:* ${MEDIA_LABELS[entry.mediaType]}`,
      ]
    : [
        `🎯 *SNIPE PESAN TERHAPUS* (#${index}/${total})`,
        `👤 *Pengirim:* ${senderLabel}`,
        `🕒 *Dikirim:* ${formatWibTime(entry.originalTimestamp)} WIB`,
        `🗑️ *Dihapus:* ${formatWibTime(entry.capturedAt)} WIB`,
        `📦 *Tipe:* ${MEDIA_LABELS[entry.mediaType]}`,
      ];

  // Cek apakah pesan tersebut adalah media sekali lihat (baik dari snipe vo maupun vo yang dihapus)
  if (unwrapViewOnceMessage(entry.message.message)) {
    try {
      const sent = await sendViewOnceFromMessage(
        chatId,
        entry.message,
        quotedMessage,
        headerLines,
        mentions,
      );
      if (sent) return;
    } catch (error) {
      await Messages.send(
        chatId,
        {
          text: `${headerLines.join("\n")}\n\n> _Gagal mengunduh media sekali lihat (mungkin sudah kedaluwarsa di server WhatsApp): ${
            error instanceof Error ? error.message : "Unknown error"
          }_`,
          mentions,
        },
        true,
        { quoted: quotedMessage },
      );
      return;
    }
  }

  // Stiker yang dihapus (stiker statis, animasi, maupun Sound Sticker)
  const stickerInfo = extractStickerFromMessage(entry.message);
  if (stickerInfo) {
    try {
      const stickerBuf =
        entry.mediaBlob ||
        ((await downloadMediaMessage(
          stickerInfo.wrapped,
          "buffer",
          {},
        )) as Buffer);

      let audioBuf: Buffer | null = entry.audioBlob;
      if (!audioBuf && stickerInfo.sticker.audioMessage) {
        try {
          const audioWrapper: WAMessage = {
            key: stickerInfo.wrapped.key,
            message: { audioMessage: stickerInfo.sticker.audioMessage },
          };
          audioBuf = (await downloadMediaMessage(
            audioWrapper,
            "buffer",
            {},
          )) as Buffer;
        } catch {
          audioBuf = null;
        }
      }

      const isAnimated = Boolean(stickerInfo.sticker.isAnimated);

      await Messages.send(
        chatId,
        { text: headerLines.join("\n"), mentions },
        true,
        { quoted: quotedMessage },
      );

      if (audioBuf && stickerInfo.sticker.audioMessage) {
        const seconds = Number(stickerInfo.sticker.audioMessage.seconds) || 0;
        const mimetype =
          stickerInfo.sticker.audioMessage.mimetype || "audio/ogg; codecs=opus";
        const [stickerMedia, audioMedia] = await Promise.all([
          prepareWAMessageMedia(
            { sticker: stickerBuf, isAnimated },
            { upload: sock.waUploadToServer },
          ),
          prepareWAMessageMedia(
            {
              audio: audioBuf,
              mimetype,
              ptt: false,
              ...(seconds > 0 ? { seconds } : {}),
            },
            { upload: sock.waUploadToServer },
          ),
        ]);

        const audioMsg = audioMedia.audioMessage;
        if (audioMsg) {
          audioMsg.ptt = undefined;
          if (!audioMsg.seconds && seconds > 0) {
            audioMsg.seconds = seconds;
          }
        }

        const waMsg = generateWAMessageFromContent(
          chatId,
          proto.Message.create({
            audioStickerMessage: {
              message: {
                stickerMessage: {
                  ...stickerMedia.stickerMessage,
                  isAnimated,
                  audioMessage: audioMsg,
                },
              },
            },
          }),
          {
            userJid: sock.user?.id || "",
            quoted: quotedMessage,
          },
        );

        await sock.relayMessage(chatId, waMsg.message!, {
          messageId: waMsg.key.id!,
        });
        Messages.add(waMsg);
      } else {
        await Messages.send(chatId, { sticker: stickerBuf, isAnimated }, true, {
          quoted: quotedMessage,
        });
      }
      return;
    } catch {
      await Messages.send(
        chatId,
        {
          text: `${headerLines.join("\n")}\n\n> _Stiker sudah tidak tersedia di server WhatsApp dan belum sempat ter-cache._`,
          mentions,
        },
        true,
        { quoted: quotedMessage },
      );
      return;
    }
  }

  const content = extractMessageContent(entry.message.message);

  // Media non-viewOnce yang dihapus (gambar, video, audio, dokumen)
  if (
    content &&
    (content.imageMessage ||
      content.videoMessage ||
      content.audioMessage ||
      content.documentMessage)
  ) {
    try {
      const buffer = (await downloadMediaMessage(
        entry.message,
        "buffer",
        {},
      )) as Buffer;

      if (content.imageMessage) {
        const caption = [
          ...headerLines,
          ...(content.imageMessage.caption
            ? ["", `💬 *Caption:*\n${content.imageMessage.caption}`]
            : []),
        ].join("\n");
        await Messages.send(
          chatId,
          { image: buffer, caption, mentions },
          true,
          { quoted: quotedMessage },
        );
        return;
      }

      if (content.videoMessage) {
        const caption = [
          ...headerLines,
          ...(content.videoMessage.caption
            ? ["", `💬 *Caption:*\n${content.videoMessage.caption}`]
            : []),
        ].join("\n");
        await Messages.send(
          chatId,
          { video: buffer, caption, mentions },
          true,
          { quoted: quotedMessage },
        );
        return;
      }

      if (content.audioMessage) {
        await Messages.send(
          chatId,
          { text: headerLines.join("\n"), mentions },
          true,
          { quoted: quotedMessage },
        );
        await Messages.send(
          chatId,
          {
            audio: buffer,
            mimetype: content.audioMessage.mimetype || "audio/ogg; codecs=opus",
            ptt: Boolean(content.audioMessage.ptt),
          },
          true,
          { quoted: quotedMessage },
        );
        return;
      }

      if (content.documentMessage) {
        const caption = [
          ...headerLines,
          ...(content.documentMessage.caption
            ? ["", `💬 *Caption:*\n${content.documentMessage.caption}`]
            : []),
        ].join("\n");
        await Messages.send(
          chatId,
          {
            document: buffer,
            mimetype:
              content.documentMessage.mimetype || "application/octet-stream",
            fileName: content.documentMessage.fileName || "file",
            caption,
            mentions,
          },
          true,
          { quoted: quotedMessage },
        );
        return;
      }
    } catch {
      const fallbackText = entry.textPreview
        ? `\n\n💬 *Caption/Info:*\n${entry.textPreview}`
        : "";
      await Messages.send(
        chatId,
        {
          text: `${headerLines.join("\n")}${fallbackText}\n\n> _Media sudah tidak tersedia di server WhatsApp, hanya metadata/teks yang tersisa._`,
          mentions,
        },
        true,
        { quoted: quotedMessage },
      );
      return;
    }
  }

  // Pesan teks biasa
  const bodyText =
    content?.conversation ||
    content?.extendedTextMessage?.text ||
    entry.textPreview ||
    "(Isi pesan kosong)";

  await Messages.send(
    chatId,
    {
      text: `${headerLines.join("\n")}\n\n💬 *Isi Pesan:*\n${bodyText}`,
      mentions,
    },
    true,
    { quoted: quotedMessage },
  );
}

async function sendEntryList(
  chatId: string,
  kind: SnipeKind,
  quotedMessage: WAMessage,
): Promise<void> {
  const entries = SnipeStore.listEntries(chatId, kind, 10);
  const p = config.prefix[0] || ".";

  if (entries.length === 0) {
    await Messages.send(
      chatId,
      {
        text:
          kind === "viewonce"
            ? "> _Belum ada media sekali lihat yang terekam di chat ini._"
            : "> _Belum ada pesan terhapus yang terekam di chat ini._",
      },
      true,
      { quoted: quotedMessage },
    );
    return;
  }

  const mentions: string[] = [];
  const lines = [
    kind === "viewonce"
      ? `👁️ *DAFTAR MEDIA SEKALI LIHAT* (${entries.length} terbaru)`
      : `🎯 *DAFTAR PESAN TERHAPUS* (${entries.length} terbaru)`,
    "",
  ];

  entries.forEach((entry, idx) => {
    const { label, mention } = formatSender(entry.senderJid, entry.senderName);
    if (mention && !mentions.includes(mention)) mentions.push(mention);
    const preview =
      entry.textPreview.length > 60
        ? `${entry.textPreview.slice(0, 60)}…`
        : entry.textPreview || `[${MEDIA_LABELS[entry.mediaType]}]`;
    lines.push(
      `*${idx + 1}.* [${MEDIA_LABELS[entry.mediaType]}] ${label}`,
      `   🕒 ${formatWibTime(entry.capturedAt)} WIB`,
      `   ↳ ${preview}`,
    );
  });

  lines.push(
    "",
    kind === "viewonce"
      ? `> _Ketik \`${p}snipe vo <nomor>\` untuk mengirim ulang media._`
      : `> _Ketik \`${p}snipe <nomor>\` untuk melihat/mengirim ulang pesan._`,
  );

  await Messages.send(chatId, { text: lines.join("\n"), mentions }, true, {
    quoted: quotedMessage,
  });
}

const SNIPE_COOLDOWN_MS = 8_000;
const lastSnipeByChat = new Map<string, number>();

export default {
  name: "snipe",
  description:
    "Lihat pesan yang sudah dihapus di chat ini atau kirim ulang media sekali lihat (view-once).",
  aliases: ["sniper", "rvo", "viewonce", "antidelete"],
  category: ["chat", "group"],
  usage:
    "snipe [nomor | list | vo [nomor|list] | clear] (atau reply pesan sekali lihat)",
  async execute(message, args, chat) {
    const now = Date.now();
    const lastUsedAt = lastSnipeByChat.get(chat.id) ?? 0;
    if (now - lastUsedAt < SNIPE_COOLDOWN_MS) {
      return;
    }
    lastSnipeByChat.set(chat.id, now);

    const p = config.prefix[0] || ".";
    const firstArg = (args[0] || "").toLowerCase();
    const secondArg = (args[1] || "").toLowerCase();

    // 1. Jika user me-reply langsung pesan sekali lihat (view-once)
    const ctx = message.message?.extendedTextMessage?.contextInfo;
    if (
      ctx?.quotedMessage &&
      (!firstArg || ["vo", "viewonce", "1x", "rvo"].includes(firstArg))
    ) {
      let targetQuoted: WAMessage | null = null;

      if (ctx.stanzaId) {
        const fromStore = await Messages.get(ctx.stanzaId);
        if (fromStore && unwrapViewOnceMessage(fromStore.message)) {
          targetQuoted = fromStore;
        }
      }

      if (!targetQuoted && unwrapViewOnceMessage(ctx.quotedMessage)) {
        targetQuoted = {
          key: {
            remoteJid: chat.id,
            id: ctx.stanzaId || undefined,
            participant: ctx.participant || undefined,
          },
          message: ctx.quotedMessage,
        } as WAMessage;
      }

      if (targetQuoted) {
        const senderJid =
          ctx.participant || targetQuoted.key?.participant || null;
        const { label: senderLabel, mention } = formatSender(
          senderJid,
          targetQuoted.pushName || null,
        );
        const mentions = mention ? [mention] : [];
        const vo = unwrapViewOnceMessage(targetQuoted.message);

        const headerLines = [
          "👁️ *SNIPE SEKALI LIHAT (Reply)*",
          `👤 *Pengirim:* ${senderLabel}`,
          `📦 *Tipe:* ${vo ? MEDIA_LABELS[vo.mediaType] : "Media"}`,
        ];

        try {
          const sent = await sendViewOnceFromMessage(
            chat.id,
            targetQuoted,
            message,
            headerLines,
            mentions,
          );
          if (sent) return;
        } catch (error) {
          await Messages.send(
            chat.id,
            {
              text: `> _Gagal mengunduh media sekali lihat yang di-reply: ${
                error instanceof Error ? error.message : "Media kedaluwarsa."
              }_`,
            },
            true,
            { quoted: message },
          );
          return;
        }
      }
    }

    // 2. Bersihkan riwayat snipe di chat ini
    if (firstArg === "clear" || firstArg === "reset") {
      const targetKind: SnipeKind | undefined = [
        "vo",
        "viewonce",
        "1x",
      ].includes(secondArg)
        ? "viewonce"
        : secondArg === "deleted"
          ? "deleted"
          : undefined;
      const removed = SnipeStore.clearChat(chat.id, targetKind);
      await Messages.send(
        chat.id,
        {
          text: `> _Riwayat snipe${targetKind ? ` (${targetKind})` : ""} di chat ini dibersihkan (${removed} item dihapus)._`,
        },
        true,
        { quoted: message },
      );
      return;
    }

    // 3. Mode View-Once (.snipe vo [nomor|list])
    if (["vo", "viewonce", "1x", "rvo"].includes(firstArg)) {
      if (secondArg === "list" || secondArg === "all") {
        await sendEntryList(chat.id, "viewonce", message);
        return;
      }

      const idx = /^\d+$/.test(secondArg)
        ? Math.max(1, parseInt(secondArg, 10))
        : 1;
      const total = SnipeStore.count(chat.id, "viewonce");
      const entry = SnipeStore.getEntry(chat.id, "viewonce", idx);

      if (!entry) {
        await Messages.send(
          chat.id,
          {
            text:
              total > 0
                ? `> _Hanya ada ${total} media sekali lihat terekam di chat ini. Coba \`${p}snipe vo 1\` sampai \`${p}snipe vo ${total}\`._`
                : `> _Belum ada media sekali lihat yang terekam di chat ini. Kamu juga bisa langsung reply media sekali lihat lalu ketik \`${p}snipe\`._`,
          },
          true,
          { quoted: message },
        );
        return;
      }

      await sendSnipedEntry(chat.id, entry, idx, total, message);
      return;
    }

    // 4. Mode Daftar Pesan Dihapus (.snipe list)
    if (firstArg === "list" || firstArg === "all") {
      await sendEntryList(chat.id, "deleted", message);
      return;
    }

    // 5. Default: Mode Pesan Dihapus (.snipe [nomor])
    const idx = /^\d+$/.test(firstArg)
      ? Math.max(1, parseInt(firstArg, 10))
      : 1;
    const totalDeleted = SnipeStore.count(chat.id, "deleted");
    const entry = SnipeStore.getEntry(chat.id, "deleted", idx);

    if (!entry) {
      const totalVo = SnipeStore.count(chat.id, "viewonce");
      const voHint =
        totalVo > 0
          ? `\n> _💡 Ada *${totalVo}* media sekali lihat tersimpan — ketik \`${p}snipe vo\` untuk mengirim ulang._`
          : "";
      await Messages.send(
        chat.id,
        {
          text:
            totalDeleted > 0
              ? `> _Hanya ada ${totalDeleted} pesan terhapus terekam di chat ini. Coba \`${p}snipe 1\` sampai \`${p}snipe ${totalDeleted}\`._`
              : `> _Belum ada pesan yang dihapus di chat ini sejak bot aktif._${voHint}`,
        },
        true,
        { quoted: message },
      );
      return;
    }

    await sendSnipedEntry(chat.id, entry, idx, totalDeleted, message);
  },
} as MessageCommands;

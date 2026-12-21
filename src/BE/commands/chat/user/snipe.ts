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
  targetLabel?: string,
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
        ...(targetLabel ? [`💬 *Chat Target:* ${targetLabel}`] : []),
        `👤 *Pengirim:* ${senderLabel}`,
        `🕒 *Dikirim:* ${formatWibTime(entry.originalTimestamp ?? entry.capturedAt)} WIB`,
        `📦 *Tipe:* ${MEDIA_LABELS[entry.mediaType]}`,
      ]
    : [
        `🎯 *SNIPE PESAN TERHAPUS* (#${index}/${total})`,
        ...(targetLabel ? [`💬 *Chat Target:* ${targetLabel}`] : []),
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

const SNIPE_SUBCOMMANDS = new Set([
  "vo",
  "viewonce",
  "1x",
  "rvo",
  "list",
  "all",
  "clear",
  "reset",
  "chats",
  "chat",
  "inbox",
  "allchats",
]);

const GROUP_SUBJECT_TTL_MS = 5 * 60_000;
const groupSubjectCache = new Map<
  string,
  { subject: string; fetchedAt: number }
>();

function stripDeviceFromJid(jid: string): string {
  const [user, server] = jid.split("@");
  if (!server) return jid;
  return `${user.split(":")[0]}@${server}`;
}

async function resolveChatDisplayName(
  chatJid: string,
  fallbackSenderName?: string | null,
): Promise<string> {
  const cleanJid = stripDeviceFromJid(chatJid);
  if (cleanJid === "status@broadcast") {
    return "📢 Status WhatsApp";
  }

  if (cleanJid.endsWith("@g.us")) {
    const cached = groupSubjectCache.get(cleanJid);
    if (cached && Date.now() - cached.fetchedAt < GROUP_SUBJECT_TTL_MS) {
      return `👥 ${cached.subject}`;
    }
    try {
      const meta = await sock.groupMetadata(cleanJid);
      if (meta?.subject) {
        groupSubjectCache.set(cleanJid, {
          subject: meta.subject,
          fetchedAt: Date.now(),
        });
        return `👥 ${meta.subject}`;
      }
    } catch {
      // Fallback to raw group JID
    }
    return `👥 ${cleanJid}`;
  }

  if (cleanJid.endsWith("@lid")) {
    try {
      const pn = await sock.signalRepository?.lidMapping?.getPNForLID(cleanJid);
      if (pn) {
        const pnDigits = stripDeviceFromJid(pn).split("@")[0];
        return fallbackSenderName
          ? `+${pnDigits} (${fallbackSenderName})`
          : `+${pnDigits}`;
      }
    } catch {
      // Fallback to sender name or LID
    }
    return fallbackSenderName || cleanJid;
  }

  if (cleanJid.endsWith("@s.whatsapp.net")) {
    const digits = cleanJid.split("@")[0];
    return fallbackSenderName
      ? `+${digits} (${fallbackSenderName})`
      : `+${digits}`;
  }

  return fallbackSenderName || cleanJid;
}

async function expandTargetJids(chatJid: string): Promise<string[]> {
  const cleanJid = stripDeviceFromJid(chatJid);
  const jids = new Set<string>([cleanJid]);
  if (cleanJid.endsWith("@lid")) {
    try {
      const pn = await sock.signalRepository?.lidMapping?.getPNForLID(cleanJid);
      if (pn) jids.add(stripDeviceFromJid(pn));
    } catch {
      // Ignore LID mapping lookup error
    }
  } else if (cleanJid.endsWith("@s.whatsapp.net")) {
    try {
      const lid =
        await sock.signalRepository?.lidMapping?.getLIDForPN(cleanJid);
      if (lid) jids.add(stripDeviceFromJid(lid));
    } catch {
      // Ignore LID mapping lookup error
    }
  }
  return [...jids];
}

function normalizePhoneDigits(raw: string): string | null {
  const digits = raw.replace(/\D/g, "");
  if (digits.length < 8 || digits.length > 15) return null;
  if (digits.startsWith("0")) {
    return `62${digits.slice(1)}`;
  }
  return digits;
}

function isTargetCandidate(rawArg: string, message: WAMessage): boolean {
  const trimmed = rawArg.trim();
  if (!trimmed) return false;
  if (SNIPE_SUBCOMMANDS.has(trimmed.toLowerCase())) return false;

  if (/^#\d+$/.test(trimmed) || trimmed === "status@broadcast") {
    return true;
  }

  if (
    trimmed.endsWith("@s.whatsapp.net") ||
    trimmed.endsWith("@lid") ||
    trimmed.endsWith("@g.us")
  ) {
    return true;
  }

  if (/^@\d{6,}$/.test(trimmed)) {
    return true;
  }

  if (
    /^[+]?\d[\d\-().]{6,}$/.test(trimmed) &&
    normalizePhoneDigits(trimmed) !== null
  ) {
    return true;
  }

  const mentioned =
    message.message?.extendedTextMessage?.contextInfo?.mentionedJid;
  if (trimmed.startsWith("@") && mentioned && mentioned.length > 0) {
    return true;
  }

  return false;
}

async function resolveTargetChat(
  rawArg: string,
  message: WAMessage,
): Promise<{
  targetJids: string[];
  displayLabel: string;
  cmdToken: string;
} | null> {
  const trimmed = rawArg.trim();
  if (!trimmed) return null;

  if (/^#\d+$/.test(trimmed)) {
    const idx = parseInt(trimmed.slice(1), 10);
    if (!Number.isFinite(idx) || idx < 1) return null;
    const chats = SnipeStore.listChats(50);
    const selected = chats[idx - 1];
    if (!selected) return null;
    const [targetJids, displayLabel] = await Promise.all([
      expandTargetJids(selected.chatJid),
      resolveChatDisplayName(selected.chatJid, selected.lastSenderName),
    ]);
    return {
      targetJids,
      displayLabel,
      cmdToken: `#${idx}`,
    };
  }

  if (trimmed === "status@broadcast") {
    return {
      targetJids: ["status@broadcast"],
      displayLabel: "📢 Status WhatsApp",
      cmdToken: "status@broadcast",
    };
  }

  const targetJids = new Set<string>();
  const mentioned =
    message.message?.extendedTextMessage?.contextInfo?.mentionedJid;

  if (trimmed.endsWith("@g.us")) {
    const cleanGroup = stripDeviceFromJid(trimmed);
    targetJids.add(cleanGroup);
    return {
      targetJids: [...targetJids],
      displayLabel: await resolveChatDisplayName(cleanGroup),
      cmdToken: cleanGroup,
    };
  }

  if (trimmed.endsWith("@lid")) {
    const lid = stripDeviceFromJid(trimmed);
    targetJids.add(lid);
    try {
      const pn = await sock.signalRepository?.lidMapping?.getPNForLID(lid);
      if (pn) {
        const cleanPn = stripDeviceFromJid(pn);
        targetJids.add(cleanPn);
        const pnDigits = cleanPn.split("@")[0];
        return {
          targetJids: [...targetJids],
          displayLabel: `+${pnDigits}`,
          cmdToken: pnDigits,
        };
      }
    } catch {
      // Ignore LID mapping lookup error
    }
    return {
      targetJids: [...targetJids],
      displayLabel: lid,
      cmdToken: lid,
    };
  }

  if (trimmed.startsWith("@") && mentioned && mentioned.length > 0) {
    const firstMention = stripDeviceFromJid(mentioned[0]);
    if (firstMention.endsWith("@lid")) {
      targetJids.add(firstMention);
      try {
        const pn =
          await sock.signalRepository?.lidMapping?.getPNForLID(firstMention);
        if (pn) {
          const cleanPn = stripDeviceFromJid(pn);
          targetJids.add(cleanPn);
          const pnDigits = cleanPn.split("@")[0];
          return {
            targetJids: [...targetJids],
            displayLabel: `+${pnDigits}`,
            cmdToken: pnDigits,
          };
        }
      } catch {
        // Ignore LID mapping lookup error
      }
      return {
        targetJids: [...targetJids],
        displayLabel: firstMention,
        cmdToken: firstMention,
      };
    }
    if (firstMention.endsWith("@s.whatsapp.net")) {
      const digits = firstMention.split("@")[0];
      targetJids.add(firstMention);
      try {
        const lid =
          await sock.signalRepository?.lidMapping?.getLIDForPN(firstMention);
        if (lid) targetJids.add(stripDeviceFromJid(lid));
      } catch {
        // Ignore LID mapping lookup error
      }
      return {
        targetJids: [...targetJids],
        displayLabel: `+${digits}`,
        cmdToken: digits,
      };
    }
  }

  const rawNumberPart = trimmed.endsWith("@s.whatsapp.net")
    ? trimmed.split("@")[0]
    : trimmed;
  const digits = normalizePhoneDigits(rawNumberPart);
  if (!digits) return null;

  const pnJid = `${digits}@s.whatsapp.net`;
  targetJids.add(pnJid);
  try {
    const lid = await sock.signalRepository?.lidMapping?.getLIDForPN(pnJid);
    if (lid) targetJids.add(stripDeviceFromJid(lid));
  } catch {
    // Ignore LID mapping lookup error
  }

  return {
    targetJids: [...targetJids],
    displayLabel: `+${digits}`,
    cmdToken: digits,
  };
}

async function sendEntryList(
  replyChatId: string,
  targetJids: string[],
  kind: SnipeKind,
  quotedMessage: WAMessage,
  targetLabel?: string,
  targetCmdToken?: string,
): Promise<void> {
  const entries = SnipeStore.listEntries(targetJids, kind, 10);
  const p = config.prefix[0] || ".";
  const scopeLabel = targetLabel ? `di chat ${targetLabel}` : "di chat ini";
  const cmdPrefix = targetCmdToken
    ? `${p}snipe ${targetCmdToken}`
    : `${p}snipe`;

  if (entries.length === 0) {
    await Messages.send(
      replyChatId,
      {
        text:
          kind === "viewonce"
            ? `> _Belum ada media sekali lihat yang terekam ${scopeLabel}._`
            : `> _Belum ada pesan terhapus yang terekam ${scopeLabel}._`,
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
    ...(targetLabel ? [`💬 *Chat Target:* ${targetLabel}`] : []),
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
      ? `> _Ketik \`${cmdPrefix} vo <nomor>\` untuk mengirim ulang media._`
      : `> _Ketik \`${cmdPrefix} <nomor>\` untuk melihat/mengirim ulang pesan._`,
  );

  await Messages.send(replyChatId, { text: lines.join("\n"), mentions }, true, {
    quoted: quotedMessage,
  });
}

async function sendChatList(
  replyChatId: string,
  quotedMessage: WAMessage,
): Promise<void> {
  const chats = SnipeStore.listChats(20);
  const p = config.prefix[0] || ".";

  if (chats.length === 0) {
    await Messages.send(
      replyChatId,
      {
        text: "> _Belum ada riwayat snipe (pesan terhapus / view-once) di chat mana pun._",
      },
      true,
      { quoted: quotedMessage },
    );
    return;
  }

  const labels = await Promise.all(
    chats.map((item) =>
      resolveChatDisplayName(item.chatJid, item.lastSenderName),
    ),
  );

  const lines = [`📋 *DAFTAR CHAT SNIPE* (${chats.length} terbaru)`, ""];
  chats.forEach((item, idx) => {
    const counts: string[] = [];
    if (item.deletedCount > 0) counts.push(`${item.deletedCount} deleted`);
    if (item.viewOnceCount > 0) counts.push(`${item.viewOnceCount} vo`);
    const countsPart = counts.join(", ") || "0 item";
    lines.push(
      `*#${idx + 1}.* ${labels[idx]}`,
      `   📦 ${countsPart} • 🕒 ${formatWibTime(item.lastCapturedAt)} WIB`,
    );
  });

  lines.push(
    "",
    `> _Ketik \`${p}snipe #<no>\`, \`${p}snipe #<no> list\`, atau \`${p}snipe #<no> vo\` untuk melihat isi chat tersebut._`,
  );

  await Messages.send(replyChatId, { text: lines.join("\n") }, true, {
    quoted: quotedMessage,
  });
}

const SNIPE_COOLDOWN_MS = 8_000;
const lastSnipeByChat = new Map<string, number>();

export default {
  name: "snipe",
  description:
    "Lihat pesan yang sudah dihapus di chat ini (atau chat nomor/grup lain khusus admin/owner) serta kirim ulang media sekali lihat (view-once).",
  aliases: ["sniper", "rvo", "viewonce", "antidelete"],
  category: ["chat", "group"],
  usage:
    "snipe [chats | #<no> | no_hp] [nomor | list | vo [nomor|list] | clear] (atau reply pesan sekali lihat)",
  async execute(message, args, chat) {
    const now = Date.now();
    if (!chat.isAdmin) {
      const lastUsedAt = lastSnipeByChat.get(chat.id) ?? 0;
      if (now - lastUsedAt < SNIPE_COOLDOWN_MS) {
        return;
      }
      lastSnipeByChat.set(chat.id, now);
    }

    const p = config.prefix[0] || ".";
    const rawFirstArg = args[0] || "";
    const lowerFirstArg = rawFirstArg.toLowerCase();

    if (["chats", "chat", "inbox", "allchats"].includes(lowerFirstArg)) {
      if (!chat.isAdmin) {
        await Messages.send(
          chat.id,
          {
            text: "> _*Hanya admin/owner bot yang bisa melihat daftar semua chat snipe.*_",
          },
          true,
          { quoted: message },
        );
        return;
      }
      await sendChatList(chat.id, message);
      return;
    }

    let targetJids: string[] = [chat.id];
    let targetLabel: string | undefined;
    let targetCmdToken: string | undefined;
    let effectiveArgs = args;
    let isCrossChat = false;

    if (rawFirstArg && isTargetCandidate(rawFirstArg, message)) {
      if (!chat.isAdmin) {
        await Messages.send(
          chat.id,
          {
            text: "> _*Hanya admin/owner bot yang bisa menggunakan snipe untuk chat lain.*_",
          },
          true,
          { quoted: message },
        );
        return;
      }

      const resolved = await resolveTargetChat(rawFirstArg, message);
      if (!resolved) {
        await Messages.send(
          chat.id,
          {
            text: rawFirstArg.startsWith("#")
              ? `> _Chat \`${rawFirstArg}\` tidak ditemukan. Ketik \`${p}snipe chats\` untuk melihat daftar chat yang tersedia._`
              : `> _Format nomor/JID tidak valid. Contoh: \`${p}snipe 08123456789\` atau \`${p}snipe chats\`._`,
          },
          true,
          { quoted: message },
        );
        return;
      }

      targetJids = resolved.targetJids;
      targetLabel = resolved.displayLabel;
      targetCmdToken = resolved.cmdToken;
      effectiveArgs = args.slice(1);
      isCrossChat = true;
    }

    const scopeLabel = targetLabel ? `di chat ${targetLabel}` : "di chat ini";
    const cmdPrefix = targetCmdToken
      ? `${p}snipe ${targetCmdToken}`
      : `${p}snipe`;

    const firstArg = (effectiveArgs[0] || "").toLowerCase();
    const secondArg = (effectiveArgs[1] || "").toLowerCase();

    // 1. Jika user me-reply langsung pesan sekali lihat (view-once)
    const ctx = message.message?.extendedTextMessage?.contextInfo;
    if (
      !isCrossChat &&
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

    // 2. Bersihkan riwayat snipe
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
      const removed = SnipeStore.clearChat(targetJids, targetKind);
      await Messages.send(
        chat.id,
        {
          text: `> _Riwayat snipe${targetKind ? ` (${targetKind})` : ""} ${scopeLabel} dibersihkan (${removed} item dihapus)._`,
        },
        true,
        { quoted: message },
      );
      return;
    }

    // 3. Mode View-Once (.snipe [no_hp] vo [nomor|list])
    if (["vo", "viewonce", "1x", "rvo"].includes(firstArg)) {
      if (secondArg === "list" || secondArg === "all") {
        await sendEntryList(
          chat.id,
          targetJids,
          "viewonce",
          message,
          targetLabel,
          targetCmdToken,
        );
        return;
      }

      const idx = /^\d+$/.test(secondArg)
        ? Math.max(1, parseInt(secondArg, 10))
        : 1;
      const total = SnipeStore.count(targetJids, "viewonce");
      const entry = SnipeStore.getEntry(targetJids, "viewonce", idx);

      if (!entry) {
        await Messages.send(
          chat.id,
          {
            text:
              total > 0
                ? `> _Hanya ada ${total} media sekali lihat terekam ${scopeLabel}. Coba \`${cmdPrefix} vo 1\` sampai \`${cmdPrefix} vo ${total}\`._`
                : isCrossChat
                  ? `> _Belum ada media sekali lihat yang terekam ${scopeLabel}._`
                  : `> _Belum ada media sekali lihat yang terekam ${scopeLabel}. Kamu juga bisa langsung reply media sekali lihat lalu ketik \`${p}snipe\`._`,
          },
          true,
          { quoted: message },
        );
        return;
      }

      await sendSnipedEntry(chat.id, entry, idx, total, message, targetLabel);
      return;
    }

    // 4. Mode Daftar Pesan Dihapus (.snipe [no_hp] list)
    if (firstArg === "list" || firstArg === "all") {
      await sendEntryList(
        chat.id,
        targetJids,
        "deleted",
        message,
        targetLabel,
        targetCmdToken,
      );
      return;
    }

    // 5. Default: Mode Pesan Dihapus (.snipe [no_hp] [nomor])
    const idx = /^\d+$/.test(firstArg)
      ? Math.max(1, parseInt(firstArg, 10))
      : 1;
    const totalDeleted = SnipeStore.count(targetJids, "deleted");
    const entry = SnipeStore.getEntry(targetJids, "deleted", idx);

    if (!entry) {
      const totalVo = SnipeStore.count(targetJids, "viewonce");
      const voHint =
        totalVo > 0
          ? `\n> _💡 Ada *${totalVo}* media sekali lihat tersimpan — ketik \`${cmdPrefix} vo\` untuk mengirim ulang._`
          : "";
      await Messages.send(
        chat.id,
        {
          text:
            totalDeleted > 0
              ? `> _Hanya ada ${totalDeleted} pesan terhapus terekam ${scopeLabel}. Coba \`${cmdPrefix} 1\` sampai \`${cmdPrefix} ${totalDeleted}\`._`
              : `> _Belum ada pesan yang dihapus ${scopeLabel} sejak bot aktif._${voHint}`,
        },
        true,
        { quoted: message },
      );
      return;
    }

    await sendSnipedEntry(
      chat.id,
      entry,
      idx,
      totalDeleted,
      message,
      targetLabel,
    );
  },
} as MessageCommands;

import {
  downloadMediaMessage,
  extractMessageContent,
  type WAMessage,
  type proto,
  S_WHATSAPP_NET,
} from "@whiskeysockets/baileys";
import { Messages } from "../services/message-store";

export function isValidNumber(number: string): boolean {
  // Indonesian E.164 format (628 + 8 to 11 digits)
  const regex = /^628[0-9]{8,11}$/;
  return regex.test(number);
}

export function getJidFromNumber(number: string): string | undefined {
  if (isValidNumber(number)) {
    return number + S_WHATSAPP_NET;
  }
  return undefined;
}

/**
 * Mengambil konten pesan yang di-quote (dibalas) dari sebuah pesan.
 */
export async function getQuotedMessage(
  message: WAMessage,
): Promise<(WAMessage & { currentMessage?: WAMessage }) | null> {
  if (!message.message) return null;
  const messageContent = Object.values(message.message).find(
    (content) =>
      !!content && typeof content === "object" && "contextInfo" in content,
  );

  const contextInfo = (messageContent as { contextInfo?: proto.IContextInfo })
    ?.contextInfo;

  const quotedMessageContent = contextInfo?.quotedMessage;

  if (!quotedMessageContent || !contextInfo) {
    return null;
  }

  return {
    key: {
      remoteJid: message.key.remoteJid,
      id: contextInfo.stanzaId!,
      fromMe:
        contextInfo.participant ===
        getJidFromNumber(process.env.PHONE_NUMBER ?? ""),
      participant: contextInfo.participant,
    },
    message: quotedMessageContent,
    currentMessage: message,
  } as WAMessage & { currentMessage?: WAMessage };
}

function getDocumentMediaType(
  doc: proto.Message.IDocumentMessage,
): "image" | "video" | null {
  const mime = (doc.mimetype || "").toLowerCase();
  const fileName = doc.fileName || "";

  if (
    mime.startsWith("video/") ||
    mime === "image/gif" ||
    /\.(mp4|webm|mov|mkv|avi|m4v|gif)$/i.test(fileName)
  ) {
    return "video";
  }

  if (
    mime.startsWith("image/") ||
    /\.(png|jpe?g|webp|bmp|tiff?|avif)$/i.test(fileName)
  ) {
    return "image";
  }

  return null;
}

function isAudioDocument(doc: proto.Message.IDocumentMessage): boolean {
  const mime = (doc.mimetype || "").toLowerCase();
  const fileName = doc.fileName || "";
  return (
    mime.startsWith("audio/") ||
    /\.(mp3|ogg|opus|wav|m4a|aac|flac)$/i.test(fileName)
  );
}

/**
 * Mengembalikan tipe media ("image" | "video" | null) dari pesan (termasuk documentMessage).
 */
export function getMediaType(
  message: WAMessage | null | undefined,
): "image" | "video" | null {
  const content = extractMessageContent(message?.message);
  if (!content) return null;
  if (content.videoMessage) return "video";
  if (content.imageMessage) return "image";
  if (content.documentMessage) {
    return getDocumentMediaType(content.documentMessage);
  }
  return null;
}

/**
 * Mengambil teks atau caption dari pesan setelah unwrap container (documentWithCaptionMessage, dll).
 */
export function extractMessageText(message: WAMessage): string {
  const content = extractMessageContent(message.message);
  return (
    content?.conversation ||
    content?.extendedTextMessage?.text ||
    content?.imageMessage?.caption ||
    content?.videoMessage?.caption ||
    content?.documentMessage?.caption ||
    ""
  );
}

function unwrapMedia(msg: WAMessage): WAMessage | null {
  const content = extractMessageContent(msg.message);
  if (!content) return null;

  if (content.imageMessage) {
    return {
      ...msg,
      message: { imageMessage: content.imageMessage },
    } as WAMessage;
  }

  if (content.videoMessage) {
    return {
      ...msg,
      message: { videoMessage: content.videoMessage },
    } as WAMessage;
  }

  if (
    content.documentMessage &&
    getDocumentMediaType(content.documentMessage)
  ) {
    return {
      ...msg,
      message: { documentMessage: content.documentMessage },
    } as WAMessage;
  }

  return null;
}

/**
 * Mencari media (gambar/video/dokumen gambar-video) di pesan saat ini atau di pesan yang di-quote.
 */
export async function findMedia(message: WAMessage): Promise<WAMessage | null> {
  const direct = unwrapMedia(message);
  if (direct) return direct;

  const content = extractMessageContent(message.message);
  const ctx = content?.extendedTextMessage?.contextInfo;
  if (ctx?.quotedMessage) {
    const quotedMsg: WAMessage = {
      key: {
        ...ctx,
        remoteJid: message.key.remoteJid!,
      },
      message: ctx.quotedMessage,
    };
    return unwrapMedia(quotedMsg);
  }

  return null;
}

/**
 * Mendownload media dari URL menggunakan native fetch dan mengembalikannya sebagai Buffer.
 */
export async function downloadFromUrl(url: string): Promise<Buffer> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(
      `Failed to download from URL (${response.status} ${response.statusText})`,
    );
  }
  return Buffer.from(await response.arrayBuffer());
}

function unwrapSticker(msg: WAMessage): WAMessage | null {
  const raw = msg.message as Record<string, unknown> | undefined;
  if (!raw) return null;

  const audioSticker = (
    raw.audioStickerMessage as
      | { message?: { stickerMessage?: proto.Message.IStickerMessage } }
      | undefined
  )?.message?.stickerMessage;
  if (audioSticker) {
    return {
      ...msg,
      message: { stickerMessage: audioSticker },
    } as WAMessage;
  }

  const extracted = extractMessageContent(msg.message);
  if (extracted?.stickerMessage) {
    return {
      ...msg,
      message: { stickerMessage: extracted.stickerMessage },
    } as WAMessage;
  }

  if (msg.message?.stickerMessage) return msg;
  return null;
}

export async function findSticker(
  message: WAMessage,
): Promise<WAMessage | null> {
  const direct = unwrapSticker(message);
  if (direct) return direct;

  const ctx = message.message?.extendedTextMessage?.contextInfo;
  if (ctx?.stanzaId) {
    const stored = await Messages.get(ctx.stanzaId);
    if (stored) {
      const fromStore = unwrapSticker(stored);
      if (fromStore) return fromStore;
    }
  }

  if (ctx?.quotedMessage) {
    const fullQuotedMessage: WAMessage = {
      key: {
        ...ctx,
        remoteJid: message.key.remoteJid!,
      },
      message: ctx.quotedMessage,
    };
    const fromQuoted = unwrapSticker(fullQuotedMessage);
    if (fromQuoted) return fromQuoted;
  }

  return null;
}

export async function downloadStickerAudio(
  stickerMsg: WAMessage,
): Promise<Buffer | null> {
  const sticker = stickerMsg.message?.stickerMessage as
    | (proto.Message.IStickerMessage & {
        audioMessage?: proto.Message.IAudioMessage;
      })
    | undefined;
  if (!sticker?.audioMessage) return null;

  const audioWrapper: WAMessage = {
    key: stickerMsg.key,
    message: { audioMessage: sticker.audioMessage },
  };
  return (await downloadMediaMessage(audioWrapper, "buffer", {})) as Buffer;
}

function unwrapAudio(msg: WAMessage): WAMessage | null {
  const content = extractMessageContent(msg.message);
  if (!content) return null;

  if (content.audioMessage) {
    return {
      ...msg,
      message: { audioMessage: content.audioMessage },
    } as WAMessage;
  }

  if (content.documentMessage && isAudioDocument(content.documentMessage)) {
    return {
      ...msg,
      message: { documentMessage: content.documentMessage },
    } as WAMessage;
  }

  return null;
}

/**
 * Mencari pesan audio / voice note di pesan saat ini atau di pesan yang di-quote.
 */
export async function findAudio(message: WAMessage): Promise<WAMessage | null> {
  const direct = unwrapAudio(message);
  if (direct) return direct;

  const content = extractMessageContent(message.message);
  const ctx = content?.extendedTextMessage?.contextInfo;
  if (ctx?.quotedMessage) {
    const quotedMsg: WAMessage = {
      key: {
        ...ctx,
        remoteJid: message.key.remoteJid!,
      },
      message: ctx.quotedMessage,
    };
    return unwrapAudio(quotedMsg);
  }

  return null;
}

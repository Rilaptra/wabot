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

/**
 * Mencari media (gambar/video) di pesan saat ini atau di pesan yang di-quote.
 */
export async function findMedia(message: WAMessage): Promise<WAMessage | null> {
  if (message.message?.imageMessage || message.message?.videoMessage) {
    return message;
  }

  if (message.message?.extendedTextMessage?.contextInfo?.quotedMessage) {
    const quoted =
      message.message.extendedTextMessage.contextInfo.quotedMessage;
    if (quoted.imageMessage || quoted.videoMessage) {
      return {
        key: {
          ...message.message.extendedTextMessage.contextInfo,
          remoteJid: message.key.remoteJid!,
        },
        message: quoted,
      } as WAMessage;
    }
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

/**
 * Mencari pesan audio / voice note di pesan saat ini atau di pesan yang di-quote.
 */
export async function findAudio(message: WAMessage): Promise<WAMessage | null> {
  if (message.message?.audioMessage) {
    return message;
  }

  const ctx = message.message?.extendedTextMessage?.contextInfo;
  if (ctx?.quotedMessage?.audioMessage) {
    return {
      key: {
        ...ctx,
        remoteJid: message.key.remoteJid!,
      },
      message: ctx.quotedMessage,
    } as WAMessage;
  }

  return null;
}

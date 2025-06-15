import { proto, S_WHATSAPP_NET } from "@whiskeysockets/baileys";
import axios from "axios";
import * as dotenv from "dotenv";

dotenv.config();

export function isValidNumber(number: string) {
  // E.164 format
  const regex = /^628[0-9]{9-11}$/;
  return regex.test(number);
}

export function getJidFromNumber(number: string) {
  if (isValidNumber(number)) {
    return number + S_WHATSAPP_NET;
  }
}

/**
 * Mengambil konten pesan yang di-quote (dibalas) dari sebuah pesan.
 *
 * @param message Pesan utama yang mungkin membalas pesan lain.
 * @returns `proto.IWebMessageInfo` dari pesan yang di-quote, atau `null` jika tidak ada.
 */
export async function getQuotedMessage(
  message: proto.IWebMessageInfo
): Promise<
  (proto.IWebMessageInfo & { currentMessage?: proto.IWebMessageInfo }) | null
> {
  if (!message.message) return null;
  const messageContent = Object.values(message.message).find(
    (content) =>
      !!content && typeof content === "object" && "contextInfo" in content
  );

  const contextInfo = (messageContent as any)?.contextInfo as
    | proto.IContextInfo
    | undefined;

  const quotedMessageContent = contextInfo?.quotedMessage;

  if (!quotedMessageContent) {
    return null;
  }

  return {
    key: {
      remoteJid: message.key.remoteJid,
      id: contextInfo!.stanzaId!,
      fromMe:
        contextInfo!.participant ===
        getJidFromNumber(process.env.PHONE_NUMBER!),
      participant: contextInfo!.participant,
    },
    message: quotedMessageContent,
    currentMessage: message,
  } as proto.IWebMessageInfo & { currentMessage?: proto.IWebMessageInfo };
}

/**
 * Mencari media (gambar/video) di pesan saat ini atau di pesan yang di-quote.
 */
export async function findMedia(
  message: proto.IWebMessageInfo
): Promise<proto.IWebMessageInfo | null> {
  // Cek pesan saat ini
  if (message.message?.imageMessage || message.message?.videoMessage) {
    return message;
  }
  // Cek pesan yang di-quote
  if (message.message?.extendedTextMessage?.contextInfo?.quotedMessage) {
    const quoted =
      message.message.extendedTextMessage.contextInfo.quotedMessage;
    if (quoted.imageMessage || quoted.videoMessage) {
      // Kita perlu "membangun" ulang message object agar bisa di-download oleh Baileys
      return {
        key: {
          ...message.message.extendedTextMessage.contextInfo,
          remoteJid: message.key.remoteJid!,
        },
        message: quoted,
      } as proto.IWebMessageInfo;
    }
  }
  return null;
}

/**
 * Mendownload media dari URL dan mengembalikannya sebagai Buffer.
 */
export async function downloadFromUrl(url: string): Promise<Buffer> {
  const response = await axios.get(url, { responseType: "arraybuffer" });
  return Buffer.from(response.data, "utf-8");
}

/**
 * Mencari stiker di pesan saat ini atau di pesan yang di-quote.
 */
export async function findSticker(
  message: proto.IWebMessageInfo
): Promise<proto.IWebMessageInfo | null> {
  const check = (msg: proto.IWebMessageInfo) => {
    if (msg.message?.stickerMessage) return msg;
    return null;
  };

  // Cek pesan saat ini (jika ada caption di stiker)
  let found = check(message);
  if (found) return found;

  // Cek pesan yang di-quote
  if (message.message?.extendedTextMessage?.contextInfo?.quotedMessage) {
    const quoted =
      message.message.extendedTextMessage.contextInfo.quotedMessage;
    // "Bangun" ulang message object
    const fullQuotedMessage: proto.IWebMessageInfo = {
      key: {
        ...message.message.extendedTextMessage.contextInfo,
        remoteJid: message.key.remoteJid!,
      },
      message: quoted,
    };
    found = check(fullQuotedMessage);
    if (found) return found;
  }

  return null;
}

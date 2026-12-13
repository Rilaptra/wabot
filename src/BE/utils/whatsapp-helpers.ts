import { type proto, S_WHATSAPP_NET } from "@whiskeysockets/baileys";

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
  message: proto.IWebMessageInfo
): Promise<
  (proto.IWebMessageInfo & { currentMessage?: proto.IWebMessageInfo }) | null
> {
  if (!message.message) return null;
  const messageContent = Object.values(message.message).find(
    (content) =>
      !!content && typeof content === "object" && "contextInfo" in content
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
  } as proto.IWebMessageInfo & { currentMessage?: proto.IWebMessageInfo };
}

/**
 * Mencari media (gambar/video) di pesan saat ini atau di pesan yang di-quote.
 */
export async function findMedia(
  message: proto.IWebMessageInfo
): Promise<proto.IWebMessageInfo | null> {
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
      } as proto.IWebMessageInfo;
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
      `Failed to download from URL (${response.status} ${response.statusText})`
    );
  }
  return Buffer.from(await response.arrayBuffer());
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

  let found = check(message);
  if (found) return found;

  if (message.message?.extendedTextMessage?.contextInfo?.quotedMessage) {
    const quoted =
      message.message.extendedTextMessage.contextInfo.quotedMessage;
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

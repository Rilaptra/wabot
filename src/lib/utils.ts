import { proto, S_WHATSAPP_NET } from "@whiskeysockets/baileys";
import axios from "axios";
import * as dotenv from "dotenv";
import chalk from "chalk";
import { CallableWithSingleStringArg } from "./types";
import { DiscordEmbed } from "./interfaces";
import sharp from "sharp";
import { spawn } from "child_process";
import { Writable } from "stream";

dotenv.config();

export async function sendDiscordWebhook({
  message = "",
  webhookUrl,
  embeds,
}: {
  message?: string;
  webhookUrl?: string;
  embeds?: DiscordEmbed[];
}) {
  try {
    if (!embeds && !message) {
      throw new Error("No message or embeds provided.");
    }
    const payload: { content: string; embeds?: DiscordEmbed[] } = {
      content: message,
    };

    if (embeds && embeds.length > 0) {
      payload.embeds = embeds;
    }

    if (!process.env.DISCORD_WEBHOOK_URL) {
      throw new Error("No Discord webhook URL provided.");
    }

    const response = await axios.post(
      webhookUrl || process.env.DISCORD_WEBHOOK_URL,
      payload,
      {
        headers: {
          "Content-Type": "application/json",
        },
      }
    );

    // Discord Webhooks typically return 204 No Content on success
    if (response.status === 204) {
      generateLog({ type: "success" }, "Discord webhook sent successfully.");
    } else {
      throw new Error(
        `Failed to send Discord webhook. Status: ${
          response.status
        }. Response: ${JSON.stringify(response.data)}`
      );
    }
  } catch (error) {
    if (axios.isAxiosError(error)) {
      generateLog(
        { type: "error" },
        `Error sending Discord webhook: ${error.message}`
      );
      if (error.response) {
        generateLog({ type: "error" }, `Status: ${error.response.status}`);
        generateLog(
          { type: "error" },
          `Data: ${JSON.stringify(error.response.data)}`
        );
      }
    } else {
      generateLog(
        { type: "error" },
        `An unexpected error occurred while sending Discord webhook: ${error}`
      );
    }
    throw error; // Re-throw to allow caller to handle it
  }
}

/**
 * Logs a message to the console with a specific type and optional event name.
 *
 * @param {Object} options - The options for logging the message.
 * @param {string} options.type - The type of log message, which can be "info", "error", "warn", "success", or "debug".
 * @param {string} [options.eventName] - An optional event name to include in the log.
 * @param {...any} message - The message(s) to log.
 */
export function generateLog(
  {
    type,
    eventName,
    system,
  }: {
    type: "info" | "error" | "warn" | "success" | "debug";
    eventName?: string;
    system?: string;
  },
  ...message: any[]
) {
  const logContent = {
    type: "",
    eventName: "",
    system: "",
    message: "",
  };

  const colorForType: CallableWithSingleStringArg =
    type == "info"
      ? "cyan"
      : type == "error"
      ? "red"
      : type == "warn"
      ? "yellow"
      : "green";

  logContent.type = `[${chalk[colorForType](type.toUpperCase())}] ${chalk.gray(
    chalk.gray(
      new Intl.DateTimeFormat("en-US", {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hourCycle: "h23",
        timeZone: "Asia/Jakarta",
      }).format(new Date())
    )
  )}`;
  logContent.eventName = eventName ? `${chalk.green.bold(eventName)}` : "";
  logContent.system = system ? `${chalk.magenta.bold(system)}` : "";
  console.log(
    logContent.type,
    logContent.eventName || logContent.system || message.shift(),
    ...message
  );
}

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

export /**
 * Mencari media (gambar/video) di pesan saat ini atau di pesan yang di-quote.
 */
async function findMedia(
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

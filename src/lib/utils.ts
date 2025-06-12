import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import { proto, S_WHATSAPP_NET } from "@whiskeysockets/baileys";
import axios from "axios";
import * as dotenv from "dotenv";
import chalk from "chalk";
import { CallableWithSingleStringArg } from "./types";
import { DiscordEmbed, Quote, QuoteResponse } from "./interfaces";
import { spawn } from "child_process";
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

/**
 * Converts a video buffer (MP4, WEBP, etc.) to a GIF buffer using ffmpeg.
 * @param inputBuffer The video data as a Buffer.
 * @returns A Promise that resolves with the GIF data as a Buffer.
 */
export function convertToGif(inputBuffer: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    // ffmpeg arguments for converting to a high-quality, reasonably-sized GIF.
    // -i pipe:0: Read input from stdin.
    // -vf "fps=18,scale=320:-1:flags=lanczos": Video filter. Set FPS to 15, scale width to 320px (maintaining aspect ratio), use high-quality lanczos scaler.
    // -f gif: Force output format to GIF.
    // pipe:1: Write output to stdout.
    const ffmpegArgs = [
      "-i",
      "pipe:0",
      "-vf",
      "fps=15,scale=320:-1:flags=lanczos",
      "-f",
      "gif",
      "pipe:1",
    ];

    const ffmpeg = spawn("ffmpeg", ffmpegArgs);

    const chunks: Buffer[] = [];
    let errorOutput = "";

    // Pipe the input buffer to ffmpeg's stdin
    ffmpeg.stdin.write(inputBuffer);
    ffmpeg.stdin.end();

    // Collect the output GIF data from stdout
    ffmpeg.stdout.on("data", (chunk) => {
      chunks.push(chunk);
    });

    // Collect any error messages
    ffmpeg.stderr.on("data", (data) => {
      errorOutput += data.toString();
    });

    // Handle process exit
    ffmpeg.on("close", (code) => {
      if (code === 0) {
        resolve(Buffer.concat(chunks));
      } else {
        console.error("ffmpeg stderr:", errorOutput);
        reject(
          new Error(`ffmpeg process exited with code ${code}: ${errorOutput}`)
        );
      }
    });

    // Handle spawn errors (e.g., ffmpeg not found)
    ffmpeg.on("error", (err) => {
      reject(
        new Error(
          `Failed to spawn ffmpeg: ${err.message}. Is ffmpeg installed and in your PATH?`
        )
      );
    });
  });
}

/**
 * Menampilkan progress bar yang dioptimalkan di terminal.
 * @param current - Nilai saat ini.
 * @param total - Nilai total untuk mencapai 100%.
 * @param timestamp - Waktu mulai proses (misal, Date.now() saat mulai).
 * @param options - Opsi tambahan seperti panjang bar dan judul.
 */
export function progressBar(
  current: number,
  total: number,
  timestamp: number,
  options: { length?: number; title?: string } = {}
) {
  const { length = 25, title = "Task" } = options;
  const elapsedMs = Date.now() - timestamp;
  const progress = Math.min(1, current / total);

  const filledLength = Math.round(length * progress);
  const emptyLength = length - filledLength;

  const totalSeconds = Math.floor(elapsedMs / 1000);
  const hours = Math.floor(totalSeconds / 3600)
    .toString()
    .padStart(2, "0");
  const minutes = Math.floor((totalSeconds % 3600) / 60)
    .toString()
    .padStart(2, "0");
  const seconds = (totalSeconds % 60).toString().padStart(2, "0");
  const timeString = `${hours}:${minutes}:${seconds}`;

  const isComplete = progress >= 1;
  const filledBar = (isComplete ? chalk.green : chalk.magenta)(
    "━".repeat(filledLength)
  );
  const emptyBar = chalk.gray("━".repeat(emptyLength));
  const bar = `${filledBar}${emptyBar}`;

  const percentage = (isComplete ? chalk.green : chalk.magenta)(
    `${(progress * 100).toFixed(0)}%`
  );

  generateLog(
    { type: "info", system: "progressBar" },
    `Processing ${chalk.yellow.bold(
      title
    )}... ${bar} ${percentage} ${chalk.cyan(timeString)}`
  );
}

export async function getRandomQuote(): Promise<Quote> {
  try {
    const response = await axios.get<QuoteResponse>(
      "https://api.quotable.io/random"
    );
    if (response.data && response.data.content && response.data.author) {
      return {
        quote: response.data.content,
        author: response.data.author,
      };
    } else {
      throw new Error("Invalid quote data received from API.");
    }
  } catch (error: any) {
    if (axios.isAxiosError(error)) {
      console.error("Axios error fetching quote:", error.message);
      if (error.response) {
        throw new Error(
          `Failed to fetch quote. API responded with status ${error.response.status} - ${error.response.statusText}`
        );
      } else if (error.request) {
        throw new Error(
          "Failed to fetch quote. No response received from API."
        );
      } else {
        throw new Error(`Failed to fetch quote: ${error.message}`);
      }
    } else {
      console.error("Unexpected error fetching quote:", error.message);
      throw new Error(
        `Failed to fetch quote: ${
          error.message || "An unknown error occurred."
        }`
      );
    }
  }
}

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

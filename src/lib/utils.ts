import {
  makeWASocket,
  useMultiFileAuthState,
  makeCacheableSignalKeyStore,
  BaileysEventMap,
  AnyMessageContent,
  MiscMessageGenerationOptions,
  proto,
} from "@whiskeysockets/baileys";
import axios from "axios";
import * as dotenv from "dotenv";
import { readdirSync } from "fs";
import P from "pino";
import { makeWASocket as baileys } from "../socket";
import { baileysEvents, MESSAGE_QUEUE } from "./constants";
import chalk from "chalk";
import { CallableWithSingleStringArg } from "./types";
import { DiscordEmbed } from "./interfaces";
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
 * @param {...string} message - The message(s) to log.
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
    logContent.eventName || logContent.system,
    ...message
  );
}

// (jid: string, content: AnyMessageContent, options?: MiscMessageGenerationOptions) => Promise<proto.WebMessageInfo | undefined>

export async function sendMessage(
  jid: string,
  content: AnyMessageContent,
  options?: MiscMessageGenerationOptions
): Promise<proto.WebMessageInfo | undefined> {
  // add to MESSAGE_QUEUE, and send it as soon as possible with random delay between 100-300ms

  return;
}

import axios from "axios";
import * as dotenv from "dotenv";
import { DiscordEmbed } from "../../lib/types"; // Assuming interfaces.ts will be merged into src/lib/types/index.ts
import { generateLog } from "../utils/logger.js"; // New path for generateLog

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

import type { DiscordEmbed } from "../../lib/types";
import { generateLog } from "../utils/logger";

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

    const targetUrl = webhookUrl || process.env.DISCORD_WEBHOOK_URL;
    if (!targetUrl) {
      throw new Error("No Discord webhook URL provided.");
    }

    const payload: { content: string; embeds?: DiscordEmbed[] } = {
      content: message,
    };

    if (embeds && embeds.length > 0) {
      payload.embeds = embeds;
    }

    const response = await fetch(targetUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    });

    if (response.status === 204 || response.ok) {
      generateLog({ type: "success" }, "Discord webhook sent successfully.");
    } else {
      const responseText = await response.text();
      throw new Error(
        `Failed to send Discord webhook. Status: ${response.status}. Response: ${responseText}`,
      );
    }
  } catch (error) {
    generateLog(
      { type: "error" },
      `Error sending Discord webhook: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    throw error;
  }
}

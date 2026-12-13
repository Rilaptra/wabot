import type { MessageCommands } from "../../../../lib/types";
import { downloadMediaMessage } from "@whiskeysockets/baileys";
import { Messages } from "../../../services/message-store";
import {
  findSticker,
  findMedia,
  downloadFromUrl,
} from "../../../utils/whatsapp-helpers";
import { config } from "../../../core/config";

type OutputFormat = "png" | "jpg" | "jpeg" | "webp";
const SUPPORTED_FORMATS: readonly OutputFormat[] = [
  "png",
  "jpg",
  "jpeg",
  "webp",
];
const MAX_IMAGE_PIXELS = 4096 * 4096;

export default {
  name: "image",
  description:
    "Converts a sticker/image to a different image format using Bun.Image, or fetches an image from a URL. Supports png, jpg, and webp.",
  aliases: ["toimg", "toimage", "img"],
  isAdminCommand: false,
  usage: `${config.prefix[0]}image [format] (reply to sticker/image)\n${config.prefix[0]}image <URL> [format]`,
  async execute(message, args, chat) {
    let inputBuffer: Buffer | null = null;
    let outputFormat: string;
    let sourceName: string | null = null;

    const urlRegex = /^(https?:\/\/[^\s$.?#].[^\s]*)$/i;
    const urlProvided = args[0] && urlRegex.test(args[0]);

    try {
      if (urlProvided) {
        const imageUrl = args[0];
        outputFormat = args[1]?.toLowerCase() || "png";
        sourceName = "Image from URL";

        await Messages.send(chat.id, {
          text: "Downloading image from URL... 🌐",
        });

        try {
          inputBuffer = await downloadFromUrl(imageUrl);
        } catch (urlError) {
          console.error("URL download error:", urlError);
          await Messages.send(
            chat.id,
            {
              text: "Failed to download from the provided URL. Please check the link.",
            },
            true,
            { quoted: message },
          );
          return;
        }
      } else {
        const imageMessage = await findMedia(message);
        const stickerMessage = await findSticker(message);

        if (imageMessage) {
          sourceName = "Image";
          inputBuffer = (await downloadMediaMessage(
            imageMessage,
            "buffer",
            {},
          )) as Buffer;
        } else if (stickerMessage) {
          sourceName = "Sticker";
          inputBuffer = (await downloadMediaMessage(
            stickerMessage,
            "buffer",
            {},
          )) as Buffer;
        }

        if (!sourceName) {
          await Messages.send(
            chat.id,
            {
              text: `Please reply to an image/sticker or provide a valid image URL to convert.\n\n*Usage:*\n${this.usage}`,
            },
            true,
            { quoted: message },
          );
          return;
        }

        outputFormat = args[0]?.toLowerCase() || "png";
        await Messages.send(chat.id, {
          text: `Found ${sourceName}. Converting to image... 🎨`,
        });
      }

      if (!inputBuffer) {
        throw new Error("Could not retrieve input media.");
      }

      if (!SUPPORTED_FORMATS.includes(outputFormat as OutputFormat)) {
        await Messages.send(
          chat.id,
          {
            text: `Unsupported format: *${outputFormat}*._\n> _Defaulting to PNG.`,
          },
          true,
          { quoted: message },
        );
        outputFormat = "png";
      }

      const pipeline = new Bun.Image(inputBuffer, {
        maxPixels: MAX_IMAGE_PIXELS,
      });

      const imageBuffer =
        outputFormat === "jpg" || outputFormat === "jpeg"
          ? await pipeline.jpeg({ quality: 90 }).buffer()
          : outputFormat === "webp"
            ? await pipeline.webp({ quality: 90 }).buffer()
            : await pipeline.png().buffer();

      await Messages.send(
        chat.id,
        {
          image: imageBuffer,
          caption: `Here's the image in *${outputFormat.toUpperCase()}* format! ✅`,
        },
        true,
        { quoted: message },
      );
    } catch (error) {
      console.error("Image command error:", error);
      await Messages.send(
        chat.id,
        {
          text: "An error occurred while processing the image. It might be a corrupted file or an unsupported format (e.g., animated webp).",
        },
        true,
        { quoted: message },
      );
    }
  },
} as MessageCommands;

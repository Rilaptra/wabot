import { MessageCommands } from "../../../lib/interfaces";
import { sock } from "../../../lib/socket";
import { downloadMediaMessage } from "@whiskeysockets/baileys";
import sharp from "sharp";
import { findSticker, downloadFromUrl } from "../../../lib/utils";
import { getConfig } from "../../../lib/config";

export default {
  name: "image",
  description:
    "Converts a sticker to an image or fetches an image from a URL. Supports png, jpg, and webp formats.",
  aliases: ["toimg", "toimage", "img"],
  isAdminCommand: false,
  usage: `image [format] (reply to sticker)\`\n\`${
    getConfig().prefix
  }image <URL> [format]`,
  async execute(message, args, chat) {
    let inputBuffer: Buffer | null = null;
    let outputFormat: string;
    // Regex to validate if the argument is a URL
    const urlRegex = /^(https?:\/\/[^\s$.?#].[^\s]*)$/i;
    const urlProvided = args[0] && urlRegex.test(args[0]);
    const supportedFormats = ["png", "jpg", "jpeg", "webp"];

    try {
      if (urlProvided) {
        // SCENARIO 1: A URL is provided
        const imageUrl = args[0];
        outputFormat = args[1]?.toLowerCase() || "png";

        await sock.sendMessage(chat.id, {
          text: `> _Downloading image from URL..._ 🌐`,
        });

        try {
          inputBuffer = await downloadFromUrl(imageUrl);
        } catch (urlError) {
          console.error("URL download error:", urlError);
          return await sock.sendMessage(
            chat.id,
            {
              text: "> _Failed to download image from the provided URL. Please check the link and try again._",
            },
            { quoted: message }
          );
        }
      } else {
        // SCENARIO 2: No URL, look for a replied-to sticker
        const stickerMessage = await findSticker(message);

        if (!stickerMessage) {
          return await sock.sendMessage(
            chat.id,
            {
              text: `> _Please reply to a sticker or provide a valid image URL._`,
            },
            { quoted: message }
          );
        }

        outputFormat = args[0]?.toLowerCase() || "png";
        await sock.sendMessage(chat.id, {
          text: "> _Converting sticker to image..._ 🎨",
        });

        inputBuffer = (await downloadMediaMessage(
          stickerMessage,
          "buffer",
          {}
        )) as Buffer;
      }

      // If, after all checks, we have no buffer, something went wrong.
      if (!inputBuffer) {
        throw new Error("Could not retrieve input media.");
      }

      // Validate the requested output format
      if (!supportedFormats.includes(outputFormat)) {
        return await sock.sendMessage(
          chat.id,
          {
            text: `> _Unsupported format: *${outputFormat}*._\n> _Defaulting to PNG._`,
          },
          { quoted: message }
        );
      }

      // Process the image using Sharp
      let sharpInstance = sharp(inputBuffer);

      if (outputFormat === "png") {
        sharpInstance.png();
      } else if (outputFormat === "jpg" || outputFormat === "jpeg") {
        sharpInstance.jpeg();
      } else if (outputFormat === "webp") {
        sharpInstance.webp();
      }

      const imageBuffer = await sharpInstance.toBuffer();

      // Send the final image
      await sock.sendMessage(
        chat.id,
        {
          image: imageBuffer,
          caption: `> _Here's the image in *${outputFormat.toUpperCase()}* format!_ ✅`,
        },
        { quoted: message }
      );
    } catch (error) {
      console.error("Image command error:", error);
      await sock.sendMessage(
        chat.id,
        {
          text: "> _An unexpected error occurred while processing the image._",
        },
        { quoted: message }
      );
    }
  },
} as MessageCommands;

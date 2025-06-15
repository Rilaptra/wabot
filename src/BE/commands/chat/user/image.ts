import { MessageCommands } from "../../../../lib/types";
import { downloadMediaMessage } from "@whiskeysockets/baileys";
import { Messages } from "../../../services/message-store";
import sharp from "sharp";
import { findSticker, findMedia, downloadFromUrl } from "../../../utils/whatsapp-helpers";
import { config } from "../../../core/config";

export default {
  name: "image",
  description:
    "Converts a sticker/image to a different image format, or fetches an image from a URL. Supports png, jpg, and webp.",
  aliases: ["toimg", "toimage", "img"],
  category: ["chat", "group"],
  isAdminCommand: false,
  usage: `${config.prefix}image [format] (reply to sticker/image)\n${config.prefix}image <URL> [format]`,
  async execute(message, args, chat) {
    let inputBuffer: Buffer | null = null;
    let outputFormat: string;
    let sourceName: string | null = null;

    const urlRegex = /^(https?:\/\/[^\s$.?#].[^\s]*)$/i;
    const urlProvided = args[0] && urlRegex.test(args[0]);
    const supportedFormats = ["png", "jpg", "jpeg", "webp"];

    try {
      if (urlProvided) {
        // SCENARIO 1: URL is provided
        const imageUrl = args[0];
        // The format is the argument after the URL, or default to 'png'
        outputFormat = args[1]?.toLowerCase() || "png";
        sourceName = "Image from URL";

        await Messages.send(chat.id, {
          text: `Downloading image from URL... 🌐`,
        });

        try {
          inputBuffer = await downloadFromUrl(imageUrl);
        } catch (urlError) {
          console.error("URL download error:", urlError);
          return await Messages.send(
            chat.id,
            {
              text: "Failed to download from the provided URL. Please check the link.",
            },
            true,
            { quoted: message }
          );
        }
      } else {
        // SCENARIO 2: No URL, look for replied-to media (image or sticker)
        // findMedia is perfect for checking for a replied-to image
        const imageMessage = await findMedia(message);
        const stickerMessage = await findSticker(message);

        // Prioritize the replied-to image first
        if (imageMessage) {
          sourceName = "Image";
          inputBuffer = (await downloadMediaMessage(
            imageMessage,
            "buffer",
            {}
          )) as Buffer;
        } else if (stickerMessage) {
          sourceName = "Sticker";
          inputBuffer = (await downloadMediaMessage(
            stickerMessage,
            "buffer",
            {}
          )) as Buffer;
        }

        if (!sourceName) {
          // If neither an image nor a sticker was found
          return await Messages.send(
            chat.id,
            {
              text: `Please reply to an image/sticker or provide a valid image URL to convert.\n\n*Usage:*\n${this.usage}`,
            },
            true,
            { quoted: message }
          );
        }

        // The format is the first argument, or default to 'png'
        outputFormat = args[0]?.toLowerCase() || "png";
        await Messages.send(chat.id, {
          text: `Found ${sourceName}. Converting to image... 🎨`,
        });
      }

      // If, after all checks, we have no buffer, something went wrong.
      if (!inputBuffer) {
        throw new Error("Could not retrieve input media.");
      }

      // Validate the requested output format
      if (!supportedFormats.includes(outputFormat)) {
        await Messages.send(
          chat.id,
          {
            text: `Unsupported format: *${outputFormat}*._\n> _Defaulting to PNG.`,
          },
          true,
          { quoted: message }
        );
        outputFormat = "png"; // Correct the format to png
      }

      // Process the image using Sharp
      const imageBuffer = await sharp(inputBuffer)
        .toFormat(outputFormat as keyof sharp.FormatEnum, { quality: 100 }) // Use a more dynamic approach
        .toBuffer();

      // --- PENGIRIMAN GAMBAR (Menerapkan Solusi Terbaik) ---
      // Selalu kirim sebagai 'image'. Ini memberikan preview untuk semua format (termasuk WEBP statis).
      // Ini memberikan pengalaman pengguna yang jauh lebih baik daripada mengirim WEBP sebagai dokumen.
      await Messages.send(
        chat.id,
        {
          document: imageBuffer,
          mimetype: `image/${outputFormat}`,
          fileName: `image.${outputFormat}`,
          caption: `Here's the image in *${outputFormat.toUpperCase()}* format! ✅`,
        },
        true,
        { quoted: message }
      );
    } catch (error) {
      console.error("Image command error:", error);
      await Messages.send(
        chat.id,
        {
          text: "An error occurred while processing the image. It might be a corrupted file or an unsupported format (e.g., animated webp).",
        },
        true,
        { quoted: message }
      );
    }
  },
} as MessageCommands;

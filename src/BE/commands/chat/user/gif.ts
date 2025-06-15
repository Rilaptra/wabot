import { MessageCommands } from "../../../../lib/types";
import { downloadMediaMessage } from "@whiskeysockets/baileys";
import { Messages } from "../../../services/message-store";
import {
  downloadFromUrl,
  findMedia,
  findSticker,
} from "../../../utils/whatsapp-helpers";
import { convertToGif } from "../../../services/ffmpeg";
// Import spawn jika belum ada (diperlukan oleh convertToGif)
// import { spawn } from "child_process";
// wa-sticker-formatter tidak lagi diperlukan di sini
// import Sticker, { StickerTypes } from "wa-sticker-formatter";

// Tidak perlu mendefinisikan InputType lagi
// type InputType = "video" | "sticker";

// Fungsi convertToGif yang lebih canggih sudah ada di utils.ts, jadi bagian yang di-comment ini bisa dihapus total.

export default {
  name: "gif",
  description:
    "Converts a video, animated sticker, or a video URL into an animated GIF.",
  aliases: ["togif"],
  category: ["chat", "group"],
  isAdminCommand: false,
  usage: ".gif (reply to video/animated sticker)\n.gif <video URL>",
  async execute(message, args, chat) {
    let inputBuffer: Buffer | null = null;
    let sourceName: string | null = null;

    const urlRegex = /^(https?:\/\/[^\s$.?#].[^\s]*)$/i;
    const urlProvided = args[0] && urlRegex.test(args[0]);

    try {
      if (urlProvided) {
        await Messages.send(chat.id, {
          text: "Downloading from URL... 🌐",
        });
        try {
          inputBuffer = await downloadFromUrl(args[0]);
          sourceName = "Video from URL";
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
        const videoMessage = await findMedia(message);
        if (videoMessage?.message?.videoMessage) {
          sourceName = "Video";
          inputBuffer = (await downloadMediaMessage(
            videoMessage,
            "buffer",
            {}
          )) as Buffer;
        } else {
          const stickerMessage = await findSticker(message);
          if (stickerMessage?.message?.stickerMessage?.isAnimated) {
            sourceName = "Animated Sticker";
            inputBuffer = (await downloadMediaMessage(
              stickerMessage,
              "buffer",
              {}
            )) as Buffer;
          } else if (stickerMessage) {
            return await Messages.send(
              chat.id,
              { text: "The replied sticker is not animated." },
              true,
              { quoted: message }
            );
          }
        }
      }

      if (!inputBuffer || !sourceName) {
        return await Messages.send(
          chat.id,
          {
            text: `Please reply to a video/animated sticker or provide a valid video URL.\n\n*Usage:*\n${this.usage}`,
          },
          true,
          { quoted: message }
        );
      }

      await Messages.send(chat.id, {
        text: `Found ${sourceName}. Converting to GIF, please wait... 🎬`,
      });

      // Gunakan fungsi convertToGif yang sudah ada di utils.ts
      const gifBuffer = await convertToGif(inputBuffer);

      await Messages.send(
        chat.id,
        {
          video: gifBuffer,
          gifPlayback: true,
          mimetype: "video/mp4",
          caption: "Here's your GIF! ✅",
        },
        true,
        { quoted: message }
      );
    } catch (error) {
      console.error("GIF command error:", error);
      let errorMessage =
        "An error occurred during the conversion process. The media might be corrupted.";
      if (error instanceof Error && error.message.includes("ffmpeg")) {
        errorMessage =
          "An error occurred. Please make sure **ffmpeg** is installed correctly on your system.";
      }
      await Messages.send(
        chat.id,
        {
          text: errorMessage,
        },
        true,
        { quoted: message }
      );
    }
  },
} as MessageCommands;

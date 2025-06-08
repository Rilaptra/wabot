import { MessageCommands } from "../../../lib/interfaces";
import { downloadMediaMessage } from "@whiskeysockets/baileys";
import { Messages } from "../../../lib/message-store";
// Import fungsi yang sudah Anda buat
import {
  downloadFromUrl,
  findMedia,
  findSticker,
  convertToGif,
} from "../../../lib/utils";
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
          text: "> _Downloading from URL..._ 🌐",
        });
        try {
          inputBuffer = await downloadFromUrl(args[0]);
          sourceName = "Video from URL";
        } catch (urlError) {
          console.error("URL download error:", urlError);
          return await Messages.send(
            chat.id,
            {
              text: "> _Failed to download from the provided URL. Please check the link._",
            },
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
              { text: "> _The replied sticker is not animated._" },
              { quoted: message }
            );
          }
        }
      }

      if (!inputBuffer || !sourceName) {
        return await Messages.send(
          chat.id,
          {
            text: `> _Please reply to a video/animated sticker or provide a valid video URL._\n\n*Usage:*\n${this.usage}`,
          },
          { quoted: message }
        );
      }

      await Messages.send(chat.id, {
        text: `> _Found ${sourceName}. Converting to GIF, please wait..._ 🎬`,
      });

      // Gunakan fungsi convertToGif yang sudah ada di utils.ts
      const gifBuffer = await convertToGif(inputBuffer);

      await Messages.send(
        chat.id,
        {
          video: gifBuffer,
          gifPlayback: true,
          mimetype: "video/mp4",
          caption: "> _Here's your GIF!_ ✅",
        },
        { quoted: message }
      );
    } catch (error) {
      console.error("GIF command error:", error);
      let errorMessage =
        "> _An error occurred during the conversion process. The media might be corrupted._";
      if (error instanceof Error && error.message.includes("ffmpeg")) {
        errorMessage =
          "> _An error occurred. Please make sure **ffmpeg** is installed correctly on your system._";
      }
      await Messages.send(
        chat.id,
        {
          text: errorMessage,
        },
        { quoted: message }
      );
    }
  },
} as MessageCommands;

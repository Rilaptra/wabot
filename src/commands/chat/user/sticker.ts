import { downloadMediaMessage } from "@whiskeysockets/baileys";
import Sticker, { StickerTypes } from "wa-sticker-formatter";
import { MessageCommands } from "../../../lib/interfaces";
import { sock } from "../../../lib/socket";
import { findMedia, downloadFromUrl, generateLog } from "../../../lib/utils";

export default {
  name: "sticker",
  description: "Membuat stiker dari gambar, video, gif, atau URL.",
  aliases: ["s", "stiker"],
  role: ["admin", "user"],
  category: ["chat", "group"],
  usage:
    ".sticker (sambil kirim/balas media) | .sticker <url> | .s | Pack | Author",
  async execute(message, args, chat) {
    const text =
      message.message?.conversation ||
      message.message?.extendedTextMessage?.text ||
      message.message?.imageMessage?.caption ||
      message.message?.videoMessage?.caption ||
      "";
    const parts = text.split("|").map((part) => part.trim());
    const packName = parts[1] || "Sticker Maker CMD";
    const authorName = parts[2] || "Erzy.sh Bot";

    let mediaBuffer: Buffer | null = null;
    let isVideo = false;

    try {
      const mediaResult = await findMedia(message);

      if (mediaResult) {
        isVideo = mediaResult.message?.videoMessage ? true : false;
        mediaBuffer = await downloadMediaMessage(mediaResult, "buffer", {});
      } else {
        const url = args.find((arg) => arg.startsWith("http"));
        if (url) {
          await sock.sendMessage(chat.id, {
            text: "> _Downloading media from URL..._",
          });
          mediaBuffer = await downloadFromUrl(url);
          if (url.endsWith(".mp4") || url.endsWith(".gif")) {
            isVideo = true;
          }
        }
      }

      if (!mediaBuffer) {
        return await sock.sendMessage(chat.id, {
          text: "> _Send/reply to an image/video/gif, or provide a URL to create a sticker._",
        });
      }

      await sock.sendMessage(chat.id, {
        text: "> _Processing sticker, please wait..._ ✨",
      });

      const sticker = new Sticker(mediaBuffer, {
        pack: packName,
        author: authorName,
        type: StickerTypes.FULL,
        quality: 50,
      });

      const stickerBuffer = await sticker.toBuffer();

      await sock.sendMessage(
        chat.id,
        {
          sticker: stickerBuffer,
        },
        { quoted: message }
      );
    } catch (error) {
      generateLog({ type: "error", system: "sticker" }, error);
      await sock.sendMessage(chat.id, {
        text: "> _An error occurred while creating the sticker._",
      });
    }
  },
} as MessageCommands;

import { downloadMediaMessage } from "@whiskeysockets/baileys";
import Sticker, { StickerTypes } from "wa-sticker-formatter";
import { MessageCommands } from "../../../../lib/types";
import { findMedia, downloadFromUrl } from "../../../utils/whatsapp-helpers.js";
import { generateLog } from "../../../utils/logger.js";
import { Messages } from "../../../services/message-store.js";

export default {
  name: "sticker",
  description: "Membuat stiker dari gambar, video, gif, atau URL.",
  aliases: ["s", "stiker"],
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

    try {
      const mediaResult = await findMedia(message);

      if (mediaResult) {
        mediaBuffer = await downloadMediaMessage(mediaResult, "buffer", {});
      } else {
        const url = args.find((arg) => arg.startsWith("http"));
        if (url) {
          await Messages.send(chat.id, {
            text: "> _Downloading media from URL..._",
          });
          mediaBuffer = await downloadFromUrl(url);
        }
      }

      if (!mediaBuffer) {
        return await Messages.send(chat.id, {
          text: "> _Send/reply to an image/video/gif, or provide a URL to create a sticker._",
        });
      }

      await Messages.send(chat.id, {
        text: "> _Processing sticker, please wait..._ ✨",
      });

      const sticker = new Sticker(mediaBuffer, {
        pack: packName,
        author: authorName,
        type: StickerTypes.FULL,
        quality: 50,
      });

      const stickerBuffer = await sticker.toBuffer();

      await Messages.send(
        chat.id,
        {
          sticker: stickerBuffer,
        },
        true,
        { quoted: message }
      );
    } catch (error) {
      generateLog({ type: "error", system: "sticker" }, error);
      await Messages.send(chat.id, {
        text: "> _An error occurred while creating the sticker._",
      });
    }
  },
} as MessageCommands;

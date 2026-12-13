import { downloadMediaMessage } from "@whiskeysockets/baileys";
import type { MessageCommands } from "../../../../lib/types";
import { config } from "../../../core/config";
import { Messages } from "../../../services/message-store";
import {
  imageToSticker,
  videoToAnimatedSticker,
  videoToSoundSticker,
} from "../../../services/media";
import { generateLog } from "../../../utils/logger";
import { findMedia } from "../../../utils/whatsapp-helpers";

export default {
  name: "sticker",
  description:
    "Ubah gambar, GIF, video, atau URL menjadi stiker statis/animasi (mendukung --crop, --sound, dan Pack | Author).",
  aliases: ["s", "stiker", "sgif", "svid", "soundsticker"],
  category: ["chat", "group"],
  usage:
    "sticker [--crop] [--sound] [| Pack | Author] (kirim/balas gambar/video atau sertakan URL)",
  async execute(message, args, chat) {
    const rawText =
      message.message?.conversation ||
      message.message?.extendedTextMessage?.text ||
      message.message?.imageMessage?.caption ||
      message.message?.videoMessage?.caption ||
      "";

    const beforePipe = rawText.split("|")[0] || "";
    const flagTokens = beforePipe
      .trim()
      .split(/ +/)
      .slice(1)
      .map((a) => a.toLowerCase());
    const crop =
      flagTokens.includes("crop") ||
      flagTokens.includes("--crop") ||
      flagTokens.includes("-c");
    const withSound =
      flagTokens.includes("sound") ||
      flagTokens.includes("--sound") ||
      flagTokens.includes("audio") ||
      flagTokens.includes("--audio") ||
      flagTokens.includes("-a") ||
      rawText.toLowerCase().includes("soundsticker");

    const parts = rawText.split("|").map((p) => p.trim());
    const pack = parts[1] || config.stickerPack || "Erzy.sh Stickers";
    const author = parts[2] || config.stickerAuthor || "Wabot v2";

    let mediaBuffer: Buffer | null = null;
    let isVideo = false;

    try {
      const mediaResult = await findMedia(message);

      if (mediaResult) {
        isVideo = Boolean(mediaResult.message?.videoMessage);
        mediaBuffer = (await downloadMediaMessage(
          mediaResult,
          "buffer",
          {}
        )) as Buffer;
      } else {
        const url = args.find((arg) => /^https?:\/\//i.test(arg));
        if (url) {
          await Messages.send(chat.id, {
            text: "> _Mengunduh media dari URL..._",
          });
          const res = await fetch(url);
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const ct = res.headers.get("content-type") || "";
          isVideo =
            ct.includes("video") ||
            ct.includes("gif") ||
            /\.(mp4|webm|mov|mkv|gif)(\?|$)/i.test(url);
          mediaBuffer = Buffer.from(await res.arrayBuffer());
        }
      }

      if (!mediaBuffer) {
        await Messages.send(
          chat.id,
          {
            text: `> _Kirim atau balas gambar/video/GIF, atau sertakan URL._\n\n*Contoh:*\n• \`${config.prefix[0]}s\` (stiker biasa/animasi)\n• \`${config.prefix[0]}s --crop\` (potong penuh 1:1)\n• \`${config.prefix[0]}s --sound\` (stiker animasi + audio)\n• \`${config.prefix[0]}s | Pack Ku | Author\``,
          },
          true,
          { quoted: message }
        );
        return;
      }

      await Messages.send(chat.id, {
        text: isVideo
          ? withSound
            ? "> _Memproses stiker animasi + audio..._ 🔊✨"
            : "> _Memproses stiker animasi..._ 🎬✨"
          : "> _Memproses stiker..._ ✨",
      });

      if (isVideo) {
        if (withSound) {
          const bundle = await videoToSoundSticker(mediaBuffer, {
            pack,
            author,
            crop,
          });

          await Messages.send(
            chat.id,
            { sticker: bundle.sticker },
            true,
            { quoted: message }
          );

          if (bundle.audio) {
            await Messages.send(
              chat.id,
              {
                audio: bundle.audio,
                mimetype: "audio/ogg; codecs=opus",
                ptt: true,
              },
              true,
              { quoted: message }
            );
          } else {
            await Messages.send(chat.id, {
              text: "> _Video tidak memiliki track audio, stiker animasi tetap dikirim._",
            });
          }
        } else {
          const stickerBuf = await videoToAnimatedSticker(mediaBuffer, {
            pack,
            author,
            crop,
          });
          await Messages.send(
            chat.id,
            { sticker: stickerBuf },
            true,
            { quoted: message }
          );
        }
      } else {
        const stickerBuf = await imageToSticker(mediaBuffer, {
          pack,
          author,
          crop,
        });
        await Messages.send(
          chat.id,
          { sticker: stickerBuf },
          true,
          { quoted: message }
        );
      }
    } catch (error) {
      generateLog({ type: "error", system: "sticker" }, error);
      await Messages.send(
        chat.id,
        {
          text: `> _Gagal membuat stiker: ${
            error instanceof Error ? error.message : "Terjadi kesalahan."
          }_`,
        },
        true,
        { quoted: message }
      );
    }
  },
} as MessageCommands;

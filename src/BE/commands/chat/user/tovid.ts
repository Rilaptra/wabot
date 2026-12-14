import { downloadMediaMessage } from "@whiskeysockets/baileys";
import type { MessageCommands } from "../../../../lib/types";
import { config } from "../../../core/config";
import { Messages } from "../../../services/message-store";
import { convertToMp4 } from "../../../services/media";
import {
  downloadFromUrl,
  downloadStickerAudio,
  findMedia,
  findSticker,
} from "../../../utils/whatsapp-helpers";

export default {
  name: "tovid",
  description:
    "Ubah stiker animasi, video, atau URL menjadi video MP4 atau GIF looping (--gif / --mute).",
  aliases: ["gif", "togif", "tomp4", "video"],
  category: ["chat", "group"],
  usage:
    "tovid [--gif] [--mute] (balas stiker animasi/video atau sertakan URL)",
  async execute(message, args, chat) {
    const rawText =
      message.message?.conversation ||
      message.message?.extendedTextMessage?.text ||
      "";
    const lowerArgs = args.map((a) => a.toLowerCase());
    const asGif =
      lowerArgs.includes("--gif") ||
      /^\S*(gif|togif)\b/i.test(rawText.slice(1).trim());
    const mute = asGif || lowerArgs.includes("--mute");

    let inputBuffer: Buffer | null = null;
    let audioBuffer: Buffer | null = null;
    let inputExt = "mp4";

    try {
      const urlArg = args.find((a) => /^https?:\/\//i.test(a));
      if (urlArg) {
        await Messages.send(chat.id, {
          text: "> _Mengunduh media dari URL..._",
        });
        inputBuffer = await downloadFromUrl(urlArg);
        if (/\.webp(\?|$)/i.test(urlArg)) inputExt = "webp";
      } else {
        const stickerMsg = await findSticker(message);
        if (stickerMsg?.message?.stickerMessage) {
          if (!stickerMsg.message.stickerMessage.isAnimated) {
            await Messages.send(
              chat.id,
              {
                text: `> _Stiker tersebut tidak beranimasi. Gunakan \`${config.prefix[0]}toimg\` untuk stiker statis._`,
              },
              true,
              { quoted: message },
            );
            return;
          }
          inputExt = "webp";
          const [stickerBuf, stickerAudio] = await Promise.all([
            downloadMediaMessage(stickerMsg, "buffer", {}) as Promise<Buffer>,
            mute ? Promise.resolve(null) : downloadStickerAudio(stickerMsg),
          ]);
          inputBuffer = stickerBuf;
          audioBuffer = stickerAudio;
        } else {
          const mediaMsg = await findMedia(message);
          if (mediaMsg?.message?.videoMessage) {
            inputExt = "mp4";
            inputBuffer = (await downloadMediaMessage(
              mediaMsg,
              "buffer",
              {},
            )) as Buffer;
          }
        }
      }

      if (!inputBuffer) {
        await Messages.send(
          chat.id,
          {
            text: `> _Balas stiker animasi/video atau berikan URL video._\n*Contoh:* \`${config.prefix[0]}tovid\` atau \`${config.prefix[0]}togif\``,
          },
          true,
          { quoted: message },
        );
        return;
      }

      await Messages.send(chat.id, {
        text: asGif
          ? "> _Mengonversi ke GIF looping..._ 🎬"
          : "> _Mengonversi ke video MP4..._ 🎬",
      });

      const mp4Buffer = await convertToMp4(inputBuffer, {
        inputExt,
        mute,
        audioBuffer,
      });

      await Messages.send(
        chat.id,
        {
          video: mp4Buffer,
          gifPlayback: asGif,
          mimetype: "video/mp4",
          caption: asGif ? "GIF siap! ✅" : "Video MP4 siap! ✅",
        },
        true,
        { quoted: message },
      );
    } catch (error) {
      await Messages.send(
        chat.id,
        {
          text: `> _Gagal mengonversi ke video/GIF: ${
            error instanceof Error ? error.message : "Terjadi kesalahan."
          }_`,
        },
        true,
        { quoted: message },
      );
    }
  },
} as MessageCommands;

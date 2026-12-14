import { downloadMediaMessage } from "@whiskeysockets/baileys";
import type { MessageCommands } from "../../../../lib/types";
import { config } from "../../../core/config";
import { Messages } from "../../../services/message-store";
import { convertImageFormat } from "../../../services/media";
import {
  downloadFromUrl,
  findMedia,
  findSticker,
} from "../../../utils/whatsapp-helpers";

type ImageFormat = "png" | "jpg" | "jpeg" | "webp";
const SUPPORTED: readonly ImageFormat[] = ["png", "jpg", "jpeg", "webp"];

export default {
  name: "toimg",
  description:
    "Ubah stiker atau gambar/URL ke format PNG, JPG, atau WEBP menggunakan Bun.Image (opsional resize).",
  aliases: ["image", "toimage", "img"],
  category: ["chat", "group"],
  usage: "toimg [png|jpg|webp] [width] (balas stiker/gambar atau sertakan URL)",
  async execute(message, args, chat) {
    let inputBuffer: Buffer | null = null;
    let formatArg = "png";
    let widthArg: number | undefined;

    const urlArg = args.find((a) => /^https?:\/\//i.test(a));
    const nonUrlArgs = args.filter((a) => a !== urlArg);

    for (const arg of nonUrlArgs) {
      const lower = arg.toLowerCase();
      if (SUPPORTED.includes(lower as ImageFormat)) {
        formatArg = lower;
      } else if (/^\d{2,4}$/.test(arg)) {
        widthArg = parseInt(arg, 10);
      }
    }

    try {
      if (urlArg) {
        await Messages.send(chat.id, {
          text: "> _Mengunduh gambar dari URL..._",
        });
        inputBuffer = await downloadFromUrl(urlArg);
      } else {
        const stickerMsg = await findSticker(message);
        const mediaMsg = await findMedia(message);
        const target = stickerMsg || mediaMsg;

        if (!target) {
          await Messages.send(
            chat.id,
            {
              text: `> _Balas stiker/gambar atau berikan URL._\n*Contoh:* \`${config.prefix[0]}toimg png\` atau \`${config.prefix[0]}toimg jpg 1024\``,
            },
            true,
            { quoted: message },
          );
          return;
        }

        inputBuffer = (await downloadMediaMessage(
          target,
          "buffer",
          {},
        )) as Buffer;
      }

      const output = await convertImageFormat(
        inputBuffer,
        formatArg as ImageFormat,
        { width: widthArg, quality: 92 },
      );

      await Messages.send(
        chat.id,
        {
          image: output,
          caption: `Berhasil dikonversi ke *${formatArg.toUpperCase()}*${
            widthArg ? ` (lebar maks ${widthArg}px)` : ""
          } ✅`,
        },
        true,
        { quoted: message },
      );
    } catch (error) {
      await Messages.send(
        chat.id,
        {
          text: `> _Gagal mengonversi gambar: ${
            error instanceof Error ? error.message : "Format tidak didukung."
          }_`,
        },
        true,
        { quoted: message },
      );
    }
  },
} as MessageCommands;

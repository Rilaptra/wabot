import { downloadMediaMessage } from "@whiskeysockets/baileys";
import type { MessageCommands } from "../../../../lib/types";
import { config } from "../../../core/config";
import { addStickerExif } from "../../../services/exif";
import { Messages } from "../../../services/message-store";
import { findSticker } from "../../../utils/whatsapp-helpers";

export default {
  name: "steal",
  description:
    "Ubah nama Pack & Author (EXIF) dari stiker yang dibalas secara instan tanpa re-encode.",
  aliases: ["wm", "take", "exif"],
  category: ["chat", "group"],
  usage: "steal <Pack Name> | <Author> (balas stiker)",
  async execute(message, args, chat) {
    const stickerMsg = await findSticker(message);
    if (!stickerMsg) {
      await Messages.send(
        chat.id,
        {
          text: `> _Balas sebuah stiker untuk mengubah watermark-nya._\n*Contoh:* \`${config.prefix[0]}steal Pack Ku | Author\``,
        },
        true,
        { quoted: message }
      );
      return;
    }

    const joined = args.join(" ");
    const [packRaw, authorRaw] = joined.split("|").map((s) => s.trim());
    const pack = packRaw || config.stickerPack || "Erzy.sh Stickers";
    const author = authorRaw || config.stickerAuthor || "Wabot v2";

    try {
      const buf = (await downloadMediaMessage(
        stickerMsg,
        "buffer",
        {}
      )) as Buffer;
      const rebranded = addStickerExif(buf, { pack, author });

      await Messages.send(
        chat.id,
        { sticker: rebranded },
        true,
        { quoted: message }
      );
    } catch (error) {
      await Messages.send(
        chat.id,
        {
          text: `> _Gagal mengubah EXIF stiker: ${
            error instanceof Error ? error.message : "Terjadi kesalahan."
          }_`,
        },
        true,
        { quoted: message }
      );
    }
  },
} as MessageCommands;

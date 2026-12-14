import QRCode from "qrcode";
import type { MessageCommands } from "../../../../lib/types";
import { config } from "../../../core/config";
import { Messages } from "../../../services/message-store";

export default {
  name: "qr",
  description: "Membuat gambar QR Code dari teks atau URL.",
  aliases: ["qrcode", "makeqr"],
  category: ["chat", "group"],
  usage: "qr <teks atau URL>",
  async execute(message, args, chat) {
    const text = args.join(" ").trim();
    if (!text) {
      await Messages.send(
        chat.id,
        {
          text: `> _Masukkan teks atau URL._\n*Contoh:* \`${config.prefix[0]}qr https://github.com/Rilaptra/wabot\``,
        },
        true,
        { quoted: message },
      );
      return;
    }

    const buffer = await QRCode.toBuffer(text, {
      type: "png",
      width: 512,
      margin: 2,
    });

    await Messages.send(
      chat.id,
      {
        image: buffer,
        caption: `QR Code untuk:\n\`${text.slice(0, 200)}\``,
      },
      true,
      { quoted: message },
    );
  },
} as MessageCommands;

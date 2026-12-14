import { downloadMediaMessage } from "@whiskeysockets/baileys";
import type { MessageCommands } from "../../../../lib/types";
import { config } from "../../../core/config";
import { extractAudio } from "../../../services/media";
import { Messages } from "../../../services/message-store";
import { findMedia } from "../../../utils/whatsapp-helpers";

export default {
  name: "toaudio",
  description:
    "Ekstrak audio MP3 atau Voice Note (--vn) dari video yang dibalas.",
  aliases: ["mp3", "vn", "ptt", "tomp3"],
  category: ["chat", "group"],
  usage: "toaudio [--vn] (balas video)",
  async execute(message, args, chat) {
    const rawText =
      message.message?.conversation ||
      message.message?.extendedTextMessage?.text ||
      "";
    const asVoiceNote =
      args.some((a) => a.toLowerCase() === "--vn") ||
      /^\S*(vn|ptt)\b/i.test(rawText.slice(1).trim());

    const mediaMsg = await findMedia(message);
    if (!mediaMsg?.message?.videoMessage) {
      await Messages.send(
        chat.id,
        {
          text: `> _Balas sebuah video untuk mengekstrak audionya._\n*Contoh:* \`${config.prefix[0]}toaudio\` atau \`${config.prefix[0]}toaudio --vn\``,
        },
        true,
        { quoted: message },
      );
      return;
    }

    try {
      await Messages.send(chat.id, {
        text: asVoiceNote
          ? "> _Mengekstrak menjadi Voice Note..._ 🎙️"
          : "> _Mengekstrak audio MP3..._ 🎵",
      });

      const videoBuf = (await downloadMediaMessage(
        mediaMsg,
        "buffer",
        {},
      )) as Buffer;
      const audioBuf = await extractAudio(videoBuf, { asVoiceNote });

      await Messages.send(
        chat.id,
        {
          audio: audioBuf,
          mimetype: asVoiceNote ? "audio/ogg; codecs=opus" : "audio/mpeg",
          ptt: asVoiceNote,
        },
        true,
        { quoted: message },
      );
    } catch (error) {
      await Messages.send(
        chat.id,
        {
          text: `> _Gagal mengekstrak audio: ${
            error instanceof Error
              ? error.message
              : "Video mungkin tidak punya audio."
          }_`,
        },
        true,
        { quoted: message },
      );
    }
  },
} as MessageCommands;

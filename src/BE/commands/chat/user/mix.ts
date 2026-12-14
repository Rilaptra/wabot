import {
  downloadMediaMessage,
  generateWAMessageFromContent,
  prepareWAMessageMedia,
  proto,
} from "@whiskeysockets/baileys";
import type { MessageCommands } from "../../../../lib/types";
import { sock } from "../../../core/bot";
import { config } from "../../../core/config";
import { mixToSoundSticker, mixVisualWithAudio } from "../../../services/media";
import { Messages } from "../../../services/message-store";
import { generateLog } from "../../../utils/logger";
import {
  downloadStickerAudio,
  findAudio,
  findMedia,
  findSticker,
} from "../../../utils/whatsapp-helpers";

interface PendingMix {
  visual?: { buffer: Buffer; type: "image" | "video" };
  audio?: Buffer;
  asSticker: boolean;
  crop: boolean;
  pack?: string;
  author?: string;
  timer: ReturnType<typeof setTimeout>;
}

const pendingMixes = new Map<string, PendingMix>();
const SESSION_TTL_MS = 5 * 60 * 1000;

function clearSession(key: string): void {
  const existing = pendingMixes.get(key);
  if (existing) {
    clearTimeout(existing.timer);
    pendingMixes.delete(key);
  }
}

export default {
  name: "mix",
  description:
    "Gabungkan gambar/video/stiker dengan audio custom (MP3/VN/video) menjadi video MP4 atau Native Sound Sticker.",
  aliases: ["merge", "dub", "soundmix", "addaudio"],
  category: ["chat", "group"],
  usage:
    "mix [sticker] [crop] [| Pack | Author] [cancel] (2 langkah: reply visual lalu reply audio, atau sebaliknya)",
  async execute(message, args, chat) {
    const senderKey = `${chat.id}:${message.key.participant || message.key.remoteJid || "me"}`;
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

    if (flagTokens.includes("cancel") || flagTokens.includes("batal")) {
      clearSession(senderKey);
      await Messages.send(
        chat.id,
        { text: "> _Sesi `.mix` dibatalkan._" },
        true,
        { quoted: message },
      );
      return;
    }

    const asSticker =
      flagTokens.includes("sticker") ||
      flagTokens.includes("stiker") ||
      flagTokens.includes("--sticker") ||
      flagTokens.includes("-s") ||
      flagTokens.includes("s");
    const crop =
      flagTokens.includes("crop") ||
      flagTokens.includes("--crop") ||
      flagTokens.includes("-c");

    const parts = rawText.split("|").map((p) => p.trim());
    const packArg = parts[1] || undefined;
    const authorArg = parts[2] || undefined;

    const existing = pendingMixes.get(senderKey);
    let visual = existing?.visual;
    let audio = existing?.audio;

    try {
      const audioMsg = await findAudio(message);
      const mediaMsg = await findMedia(message);
      const stickerMsg = await findSticker(message);

      if (audioMsg) {
        audio = (await downloadMediaMessage(audioMsg, "buffer", {})) as Buffer;
      } else if (mediaMsg?.message?.videoMessage) {
        const buf = (await downloadMediaMessage(
          mediaMsg,
          "buffer",
          {},
        )) as Buffer;
        if (visual && !audio) {
          audio = buf;
        } else {
          visual = { buffer: buf, type: "video" };
        }
      } else if (mediaMsg?.message?.imageMessage) {
        const buf = (await downloadMediaMessage(
          mediaMsg,
          "buffer",
          {},
        )) as Buffer;
        visual = { buffer: buf, type: "image" };
      } else if (stickerMsg?.message?.stickerMessage) {
        const isAnim = Boolean(stickerMsg.message.stickerMessage.isAnimated);
        const [sBuf, sAud] = await Promise.all([
          downloadMediaMessage(stickerMsg, "buffer", {}) as Promise<Buffer>,
          downloadStickerAudio(stickerMsg),
        ]);
        if (visual && !audio && sAud) {
          audio = sAud;
        } else {
          visual = { buffer: sBuf, type: isAnim ? "video" : "image" };
        }
      }

      const urlArg = args.find((a) => /^https?:\/\//i.test(a));
      if (urlArg) {
        const res = await fetch(urlArg);
        if (!res.ok)
          throw new Error(`Gagal mengunduh URL (HTTP ${res.status})`);
        const ct = (res.headers.get("content-type") || "").toLowerCase();
        const buf = Buffer.from(await res.arrayBuffer());
        const isAudioUrl =
          ct.includes("audio") ||
          /\.(mp3|ogg|opus|wav|m4a|aac)(\?|$)/i.test(urlArg);
        const isVideoUrl =
          ct.includes("video") ||
          /\.(mp4|webm|mov|mkv|gif)(\?|$)/i.test(urlArg);

        if (isAudioUrl || (visual && !audio && isVideoUrl)) {
          audio = buf;
        } else if (isVideoUrl) {
          visual = { buffer: buf, type: "video" };
        } else {
          visual = { buffer: buf, type: "image" };
        }
      }

      if (!visual && !audio) {
        const p = config.prefix[0] || ".";
        await Messages.send(
          chat.id,
          {
            text: [
              `🎛️ *Cara Pakai \`${p}mix\` (Gabung Gambar/Video + Audio Custom)*`,
              "",
              "*Mode 2 Langkah:*",
              `1. Kirim/balas *gambar/video* dengan \`${p}mix\` (atau \`${p}mix sticker\` / \`${p}mix crop\`)`,
              `2. Kirim/balas *audio / Voice Note / video* dengan \`${p}mix\``,
              "",
              "*Mode 1 Langkah (URL):*",
              `• Balas gambar/video dengan \`${p}mix https://.../audio.mp3\``,
              `• Ketik \`${p}mix cancel\` untuk membatalkan sesi.`,
            ].join("\n"),
          },
          true,
          { quoted: message },
        );
        return;
      }

      if (!visual || !audio) {
        if (existing) clearTimeout(existing.timer);
        const timer = setTimeout(
          () => pendingMixes.delete(senderKey),
          SESSION_TTL_MS,
        );

        pendingMixes.set(senderKey, {
          visual,
          audio,
          asSticker: asSticker || Boolean(existing?.asSticker),
          crop: crop || Boolean(existing?.crop),
          pack: packArg || existing?.pack,
          author: authorArg || existing?.author,
          timer,
        });

        const p = config.prefix[0] || ".";
        const nextPrompt = visual
          ? `✅ *Visual (${visual.type}) tersimpan!*\nSekarang kirim atau balas *audio / Voice Note / video (sumber suara)* dengan \`${p}mix\`${asSticker ? " _(mode Sound Sticker)_" : ""}.\n_Ketik \`${p}mix cancel\` untuk batal._`
          : `✅ *Audio custom tersimpan!*\nSekarang kirim atau balas *gambar / video / stiker* dengan \`${p}mix\`${asSticker ? " _(mode Sound Sticker)_" : ""}.\n_Ketik \`${p}mix cancel\` untuk batal._`;

        await Messages.send(chat.id, { text: nextPrompt }, true, {
          quoted: message,
        });
        return;
      }

      const finalSticker = asSticker || Boolean(existing?.asSticker);
      const finalCrop = crop || Boolean(existing?.crop);
      const finalPack =
        packArg || existing?.pack || config.stickerPack || "Erzy.sh Stickers";
      const finalAuthor =
        authorArg || existing?.author || config.stickerAuthor || "Wabot v2";
      clearSession(senderKey);

      await Messages.send(chat.id, {
        text: finalSticker
          ? "> _Menggabungkan menjadi Native Sound Sticker..._ 🔊✨"
          : "> _Menggabungkan visual + audio ke MP4..._ 🎬🔊",
      });

      if (finalSticker) {
        const bundle = await mixToSoundSticker(visual.buffer, audio, {
          visualType: visual.type,
          pack: finalPack,
          author: finalAuthor,
          crop: finalCrop,
        });

        const [stickerMedia, audioMedia] = await Promise.all([
          prepareWAMessageMedia(
            { sticker: bundle.sticker, isAnimated: visual.type === "video" },
            { upload: sock.waUploadToServer },
          ),
          prepareWAMessageMedia(
            {
              audio: bundle.audio,
              mimetype: "audio/ogg; codecs=opus",
              ptt: false,
              seconds: bundle.seconds,
            },
            { upload: sock.waUploadToServer },
          ),
        ]);

        const audioMsgObj = audioMedia.audioMessage;
        if (audioMsgObj) {
          audioMsgObj.ptt = undefined;
          if (!audioMsgObj.seconds && bundle.seconds) {
            audioMsgObj.seconds = bundle.seconds;
          }
        }

        const waMsg = generateWAMessageFromContent(
          chat.id,
          proto.Message.create({
            audioStickerMessage: {
              message: {
                stickerMessage: {
                  ...stickerMedia.stickerMessage,
                  isAnimated: visual.type === "video",
                  emojis: "🔊",
                  audioMessage: audioMsgObj,
                },
              },
            },
          }),
          {
            userJid: sock.user?.id || "",
            quoted: message,
          },
        );

        await sock.relayMessage(chat.id, waMsg.message!, {
          messageId: waMsg.key.id!,
        });
        Messages.add(waMsg);
      } else {
        const mp4 = await mixVisualWithAudio(visual.buffer, audio, {
          visualType: visual.type,
          crop: finalCrop,
        });

        await Messages.send(
          chat.id,
          {
            video: mp4,
            mimetype: "video/mp4",
            caption: "Berhasil digabungkan dengan audio custom! 🎬🔊",
          },
          true,
          { quoted: message },
        );
      }
    } catch (error) {
      generateLog({ type: "error", system: "mix" }, error);
      await Messages.send(
        chat.id,
        {
          text: `> _Gagal menggabungkan media: ${
            error instanceof Error ? error.message : "Terjadi kesalahan."
          }_`,
        },
        true,
        { quoted: message },
      );
    }
  },
} as MessageCommands;

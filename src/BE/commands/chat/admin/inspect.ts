import { mkdirSync } from "node:fs";
import path from "node:path";
import {
  BufferJSON,
  downloadMediaMessage,
  extractMessageContent,
  type WAMessage,
} from "@whiskeysockets/baileys";
import type { MessageCommands } from "../../../../lib/types";
import { Messages } from "../../../services/message-store";
import { generateLog } from "../../../utils/logger";

function inspectRiffChunks(
  buf: Buffer,
): Array<{ fourCC: string; size: number }> {
  if (
    buf.length < 12 ||
    buf.toString("ascii", 0, 4) !== "RIFF" ||
    buf.toString("ascii", 8, 12) !== "WEBP"
  ) {
    return [];
  }
  const chunks: Array<{ fourCC: string; size: number }> = [];
  let offset = 12;
  while (offset + 8 <= buf.length) {
    const fourCC = buf.toString("ascii", offset, offset + 4);
    const size = buf.readUInt32LE(offset + 4);
    chunks.push({ fourCC, size });
    offset += 8 + size + (size % 2);
  }
  return chunks;
}

export default {
  name: "inspect",
  description:
    "Dump payload mentah WAMessage + binary media + ffprobe dari pesan/stiker yang dibalas ke debug_sticker/.",
  aliases: ["debugmsg", "dump"],
  isAdminCommand: true,
  category: ["chat", "group"],
  usage: "inspect (balas stiker atau pesan apa saja)",
  async execute(message, _args, chat) {
    const ext = message.message?.extendedTextMessage;
    const ctx = ext?.contextInfo;
    const quoted = ctx?.quotedMessage;
    const stanzaId = ctx?.stanzaId;

    if (!quoted && !stanzaId) {
      await Messages.send(
        chat.id,
        {
          text: "> _Balas (reply) sebuah stiker atau pesan dengan `.inspect`._",
        },
        true,
        { quoted: message },
      );
      return;
    }

    const outDir = path.resolve(process.cwd(), "debug_sticker");
    mkdirSync(outDir, { recursive: true });

    const storedMsg = stanzaId ? await Messages.get(stanzaId) : undefined;
    const targetMsg: WAMessage =
      storedMsg ||
      ({
        key: {
          remoteJid: chat.id,
          id: stanzaId || "quoted",
          fromMe: false,
        },
        message: quoted,
      } as WAMessage);

    const extracted = extractMessageContent(targetMsg.message);
    const msgKeys = Object.keys(extracted || {});
    const stickerObj = (extracted as Record<string, unknown> | undefined)
      ?.stickerMessage as Record<string, unknown> | undefined;

    await Bun.write(
      path.join(outDir, "latest-message.json"),
      JSON.stringify(
        {
          stanzaId,
          foundInSqlite: Boolean(storedMsg),
          msgKeys,
          stickerKeys: stickerObj ? Object.keys(stickerObj) : [],
          storedMessage: storedMsg ?? null,
          quotedMessage: quoted ?? null,
        },
        BufferJSON.replacer,
        2,
      ),
    );

    let mediaSummary = "Tidak ada media yang bisa diunduh.";
    try {
      const buf = (await downloadMediaMessage(
        targetMsg,
        "buffer",
        {},
      )) as Buffer;

      if (buf && buf.length > 0) {
        const binPath = path.join(outDir, "latest-media.bin");
        await Bun.write(binPath, buf);

        const magicHex = buf.subarray(0, 16).toString("hex");
        const magicAscii = buf
          .subarray(0, 16)
          .toString("ascii")
          .replace(/[^\x20-\x7e]/g, ".");
        const riffChunks = inspectRiffChunks(buf);

        let ffprobeStreams = "ffprobe gagal / tidak tersedia";
        try {
          const { getFfprobeBin } =
            await import("../../../services/ffmpeg-manager");
          const ffprobeBin = await getFfprobeBin();
          const proc = Bun.spawn(
            [
              ffprobeBin,
              "-v",
              "quiet",
              "-print_format",
              "json",
              "-show_format",
              "-show_streams",
              binPath,
            ],
            { stdout: "pipe", stderr: "pipe" },
          );
          const [stdout, code] = await Promise.all([
            new Response(proc.stdout).text(),
            proc.exited,
          ]);
          if (code === 0 && stdout.trim()) {
            await Bun.write(path.join(outDir, "latest-ffprobe.json"), stdout);
            const parsed = JSON.parse(stdout) as {
              streams?: Array<{ codec_type?: string; codec_name?: string }>;
            };
            ffprobeStreams =
              (parsed.streams || [])
                .map((s) => `${s.codec_type}:${s.codec_name}`)
                .join(", ") || "no streams";
          }
        } catch {
          // Ignore ffprobe error
        }

        mediaSummary = [
          `Size: \`${buf.length} bytes\``,
          `Magic: \`${magicAscii}\` (\`${magicHex.slice(0, 24)}\`)`,
          riffChunks.length
            ? `RIFF Chunks: \`${riffChunks.map((c) => `${c.fourCC}(${c.size})`).join(", ")}\``
            : "RIFF Chunks: `-`",
          `FFprobe: \`${ffprobeStreams}\``,
        ].join("\n├ ");
      }
    } catch (err) {
      generateLog(
        { type: "warn", system: "inspect" },
        "Download media skipped:",
        err,
      );
    }

    const reply = [
      "🔍 *Inspect Selesai*",
      `├ Keys: \`${msgKeys.join(", ") || "-"}\``,
      stickerObj
        ? `├ stickerMessage keys: \`${Object.keys(stickerObj).join(", ")}\``
        : "├ stickerMessage: `-`",
      `├ ${mediaSummary}`,
      `└ Disimpan di \`debug_sticker/latest-*\``,
    ].join("\n");

    await Messages.send(chat.id, { text: reply }, true, { quoted: message });
  },
} as MessageCommands;

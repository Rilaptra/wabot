import {
  downloadMediaMessage,
  extractMessageContent,
  type WAMessage,
} from "@whiskeysockets/baileys";
import type { MessageCommands } from "../../../../lib/types";
import {
  type AiAudioInput,
  DEFAULT_VOICE,
  PRESET_VOICES,
  runAiMcpAgent,
} from "../../../services/ai-agent";
import { ErzyshAuth } from "../../../services/erzysh-auth";
import {
  type McpProfile,
  normalizeMcpProfile,
  truncateForWhatsApp,
} from "../../../services/mcp-client";
import { Messages } from "../../../services/message-store";

async function extractAudioInputFromMessage(
  message: WAMessage,
  chatId: string,
): Promise<AiAudioInput | undefined> {
  const directContent = extractMessageContent(message.message);
  if (directContent?.audioMessage) {
    const buf = (await downloadMediaMessage(message, "buffer", {})) as Buffer;
    if (buf?.length) {
      return {
        buffer: buf,
        mimeType: directContent.audioMessage.mimetype || "audio/ogg",
      };
    }
  }

  const ctx = message.message?.extendedTextMessage?.contextInfo;
  const quoted = ctx?.quotedMessage;
  if (!quoted) return undefined;

  const quotedContent = extractMessageContent(quoted);
  if (!quotedContent?.audioMessage) return undefined;

  const stanzaId = ctx?.stanzaId;
  const stored = stanzaId ? await Messages.get(stanzaId) : undefined;
  const targetMsg: WAMessage =
    stored ||
    ({
      key: {
        remoteJid: chatId,
        id: stanzaId || "quoted-audio",
        fromMe: false,
      },
      message: quoted,
    } as WAMessage);

  const buf = (await downloadMediaMessage(targetMsg, "buffer", {})) as Buffer;
  if (!buf?.length) return undefined;

  return {
    buffer: buf,
    mimeType: quotedContent.audioMessage.mimetype || "audio/ogg",
  };
}

export default {
  name: "ai",
  description:
    "Asisten AI Gemini (REST & Live API gemini-4-live) dengan MCP tool calling, input audio/VN, & output suara (Voice Note).",
  aliases: ["ask", "agent", "gemini", "say", "speak"],
  category: ["chat", "group"],
  isAdminCommand: true,
  usage:
    "ai [--live] [--audio|--vn] [--voice=<Nama>] [--model=<id>] [--profile=<nama>] [--allow-write] <perintah | voices>",

  async execute(message, args, chat) {
    const rawText = (
      message.message?.conversation ||
      message.message?.extendedTextMessage?.text ||
      ""
    ).trim();
    const invoked =
      rawText
        .replace(/^[^\w]+/, "")
        .split(/\s+/)[0]
        ?.toLowerCase() || "ai";

    if (
      args[0]?.toLowerCase() === "voices" ||
      args[0]?.toLowerCase() === "voice-list"
    ) {
      const currentVoice = process.env.GEMINI_VOICE?.trim() || DEFAULT_VOICE;
      const lines = [
        "🎙️ *Daftar Suara Gemini Live API (`gemini-4-live`)*",
        `_Default aktif:_ \`${currentVoice}\``,
        "",
        ...PRESET_VOICES.map((v) => `• \`${v.name}\` — ${v.style}`),
        "",
        "💡 *Cara pakai:*",
        "• `.ai --voice=Puck ucapkan selamat malam ke semuanya!`",
        "• `.say Halo semuanya, rapat dimulai sekarang!`",
        "• Set default: `.env set GEMINI_VOICE Aoede` (di DM)",
      ];
      await Messages.send(chat.id, { text: lines.join("\n") }, true, {
        quoted: message,
      });
      return;
    }

    let profile: McpProfile | undefined;
    let allowWrite = false;
    let useLive = false;
    let audioOutput = invoked === "say" || invoked === "speak";
    let voiceName: string | undefined;
    let modelOverride: string | undefined;
    const promptParts: string[] = [];

    for (const arg of args) {
      if (arg === "--allow-write" || arg === "--write") {
        allowWrite = true;
      } else if (arg === "--live") {
        useLive = true;
      } else if (arg === "--audio" || arg === "--vn" || arg === "--voice") {
        audioOutput = true;
        useLive = true;
      } else if (arg.startsWith("--voice=")) {
        audioOutput = true;
        useLive = true;
        voiceName = arg.slice("--voice=".length).trim() || undefined;
      } else if (arg.startsWith("--model=")) {
        modelOverride = arg.slice("--model=".length).trim() || undefined;
      } else if (arg.startsWith("--profile=")) {
        profile = normalizeMcpProfile(arg.slice("--profile=".length));
      } else {
        promptParts.push(arg);
      }
    }

    let audioInput: AiAudioInput | undefined;
    try {
      audioInput = await extractAudioInputFromMessage(message, chat.id);
    } catch {
      // ignore if quoted message is not downloadable audio
    }

    const prompt = promptParts.join(" ").trim();
    if (!prompt && !audioInput) {
      await Messages.send(
        chat.id,
        {
          text: [
            "🤖 *AI Agent + Erzysh MCP (REST & Live API)*",
            "",
            "*Contoh pemakaian:*",
            "• `.ai --live cek device apa saja yang online` _(unlimited RPM)_",
            "• `.ai --audio jelaskan tugas minggu ini` _(balas jadi Voice Note)_",
            "• `.ai --voice=Puck ucapkan selamat pagi!` _(pilih suara)_",
            "• `.say Halo, ini suara dari Gemini 4 Live!`",
            "• Reply VN dengan `.ai` atau `.ai --audio` untuk input suara!",
            "• `.ai voices` untuk lihat daftar suara yang tersedia.",
          ].join("\n"),
        },
        true,
        { quoted: message },
      );
      return;
    }

    const erzyshSession = await ErzyshAuth.getSessionForMessage(message);

    try {
      const result = await runAiMcpAgent(prompt, {
        profile,
        allowWrite,
        useLive,
        audioOutput,
        voiceName,
        model: modelOverride,
        audioInput,
        erzyshSession,
      });

      if (result.audioBuffer) {
        await Messages.send(
          chat.id,
          {
            audio: result.audioBuffer,
            mimetype: "audio/ogg; codecs=opus",
            ptt: true,
          },
          true,
          { quoted: message },
        );
      }

      const modeTag =
        result.mode === "live"
          ? `Live API • ${result.model}${result.voiceName ? ` (${result.voiceName})` : ""}`
          : result.model;
      const toolsTag =
        result.toolsUsed.length > 0
          ? `🔧 ${[...new Set(result.toolsUsed)].map((t) => `\`${t}\``).join(", ")} | `
          : "";

      // Send text reply (or transcript + metadata when audio was sent)
      const bodyText = result.audioBuffer
        ? `🎙️ *Transkrip:*\n${result.text}\n\n_${toolsTag}${modeTag}_`
        : `${result.text}\n\n_${toolsTag}${modeTag}_`;

      await Messages.send(
        chat.id,
        { text: truncateForWhatsApp(bodyText) },
        true,
        { quoted: message },
      );

      for (const imgUrl of result.imageUrls.slice(0, 2)) {
        try {
          const imgRes = await fetch(imgUrl, {
            signal: AbortSignal.timeout(15_000),
          });
          if (imgRes.ok) {
            const buf = Buffer.from(await imgRes.arrayBuffer());
            await Messages.send(
              chat.id,
              { image: buf, caption: "📸 Lampiran dari MCP" },
              true,
              { quoted: message },
            );
          }
        } catch {
          // Ignore individual image download errors
        }
      }
    } catch (err) {
      await Messages.send(
        chat.id,
        {
          text: `❌ *AI Agent Error:*\n${err instanceof Error ? err.message : String(err)}`,
        },
        true,
        { quoted: message },
      );
    }
  },
} as MessageCommands;

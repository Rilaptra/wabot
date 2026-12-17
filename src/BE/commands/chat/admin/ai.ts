import {
  downloadMediaMessage,
  extractMessageContent,
  type proto,
  type WAMessage,
} from "@whiskeysockets/baileys";
import type { MessageCommands } from "../../../../lib/types";
import {
  type AiMediaInput,
  type AiMediaKind,
  type AiProgressEvent,
  DEFAULT_VOICE,
  PRESET_VOICES,
  runAiMcpAgent,
} from "../../../services/ai-agent";

const HEARTBEAT_INTERVAL_MS = 12_000;
const MIN_EVENT_UPDATE_GAP_MS = 6_000;
const MAX_EDITS_PER_MESSAGE = 6;

function describeToolIndonesian(toolName: string): string {
  const map: Record<string, string> = {
    list_devices: "Mengecek perangkat online",
    system_info: "Mengambil info hardware perangkat",
    list_dir: "Membuka daftar isi folder",
    search_files: "Mencari file di perangkat",
    grep_search: "Mencari teks di dalam file",
    read_file: "Membaca isi file",
    write_file: "Menulis file ke perangkat",
    edit_file: "Mengedit file di perangkat",
    run_command: "Menjalankan perintah shell",
    capture_screen: "Mengambil screenshot layar",
    compress_and_share: "Mengompres & mengunggah file",
    send_device_notification: "Mengirim notifikasi ke perangkat",
    erzysh_academic_overview: "Mengambil ringkasan akademik Erzysh",
    erzysh_academic_data: "Membaca data akademik Erzysh",
    erzysh_list_tugas: "Mengambil daftar tugas Erzysh",
    erzysh_create_tugas: "Membuat tugas baru di Erzysh",
    erzysh_update_tugas: "Memperbarui tugas Erzysh",
    erzysh_list_custom_schedules: "Mengecek jadwal tambahan",
    erzysh_create_custom_schedule: "Membuat jadwal tambahan",
    erzysh_update_custom_schedule: "Memperbarui jadwal tambahan",
    erzysh_list_notes: "Membuka catatan Smart Notebook",
    erzysh_create_note: "Membuat catatan baru",
    erzysh_update_note: "Memperbarui catatan",
    erzysh_utilities: "Menjalankan utilitas Erzysh",
    erzysh_wabot_status: "Mengecek status cluster Wabot",
    word_get_context: "Membaca dokumen Word aktif",
    word_insert_text: "Menulis ke dokumen Word",
    word_run_macro: "Menjalankan macro Word",
  };
  return map[toolName] || `Menjalankan \`${toolName}\``;
}

function formatElapsed(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000));
  if (sec < 60) return `${sec} dtk`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m} mnt ${s} dtk`;
}
import { ErzyshAuth } from "../../../services/erzysh-auth";
import {
  type McpProfile,
  normalizeMcpProfile,
  truncateForWhatsApp,
} from "../../../services/mcp-client";
import { Messages } from "../../../services/message-store";

function normalizeMimeType(
  mime: string | null | undefined,
  fallback: string,
): string {
  const cleaned = (mime || "").split(";")[0]?.trim().toLowerCase();
  return cleaned || fallback;
}

function classifyDocumentMime(mime: string): AiMediaKind | null {
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("audio/")) return "audio";
  if (
    mime === "application/pdf" ||
    mime.startsWith("text/") ||
    mime === "application/json" ||
    mime === "application/xml"
  ) {
    return "document";
  }
  return null;
}

function findContextInfo(
  content: proto.IMessage | null | undefined,
): proto.IContextInfo | undefined {
  if (!content) return undefined;
  for (const val of Object.values(content)) {
    if (val && typeof val === "object" && "contextInfo" in val) {
      const ctx = (val as { contextInfo?: proto.IContextInfo }).contextInfo;
      if (ctx) return ctx;
    }
  }
  return undefined;
}

async function extractMediaFromSingleContent(
  content: proto.IMessage | null | undefined,
  targetMsg: WAMessage,
): Promise<AiMediaInput | undefined> {
  if (!content) return undefined;

  if (content.imageMessage) {
    const buf = (await downloadMediaMessage(targetMsg, "buffer", {})) as Buffer;
    if (buf?.length) {
      return {
        buffer: buf,
        mimeType: normalizeMimeType(
          content.imageMessage.mimetype,
          "image/jpeg",
        ),
        kind: "image",
      };
    }
  }

  if (content.videoMessage) {
    const buf = (await downloadMediaMessage(targetMsg, "buffer", {})) as Buffer;
    if (buf?.length) {
      return {
        buffer: buf,
        mimeType: normalizeMimeType(content.videoMessage.mimetype, "video/mp4"),
        kind: "video",
      };
    }
  }

  if (content.audioMessage) {
    const buf = (await downloadMediaMessage(targetMsg, "buffer", {})) as Buffer;
    if (buf?.length) {
      return {
        buffer: buf,
        mimeType: normalizeMimeType(content.audioMessage.mimetype, "audio/ogg"),
        kind: "audio",
      };
    }
  }

  if (content.stickerMessage) {
    const buf = (await downloadMediaMessage(targetMsg, "buffer", {})) as Buffer;
    if (buf?.length) {
      return {
        buffer: buf,
        mimeType: normalizeMimeType(
          content.stickerMessage.mimetype,
          "image/webp",
        ),
        kind: "image",
      };
    }
  }

  if (content.documentMessage) {
    const mime = normalizeMimeType(
      content.documentMessage.mimetype,
      "application/octet-stream",
    );
    const kind = classifyDocumentMime(mime);
    if (!kind) return undefined;

    const buf = (await downloadMediaMessage(targetMsg, "buffer", {})) as Buffer;
    if (buf?.length) {
      return {
        buffer: buf,
        mimeType: mime,
        kind,
        fileName: content.documentMessage.fileName || undefined,
      };
    }
  }

  return undefined;
}

async function extractMediaInputsFromMessage(
  message: WAMessage,
  chatId: string,
): Promise<AiMediaInput[]> {
  const results: AiMediaInput[] = [];
  const directContent = extractMessageContent(message.message);

  try {
    const directMedia = await extractMediaFromSingleContent(
      directContent,
      message,
    );
    if (directMedia) results.push(directMedia);
  } catch {
    // ignore if direct media is not downloadable
  }

  const ctx =
    findContextInfo(directContent) || findContextInfo(message.message);
  const quoted = ctx?.quotedMessage;
  if (!quoted) return results;

  const quotedContent = extractMessageContent(quoted);
  const stanzaId = ctx?.stanzaId;
  const stored = stanzaId ? await Messages.get(stanzaId) : undefined;
  const targetMsg: WAMessage =
    stored ||
    ({
      key: {
        remoteJid: chatId,
        id: stanzaId || "quoted-media",
        fromMe: false,
      },
      message: quoted,
    } as WAMessage);

  try {
    const quotedMedia = await extractMediaFromSingleContent(
      quotedContent,
      targetMsg,
    );
    if (quotedMedia) results.push(quotedMedia);
  } catch {
    // ignore if quoted media is not downloadable
  }

  return results;
}

export default {
  name: "ai",
  description:
    "Asisten AI Gemini (REST & Live API gemini-4-live) dengan MCP tool calling, input multimedia (gambar, video, audio/VN, dokumen), & output suara (Voice Note).",
  aliases: ["ask", "agent", "gemini", "say", "speak"],
  category: ["chat", "group"],
  isAdminCommand: true,
  usage:
    "ai [--live] [--audio|--vn] [--voice=<Nama>] [--model=<id>] [--profile=<nama>] [--max-steps=<N>] [--allow-write] <perintah | voices>",

  async execute(message, args, chat) {
    const directContent = extractMessageContent(message.message);
    const rawText = (
      directContent?.conversation ||
      directContent?.extendedTextMessage?.text ||
      directContent?.imageMessage?.caption ||
      directContent?.videoMessage?.caption ||
      directContent?.documentMessage?.caption ||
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
    let think = false;
    let audioOutput = invoked === "say" || invoked === "speak";
    let voiceName: string | undefined;
    let modelOverride: string | undefined;
    let maxStepsOverride: number | undefined;
    const promptParts: string[] = [];

    for (const arg of args) {
      if (arg === "--allow-write" || arg === "--write") {
        allowWrite = true;
      } else if (arg === "--live") {
        useLive = true;
      } else if (arg === "--think") {
        think = true;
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
      } else if (arg.startsWith("--max-steps=") || arg.startsWith("--steps=")) {
        const rawNum = Number(arg.split("=")[1]);
        if (Number.isFinite(rawNum) && rawNum >= 1) {
          maxStepsOverride = Math.min(25, Math.floor(rawNum));
        }
      } else {
        promptParts.push(arg);
      }
    }

    const mediaInputs = await extractMediaInputsFromMessage(message, chat.id);

    // Extract quoted text when replying to a text/caption message
    const rootContent = extractMessageContent(message.message);
    const rootCtx = rootContent
      ? rootContent.extendedTextMessage?.contextInfo ||
        rootContent.imageMessage?.contextInfo ||
        rootContent.videoMessage?.contextInfo ||
        rootContent.documentMessage?.contextInfo
      : undefined;
    const quotedContent = rootCtx?.quotedMessage
      ? extractMessageContent(rootCtx.quotedMessage)
      : undefined;
    const quotedText =
      quotedContent?.conversation ||
      quotedContent?.extendedTextMessage?.text ||
      quotedContent?.imageMessage?.caption ||
      quotedContent?.videoMessage?.caption ||
      quotedContent?.documentMessage?.caption ||
      "";
    const rawPrompt = promptParts.join(" ").trim();
    const prompt = quotedText.trim()
      ? `[Quoted message]: ${quotedText.trim()}\n\n${rawPrompt}`.trim()
      : rawPrompt;
    if (!prompt && mediaInputs.length === 0) {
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
            "• `.ai --max-steps=20 cari & rangkum file laporan di PC` _(multi-step MCP)_",
            "• `.say Halo, ini suara dari Gemini 4 Live!`",
            "• Kirim/reply gambar, video, VN, stiker, atau PDF dengan `.ai` / `.say`!",
            "• `.ai voices` untuk lihat daftar suara yang tersedia.",
          ].join("\n"),
        },
        true,
        { quoted: message },
      );
      return;
    }

    const erzyshSession = await ErzyshAuth.getSessionForMessage(message);

    // Live progress reporter: edit 1 pesan status setiap ~6 detik (fallback ke pesan baru jika edit gagal / >12x edit)
    const startedAt = Date.now();
    let currentStep = 0;
    let maxStepsDisplay = maxStepsOverride ?? 15;
    let currentStatusLine = "Menyiapkan permintaan...";
    const completedLog: string[] = [];
    let statusMsg: WAMessage | undefined;
    let editCount = 0;
    let lastPushAt = 0;
    let lastRenderedText = "";
    let finished = false;
    let activePush: Promise<void> = Promise.resolve();

    const buildStatusText = (): string => {
      const elapsed = formatElapsed(Date.now() - startedAt);
      const stepLabel =
        currentStep > 0 ? ` • langkah ${currentStep}/${maxStepsDisplay}` : "";
      const lines = [
        `🤖 *AI Agent sedang bekerja...* _(${elapsed}${stepLabel})_`,
        `🔄 ${currentStatusLine}`,
      ];
      if (completedLog.length > 0) {
        lines.push("", "*Riwayat langkah:*");
        for (const item of completedLog.slice(-4)) {
          lines.push(item);
        }
      }
      return lines.join("\n");
    };

    const pushStatusUpdate = async (isHeartbeat: boolean): Promise<void> => {
      if (finished) return;
      const now = Date.now();
      if (!isHeartbeat && now - lastPushAt < MIN_EVENT_UPDATE_GAP_MS) return;

      const text = buildStatusText();
      if (text === lastRenderedText) return;

      lastPushAt = now;
      lastRenderedText = text;

      try {
        if (statusMsg?.key && editCount >= MAX_EDITS_PER_MESSAGE) {
          return;
        }
        if (statusMsg?.key) {
          await Messages.send(chat.id, { text, edit: statusMsg.key });
          editCount++;
        } else {
          statusMsg = await Messages.send(chat.id, { text }, true, {
            quoted: message,
          });
          editCount = 0;
        }
      } catch {
        // Abaikan error sementara agar tidak menghentikan agent atau memicu spam pesan baru
      }
    };

    const enqueueStatusUpdate = (isHeartbeat: boolean) => {
      activePush = activePush
        .then(() => pushStatusUpdate(isHeartbeat))
        .catch(() => {});
    };

    try {
      statusMsg = await Messages.send(
        chat.id,
        { text: buildStatusText() },
        true,
        { quoted: message },
      );
      lastPushAt = Date.now();
      lastRenderedText = buildStatusText();
    } catch {
      // Tetap lanjut jalankan AI meski pesan status awal gagal dikirim
    }

    const heartbeat = setInterval(() => {
      enqueueStatusUpdate(true);
    }, HEARTBEAT_INTERVAL_MS);

    const handleProgress = (ev: AiProgressEvent) => {
      currentStep = ev.step;
      maxStepsDisplay = ev.maxSteps;
      if (ev.phase === "tool_start" && ev.toolName) {
        const label = describeToolIndonesian(ev.toolName);
        const argSuffix = ev.toolArgsPreview
          ? ` (\`${ev.toolArgsPreview}\`)`
          : "";
        currentStatusLine = `${label}${argSuffix}...`;
        enqueueStatusUpdate(false);
      } else if (ev.phase === "tool_done" && ev.toolName) {
        const icon = ev.toolOk === false ? "⚠️" : "✅";
        const label = describeToolIndonesian(ev.toolName);
        completedLog.push(`${icon} ${label} (\`${ev.toolName}\`)`);
        currentStatusLine = "Menganalisis hasil tool...";
        enqueueStatusUpdate(false);
      } else if (ev.detail) {
        currentStatusLine = ev.detail;
        enqueueStatusUpdate(false);
      }
    };

    const deliverFinalText = async (finalText: string) => {
      const clipped = truncateForWhatsApp(finalText);
      if (statusMsg?.key) {
        try {
          await Messages.send(chat.id, { text: clipped, edit: statusMsg.key });
          return;
        } catch {
          // Fallback kirim pesan baru jika edit gagal
        }
      }
      await Messages.send(chat.id, { text: clipped }, true, {
        quoted: message,
      });
    };

    try {
      const result = await runAiMcpAgent(prompt, {
        profile,
        allowWrite,
        maxSteps: maxStepsOverride,
        useLive,
        think,
        audioOutput,
        voiceName,
        model: modelOverride,
        mediaInputs,
        erzyshSession,
        onProgress: handleProgress,
      });

      finished = true;
      clearInterval(heartbeat);
      await activePush;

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
      const stepsTag =
        result.stepsTaken && result.stepsTaken > 1
          ? `${result.stepsTaken} langkah • `
          : "";
      const elapsedTag = `${formatElapsed(Date.now() - startedAt)}`;
      const toolsTag =
        result.toolsUsed.length > 0
          ? `🔧 ${[...new Set(result.toolsUsed)].map((t) => `\`${t}\``).join(", ")} | `
          : "";

      // Edit pesan status menjadi jawaban akhir (atau transkrip saat ada Voice Note)
      const bodyText = result.audioBuffer
        ? `🎙️ *Transkrip:*\n${result.text}\n\n_${toolsTag}${stepsTag}${elapsedTag} • ${modeTag}_`
        : `${result.text}\n\n_${toolsTag}${stepsTag}${elapsedTag} • ${modeTag}_`;

      await deliverFinalText(bodyText);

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
      finished = true;
      clearInterval(heartbeat);
      await activePush;

      await deliverFinalText(
        `❌ *AI Agent Error:*\n${err instanceof Error ? err.message : String(err)}`,
      );
    }
  },
} as MessageCommands;

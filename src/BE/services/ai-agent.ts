import { mkdirSync, readdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { generateLog } from "../utils/logger";
import type { ErzyshSession } from "./erzysh-auth";
import { getFfmpegBin } from "./ffmpeg-manager";
import {
  callMcpTool,
  DANGEROUS_MCP_TOOLS,
  type GeminiFunctionDeclaration,
  getGeminiToolDeclarations,
  getMcpConfig,
  type McpProfile,
} from "./mcp-client";
import { hasAudioStream } from "./media";
import {
  getGeminiKeys,
  iterateLiveCandidates,
  reportFailure,
  reportSuccess,
  runDecision,
} from "./gemini-router";

/**
 * Tool Erzysh yang membutuhkan sesi akun login (tidak boleh guest / mcp-hub).
 */
const ERZYSH_ACCOUNT_TOOLS = new Set<string>([
  "erzysh_create_custom_schedule",
  "erzysh_update_custom_schedule",
  "erzysh_delete_custom_schedule",
  "erzysh_list_custom_schedules",
  "erzysh_create_note",
  "erzysh_update_note",
  "erzysh_delete_note",
  "erzysh_list_notes",
  "erzysh_create_tugas",
  "erzysh_update_tugas",
  "erzysh_delete_tugas",
  "erzysh_manage_task_completions",
  "erzysh_users_profile",
  "erzysh_manage_places",
]);

function detectSmartProfile(
  prompt: string,
  hasAudioInput: boolean,
): McpProfile | "none" {
  // Jika input berupa audio/VN tanpa teks, pakai profile ringkas 'desktop' + 'academic' via 'all'
  if (hasAudioInput && !prompt.trim()) return "all";
  const p = prompt.toLowerCase();

  const wantsDevice =
    /\b(device|pc|laptop|komputer|hp|android|ghost|file|folder|dir|ambil|download|kirim file|screen|screenshot|layar|cmd|shell|command|ram|baterai|battery|word|dokumen|cari file|baca file|notif|notifikasi)\b/i.test(
      p,
    );
  const wantsAcademic =
    /\b(erzysh|jadwal|kuliah|tugas|uas|ujian|khs|ipk|sks|matkul|dosen|kalender|note|notes|catatan|notebook|kuota|xl|deploy|vercel|profil|profile|akun|wabot|cluster|reminder|pengingat|db|discord)\b/i.test(
      p,
    );

  if (wantsDevice && wantsAcademic) return "all";
  if (wantsDevice) return "desktop";
  if (wantsAcademic) return "academic";
  return "none";
}

async function detectSmartProfileWithDecision(
  prompt: string,
  hasAudioInput: boolean,
): Promise<{ profile: McpProfile | "none"; needsThinking: boolean }> {
  if (!prompt.trim()) {
    return {
      profile: detectSmartProfile(prompt, hasAudioInput),
      needsThinking: false,
    };
  }
  try {
    const res = await runDecision({
      context: prompt,
      questions: [
        {
          id: "mcp_profile",
          type: "choice",
          choices: ["none", "desktop", "academic", "all"],
          prompt:
            "Which MCP tool profile is needed? desktop=local PC/files/android/shell, academic=erzysh/kuliah/tugas/notes/vercel, all=both, none=general chat.",
        },
        {
          id: "needs_thinking",
          type: "noul",
          prompt: "Does this require deep multi-step reasoning or coding?",
        },
      ],
    });
    const rawProf = String(res.answers.mcp_profile || "none");
    const profile: McpProfile | "none" =
      rawProf === "desktop" || rawProf === "academic" || rawProf === "all"
        ? rawProf
        : "none";
    const needsThinking =
      String(res.answers.needs_thinking).toLowerCase() === "yes";
    return { profile, needsThinking };
  } catch {
    return {
      profile: detectSmartProfile(prompt, hasAudioInput),
      needsThinking: false,
    };
  }
}

function prepareErzyshToolArgs(
  toolName: string,
  rawArgs: Record<string, unknown>,
  session: ErzyshSession | null | undefined,
): { blocked?: string; args: Record<string, unknown> } {
  if (!ERZYSH_ACCOUNT_TOOLS.has(toolName)) {
    return { args: rawArgs };
  }
  if (!session) {
    return {
      blocked:
        "Fitur akun Erzysh membutuhkan login (tidak bisa guest). Minta user login dulu lewat `.login <username> <password>` di DM.",
      args: rawArgs,
    };
  }
  return {
    args: {
      ...rawArgs,
      userId: session.userId,
    },
  };
}

export const DEFAULT_LIVE_MODEL = "gemini-4-live";
export const DEFAULT_VOICE = "Kore";

export const PRESET_VOICES: ReadonlyArray<{
  name: string;
  style: string;
}> = [
  { name: "Kore", style: "Tegas & jernih (default)" },
  { name: "Puck", style: "Ceria & energik" },
  { name: "Charon", style: "Informatif & tenang" },
  { name: "Fenrir", style: "Antusias & dalam" },
  { name: "Aoede", style: "Santai & hangat" },
  { name: "Leda", style: "Muda & natural" },
  { name: "Orus", style: "Tegas & berwibawa" },
  { name: "Zephyr", style: "Cerah & ramah" },
  { name: "Sulafat", style: "Hangat & bersahabat" },
  { name: "Autonoe", style: "Cerah & ekspresif" },
  { name: "Callirrhoe", style: "Santai & mengalir" },
  { name: "Enceladus", style: "Lembut & kalem" },
  { name: "Gacrux", style: "Dewasa & stabil" },
  { name: "Vindemiatrix", style: "Halus & sopan" },
];

interface GeminiPart {
  text?: string;
  inlineData?: {
    mimeType: string;
    data: string;
  };
  fileData?: {
    mimeType?: string;
    fileUri: string;
  };
  functionCall?: {
    id?: string;
    name: string;
    args?: Record<string, unknown>;
  };
  functionResponse?: {
    id?: string;
    name: string;
    response: Record<string, unknown>;
  };
}

interface GeminiContent {
  role: "user" | "model" | "function";
  parts: GeminiPart[];
}

interface GeminiGenerateResponse {
  candidates?: Array<{
    content?: {
      role?: string;
      parts?: GeminiPart[];
    };
    finishReason?: string;
  }>;
  error?: {
    code?: number;
    message?: string;
  };
}

export type AiMediaKind = "image" | "video" | "audio" | "document";

export interface AiMediaInput {
  buffer: Buffer;
  mimeType: string;
  kind: AiMediaKind;
  fileName?: string;
}

export interface AiAudioInput {
  buffer: Buffer;
  mimeType: string;
}

export interface AiProgressEvent {
  phase:
    | "init"
    | "loading_tools"
    | "thinking"
    | "tool_start"
    | "tool_done"
    | "audio_render"
    | "done";
  step: number;
  maxSteps: number;
  toolName?: string;
  toolArgsPreview?: string;
  toolOk?: boolean;
  detail?: string;
  toolsUsedCount: number;
}

export interface AiAgentOptions {
  profile?: McpProfile | "none";
  allowWrite?: boolean;
  maxSteps?: number;
  model?: string;
  useLive?: boolean;
  think?: boolean;
  audioOutput?: boolean;
  voiceName?: string;
  audioInput?: AiAudioInput;
  mediaInputs?: AiMediaInput[];
  erzyshSession?: ErzyshSession | null;
  onProgress?: (event: AiProgressEvent) => void;
}

export interface AiAgentResult {
  text: string;
  audioBuffer?: Buffer;
  voiceName?: string;
  toolsUsed: string[];
  imageUrls: string[];
  model: string;
  mode: "rest" | "live";
  stepsTaken?: number;
}

const DEFAULT_MAX_STEPS = 15;
const MAX_ALLOWED_STEPS = 25;

function emitProgress(
  cb: ((event: AiProgressEvent) => void) | undefined,
  event: AiProgressEvent,
): void {
  if (!cb) return;
  try {
    cb(event);
  } catch {
    // Ignore listener errors so progress reporting never breaks agent execution
  }
}

function summarizeToolArgs(args?: Record<string, unknown>): string {
  if (!args || typeof args !== "object") return "";
  const priorityKeys = [
    "path",
    "command",
    "query",
    "pattern",
    "search",
    "dataset",
    "action",
    "title",
    "judul",
    "device_id",
    "url",
    "file",
  ];
  for (const key of priorityKeys) {
    const val = args[key];
    if (typeof val === "string" && val.trim()) {
      const clean = val.trim().replace(/\s+/g, " ");
      return clean.length > 42 ? `${clean.slice(0, 39)}...` : clean;
    }
  }
  for (const [key, val] of Object.entries(args)) {
    if (key === "userId" || key === "password" || key === "content") continue;
    if (typeof val === "string" && val.trim()) {
      const clean = val.trim().replace(/\s+/g, " ");
      return clean.length > 42 ? `${clean.slice(0, 39)}...` : clean;
    }
    if (typeof val === "number" || typeof val === "boolean") {
      return `${key}=${String(val)}`;
    }
  }
  return "";
}

function getToolCallSignature(
  name: string,
  args?: Record<string, unknown>,
): string {
  try {
    return `${name}:${JSON.stringify(args || {})}`;
  } catch {
    return name;
  }
}

export function isLiveApiModel(model: string): boolean {
  const m = model.toLowerCase();
  return (
    m.includes("-live") || m.includes("native-audio") || m.includes("live-api")
  );
}

function getJakartaTimeString(): string {
  try {
    return new Intl.DateTimeFormat("id-ID", {
      timeZone: "Asia/Jakarta",
      dateStyle: "full",
      timeStyle: "short",
    }).format(new Date());
  } catch {
    return new Date().toISOString();
  }
}

/**
 * Convert any WhatsApp audio buffer (OGG/MP3/M4A/MP4) to 16kHz mono 16-bit LE PCM
 * for Gemini Live API input.
 */
async function convertAudioToPcm16k(inputBuf: Buffer): Promise<Buffer> {
  const ffmpegBin = await getFfmpegBin();
  const args = [ffmpegBin, "-y", "-v", "error", "-i", "pipe:0"];
  // Apply silenceremove for long audio (>15s approx) to save 65K TPM
  if (inputBuf.length > 240_000) {
    args.push(
      "-af",
      "silenceremove=start_periods=1:stop_periods=-1:stop_duration=0.5:stop_threshold=-45dB",
    );
  }
  args.push(
    "-f",
    "s16le",
    "-acodec",
    "pcm_s16le",
    "-ar",
    "16000",
    "-ac",
    "1",
    "pipe:1",
  );
  const proc = Bun.spawn(args, {
    stdin: new Uint8Array(inputBuf),
    stdout: "pipe",
    stderr: "pipe",
  });

  const [outBuf, errText, code] = await Promise.all([
    new Response(proc.stdout).arrayBuffer(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);

  if (code !== 0 || outBuf.byteLength === 0) {
    throw new Error(
      `Gagal mengonversi audio input ke PCM 16kHz: ${errText.slice(0, 160) || `exit ${code}`}`,
    );
  }
  return Buffer.from(outBuf);
}

/**
 * Convert Gemini Live API output PCM (24kHz mono 16-bit LE) to WhatsApp Voice Note (OGG Opus).
 */
async function convertPcmToOggOpus(
  pcmBuf: Buffer,
  sampleRate = 24000,
): Promise<Buffer> {
  const ffmpegBin = await getFfmpegBin();
  const proc = Bun.spawn(
    [
      ffmpegBin,
      "-y",
      "-v",
      "error",
      "-f",
      "s16le",
      "-ar",
      String(sampleRate),
      "-ac",
      "1",
      "-i",
      "pipe:0",
      "-c:a",
      "libopus",
      "-b:a",
      "32k",
      "-ar",
      "48000",
      "-ac",
      "1",
      "-f",
      "ogg",
      "pipe:1",
    ],
    {
      stdin: new Uint8Array(pcmBuf),
      stdout: "pipe",
      stderr: "pipe",
    },
  );

  const [outBuf, errText, code] = await Promise.all([
    new Response(proc.stdout).arrayBuffer(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);

  if (code !== 0 || outBuf.byteLength === 0) {
    throw new Error(
      `Gagal mengonversi audio output ke OGG Opus: ${errText.slice(0, 160) || `exit ${code}`}`,
    );
  }
  return Buffer.from(outBuf);
}

const MAX_INLINE_MEDIA_BYTES = 15 * 1024 * 1024; // 15 MB raw (~20 MB base64)

/**
 * Convert an image (e.g. WebP sticker, HEIC, GIF) to a single JPEG frame for Live API.
 */
async function convertImageToJpeg(inputBuf: Buffer): Promise<Buffer> {
  const id = crypto.randomUUID().slice(0, 10);
  const inputPath = path.join(os.tmpdir(), `wabot-ai-img-${id}.bin`);
  await Bun.write(inputPath, inputBuf);
  try {
    const ffmpegBin = await getFfmpegBin();
    const proc = Bun.spawn(
      [
        ffmpegBin,
        "-y",
        "-v",
        "error",
        "-i",
        inputPath,
        "-vframes",
        "1",
        "-vf",
        "scale='min(1280,iw)':-1",
        "-f",
        "image2",
        "-c:v",
        "mjpeg",
        "-q:v",
        "3",
        "pipe:1",
      ],
      { stdout: "pipe", stderr: "pipe" },
    );
    const [outBuf, errText, code] = await Promise.all([
      new Response(proc.stdout).arrayBuffer(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    if (code !== 0 || outBuf.byteLength === 0) {
      throw new Error(
        `Gagal mengonversi gambar ke JPEG: ${errText.slice(0, 160) || `exit ${code}`}`,
      );
    }
    return Buffer.from(outBuf);
  } finally {
    rmSync(inputPath, { force: true });
  }
}

/**
 * Extract up to `maxFrames` JPEG keyframes from a video buffer for Gemini Live API.
 */
async function extractVideoFramesForLive(
  videoBuf: Buffer,
  maxFrames = 8,
): Promise<Buffer[]> {
  const id = crypto.randomUUID().slice(0, 10);
  const inputPath = path.join(os.tmpdir(), `wabot-ai-vid-${id}.mp4`);
  const framesDir = path.join(os.tmpdir(), `wabot-ai-frames-${id}`);
  mkdirSync(framesDir, { recursive: true });
  await Bun.write(inputPath, videoBuf);

  try {
    const ffmpegBin = await getFfmpegBin();
    const outPattern = path.join(framesDir, "frame-%03d.jpg");
    const proc = Bun.spawn(
      [
        ffmpegBin,
        "-y",
        "-v",
        "error",
        "-i",
        inputPath,
        "-vf",
        "fps=1,scale='min(768,iw)':-1",
        "-frames:v",
        String(maxFrames),
        "-q:v",
        "4",
        outPattern,
      ],
      { stdout: "pipe", stderr: "pipe" },
    );
    const [errText, code] = await Promise.all([
      new Response(proc.stderr).text(),
      proc.exited,
    ]);

    let files = readdirSync(framesDir)
      .filter((f) => f.endsWith(".jpg"))
      .sort();

    // Fallback for sub-1s videos/GIFs where fps=1 yields 0 frames
    if (files.length === 0) {
      const procSingle = Bun.spawn(
        [
          ffmpegBin,
          "-y",
          "-v",
          "error",
          "-i",
          inputPath,
          "-vframes",
          "1",
          "-vf",
          "scale='min(768,iw)':-1",
          "-q:v",
          "4",
          path.join(framesDir, "frame-001.jpg"),
        ],
        { stdout: "pipe", stderr: "pipe" },
      );
      await procSingle.exited;
      files = readdirSync(framesDir)
        .filter((f) => f.endsWith(".jpg"))
        .sort();
    }

    if (files.length === 0) {
      throw new Error(
        `Gagal mengekstrak frame video: ${errText.slice(0, 160) || `exit ${code}`}`,
      );
    }

    const buffers: Buffer[] = [];
    for (const file of files) {
      const ab = await Bun.file(path.join(framesDir, file)).arrayBuffer();
      buffers.push(Buffer.from(ab));
    }
    return buffers;
  } finally {
    rmSync(inputPath, { force: true });
    rmSync(framesDir, { recursive: true, force: true });
  }
}

/**
 * Upload media >15 MB to Gemini Files API so REST generateContent can reference it via fileData.
 */
async function uploadMediaToGeminiFilesApi(
  apiKey: string,
  media: AiMediaInput,
): Promise<{ fileUri: string; mimeType: string }> {
  const startUrl = `https://generativelanguage.googleapis.com/upload/v1beta/files?key=${encodeURIComponent(apiKey)}`;
  const displayName = media.fileName || `wabot-media-${Date.now()}`;

  const startRes = await fetch(startUrl, {
    method: "POST",
    headers: {
      "X-Goog-Upload-Protocol": "resumable",
      "X-Goog-Upload-Command": "start",
      "X-Goog-Upload-Header-Content-Length": String(media.buffer.length),
      "X-Goog-Upload-Header-Content-Type": media.mimeType,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ file: { display_name: displayName } }),
    signal: AbortSignal.timeout(30_000),
  });

  if (!startRes.ok) {
    throw new Error(
      `Gagal memulai upload Gemini Files API (${startRes.status}): ${await startRes.text()}`,
    );
  }

  const uploadUrl = startRes.headers.get("x-goog-upload-url");
  if (!uploadUrl) {
    throw new Error("Gemini Files API tidak mengembalikan x-goog-upload-url.");
  }

  const uploadRes = await fetch(uploadUrl, {
    method: "POST",
    headers: {
      "Content-Length": String(media.buffer.length),
      "X-Goog-Upload-Offset": "0",
      "X-Goog-Upload-Command": "upload, finalize",
    },
    body: new Uint8Array(media.buffer),
    signal: AbortSignal.timeout(120_000),
  });

  if (!uploadRes.ok) {
    throw new Error(
      `Gagal mengunggah media ke Gemini Files API (${uploadRes.status}): ${await uploadRes.text()}`,
    );
  }

  const uploaded = (await uploadRes.json()) as {
    file?: { name?: string; uri?: string; mimeType?: string; state?: string };
  };
  const fileName = uploaded.file?.name;
  let fileUri = uploaded.file?.uri;
  let state = uploaded.file?.state || "ACTIVE";

  // Videos often enter PROCESSING state briefly before becoming ACTIVE
  const deadline = Date.now() + 60_000;
  while (state === "PROCESSING" && fileName && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 2_000));
    const checkRes = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/${fileName}?key=${encodeURIComponent(apiKey)}`,
      { signal: AbortSignal.timeout(15_000) },
    );
    if (checkRes.ok) {
      const checkData = (await checkRes.json()) as {
        uri?: string;
        state?: string;
      };
      state = checkData.state || state;
      if (checkData.uri) fileUri = checkData.uri;
    }
  }

  if (state === "FAILED") {
    throw new Error("Gemini Files API gagal memproses file media.");
  }
  if (!fileUri) {
    throw new Error("Gemini Files API tidak mengembalikan file URI.");
  }

  return {
    fileUri,
    mimeType: uploaded.file?.mimeType || media.mimeType,
  };
}

function buildDefaultMediaPrompt(mediaList: AiMediaInput[]): string {
  if (mediaList.length === 0) return "";
  const kinds = new Set(mediaList.map((m) => m.kind));
  if (kinds.size === 1) {
    const only = mediaList[0].kind;
    if (only === "audio") {
      return "Dengarkan audio ini lalu tanggapi atau jalankan perintah di dalamnya.";
    }
    if (only === "image") {
      return "Analisis dan jelaskan gambar ini secara ringkas dan jelas.";
    }
    if (only === "video") {
      return "Analisis dan jelaskan isi video ini (termasuk audio/ucapan jika ada) secara ringkas dan jelas.";
    }
    return "Baca dan rangkum isi dokumen ini secara ringkas dan jelas.";
  }
  return "Analisis semua media yang dilampirkan ini secara ringkas dan jelas.";
}

/**
 * Compact tool declarations for Live API to stay well under the 65K TPM free-tier cap.
 */
function compactDeclarationsForLive(
  declarations: GeminiFunctionDeclaration[],
): GeminiFunctionDeclaration[] {
  return declarations.map((fn) => {
    const desc = (fn.description || fn.name).slice(0, 120);
    const params = fn.parameters as
      | {
          type?: string;
          properties?: Record<string, Record<string, unknown>>;
          required?: string[];
        }
      | undefined;

    if (!params?.properties) {
      return { name: fn.name, description: desc, parameters: params };
    }

    const compactProps: Record<string, Record<string, unknown>> = {};
    for (const [k, v] of Object.entries(params.properties)) {
      compactProps[k] = {
        ...v,
        ...(typeof v.description === "string"
          ? { description: v.description.slice(0, 80) }
          : {}),
      };
    }

    return {
      name: fn.name,
      description: desc,
      parameters: {
        type: params.type || "OBJECT",
        properties: compactProps,
        ...(params.required ? { required: params.required } : {}),
      },
    };
  });
}

async function decodeWsPayload(data: unknown): Promise<string> {
  if (typeof data === "string") return data;
  if (data instanceof Blob) return await data.text();
  if (data instanceof ArrayBuffer) {
    return Buffer.from(data).toString("utf8");
  }
  if (ArrayBuffer.isView(data)) {
    return Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString(
      "utf8",
    );
  }
  return String(data ?? "");
}

async function runLiveApiSession(params: {
  apiKey: string;
  model: string;
  userPrompt: string;
  systemInstruction: string;
  functionDeclarations: GeminiFunctionDeclaration[];
  profile: McpProfile;
  allowWrite: boolean;
  audioOutput: boolean;
  voiceName: string;
  mediaInputs: AiMediaInput[];
  maxSteps: number;
  erzyshSession?: ErzyshSession | null;
  onProgress?: (event: AiProgressEvent) => void;
}): Promise<AiAgentResult> {
  const {
    apiKey,
    model,
    userPrompt,
    systemInstruction,
    functionDeclarations,
    profile,
    allowWrite,
    audioOutput,
    voiceName,
    mediaInputs,
    maxSteps,
    erzyshSession,
    onProgress,
  } = params;

  const liveMediaParts: GeminiPart[] = [];
  let hasAudioInputForLive = false;

  if (mediaInputs.length > 0) {
    emitProgress(onProgress, {
      phase: "init",
      step: 0,
      maxSteps,
      detail: "Menyiapkan media input untuk Gemini Live API...",
      toolsUsedCount: 0,
    });
  }

  for (const item of mediaInputs) {
    if (item.kind === "audio") {
      const pcm = await convertAudioToPcm16k(item.buffer);
      hasAudioInputForLive = true;
      liveMediaParts.push({
        inlineData: {
          mimeType: "audio/pcm;rate=16000",
          data: pcm.toString("base64"),
        },
      });
    } else if (item.kind === "image") {
      const mime = item.mimeType.toLowerCase();
      if (mime === "image/jpeg" || mime === "image/png") {
        liveMediaParts.push({
          inlineData: {
            mimeType: mime,
            data: item.buffer.toString("base64"),
          },
        });
      } else {
        const jpegBuf = await convertImageToJpeg(item.buffer);
        liveMediaParts.push({
          inlineData: {
            mimeType: "image/jpeg",
            data: jpegBuf.toString("base64"),
          },
        });
      }
    } else if (item.kind === "video") {
      const frames = await extractVideoFramesForLive(item.buffer, 8);
      for (const frame of frames) {
        liveMediaParts.push({
          inlineData: {
            mimeType: "image/jpeg",
            data: frame.toString("base64"),
          },
        });
      }
      if (await hasAudioStream(item.buffer)) {
        try {
          const videoPcm = await convertAudioToPcm16k(item.buffer);
          hasAudioInputForLive = true;
          liveMediaParts.push({
            inlineData: {
              mimeType: "audio/pcm;rate=16000",
              data: videoPcm.toString("base64"),
            },
          });
        } catch {
          // Ignore audio extraction failure on silent/corrupt audio track
        }
      }
    } else if (item.kind === "document") {
      const mime = item.mimeType.toLowerCase();
      if (
        mime.startsWith("text/") ||
        mime === "application/json" ||
        mime === "application/xml"
      ) {
        const textBody = item.buffer.toString("utf8").slice(0, 24_000);
        liveMediaParts.push({
          text: `[Lampiran dokumen${item.fileName ? `: ${item.fileName}` : ""}]\n${textBody}`,
        });
      } else {
        throw new Error(
          "Dokumen biner (seperti PDF) belum didukung di mode Live API (--live / --audio / .say). Gunakan .ai tanpa flag audio/live.",
        );
      }
    }
  }

  const wsUrl = `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${encodeURIComponent(apiKey)}`;
  const modelResource = model.startsWith("models/") ? model : `models/${model}`;
  const compactTools = compactDeclarationsForLive(functionDeclarations);

  const toolsUsed: string[] = [];
  const imageUrls: string[] = [];
  const textChunks: string[] = [];
  const transcriptChunks: string[] = [];
  const audioPcmChunks: Buffer[] = [];
  let outputSampleRate = 24000;
  let toolRounds = 0;
  let lastCallSig = "";
  let repeatCallCount = 0;

  emitProgress(onProgress, {
    phase: "init",
    step: 0,
    maxSteps,
    detail: `Menghubungkan ke Gemini Live API (${model})...`,
    toolsUsedCount: 0,
  });

  await new Promise<void>((resolve, reject) => {
    let settled = false;
    let setupDone = false;
    let pendingToolCalls = 0;
    let timeoutId: ReturnType<typeof setTimeout>;

    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutId);
      try {
        if (
          ws.readyState === WebSocket.OPEN ||
          ws.readyState === WebSocket.CONNECTING
        ) {
          ws.close();
        }
      } catch {
        // ignore close error
      }
      if (err) reject(err);
      else resolve();
    };

    const resetTimeout = () => {
      clearTimeout(timeoutId);
      timeoutId = setTimeout(() => {
        finish(
          new Error(
            "Sesi Gemini Live API timeout (120 detik tanpa aktivitas).",
          ),
        );
      }, 120_000);
    };

    timeoutId = setTimeout(() => {
      finish(
        new Error("Sesi Gemini Live API timeout (120 detik tanpa aktivitas)."),
      );
    }, 120_000);

    const ws = new WebSocket(wsUrl);

    ws.onopen = () => {
      // Native audio Live models (gemini-4-live, gemini-3.8-live, gemini-2.5-flash-native-audio)
      // reject responseModalities: ["TEXT"] with WebSocket close code 1007.
      // Always request AUDIO + outputAudioTranscription; when audioOutput is false,
      // discard PCM chunks and return the clean text transcript to WhatsApp.
      const generationConfig: Record<string, unknown> = {
        responseModalities: ["AUDIO"],
        temperature: 0.4,
      };
      if (model === "gemini-3.8-live-extended-thinking") {
        generationConfig.thinkingConfig = { thinkingLevel: "LOW" };
      }

      if (audioOutput) {
        generationConfig.speechConfig = {
          voiceConfig: {
            prebuiltVoiceConfig: {
              voiceName,
            },
          },
        };
      }

      const setupPayload: Record<string, unknown> = {
        model: modelResource,
        generationConfig,
        systemInstruction: {
          parts: [{ text: systemInstruction }],
        },
        outputAudioTranscription: {},
        ...(hasAudioInputForLive ? { inputAudioTranscription: {} } : {}),
        ...(compactTools.length > 0
          ? { tools: [{ functionDeclarations: compactTools }] }
          : {}),
      };

      ws.send(JSON.stringify({ setup: setupPayload }));
    };

    ws.onerror = () => {
      finish(
        new Error(
          `Gagal terhubung ke WebSocket Gemini Live API (${model}). Pastikan GEMINI_API_KEY valid & model tersedia.`,
        ),
      );
    };

    ws.onclose = (ev) => {
      if (settled) return;
      if (!setupDone) {
        finish(
          new Error(
            `Koneksi Live API ditutup sebelum setup selesai (code ${ev.code}${ev.reason ? `: ${ev.reason}` : ""}).`,
          ),
        );
        return;
      }
      if (
        textChunks.length > 0 ||
        transcriptChunks.length > 0 ||
        audioPcmChunks.length > 0
      ) {
        finish();
      } else {
        finish(
          new Error(
            `Koneksi Live API ditutup tanpa respons (code ${ev.code}${ev.reason ? `: ${ev.reason}` : ""}).`,
          ),
        );
      }
    };

    ws.onmessage = async (event) => {
      if (settled) return;
      let msg: Record<string, unknown>;
      try {
        const raw = await decodeWsPayload(event.data);
        msg = JSON.parse(raw) as Record<string, unknown>;
      } catch {
        return;
      }

      if (msg.setupComplete && !setupDone) {
        setupDone = true;
        resetTimeout();
        emitProgress(onProgress, {
          phase: "thinking",
          step: 1,
          maxSteps,
          detail: "Menganalisis permintaan di Gemini Live API...",
          toolsUsedCount: toolsUsed.length,
        });
        const parts: GeminiPart[] = [...liveMediaParts];
        if (userPrompt.trim()) {
          parts.push({ text: userPrompt.trim() });
        } else if (mediaInputs.length > 0) {
          parts.push({
            text: buildDefaultMediaPrompt(mediaInputs),
          });
        }

        ws.send(
          JSON.stringify({
            clientContent: {
              turns: [{ role: "user", parts }],
              turnComplete: true,
            },
          }),
        );
        return;
      }

      const toolCall = msg.toolCall as
        | {
            functionCalls?: Array<{
              id?: string;
              name: string;
              args?: Record<string, unknown>;
            }>;
          }
        | undefined;

      if (toolCall?.functionCalls && toolCall.functionCalls.length > 0) {
        resetTimeout();
        toolRounds++;
        if (toolRounds > maxSteps) {
          finish();
          return;
        }
        pendingToolCalls++;
        try {
          const functionResponses: Array<{
            id?: string;
            name: string;
            response: Record<string, unknown>;
          }> = [];

          for (const fc of toolCall.functionCalls) {
            const argsPreview = summarizeToolArgs(fc.args);
            const sig = getToolCallSignature(fc.name, fc.args);
            if (sig === lastCallSig) {
              repeatCallCount++;
            } else {
              lastCallSig = sig;
              repeatCallCount = 1;
            }

            if (repeatCallCount >= 3) {
              functionResponses.push({
                ...(fc.id ? { id: fc.id } : {}),
                name: fc.name,
                response: {
                  ok: false,
                  error:
                    "Deteksi pengulangan tool yang sama 3x berturut-turut. Gunakan hasil yang sudah diperoleh atau lanjut ke langkah berbeda.",
                },
              });
              continue;
            }

            if (!allowWrite && DANGEROUS_MCP_TOOLS.has(fc.name)) {
              functionResponses.push({
                ...(fc.id ? { id: fc.id } : {}),
                name: fc.name,
                response: {
                  ok: false,
                  error:
                    "Tool diblokir pada mode read-only. Tambahkan flag --allow-write.",
                },
              });
              continue;
            }

            const prepared = prepareErzyshToolArgs(
              fc.name,
              fc.args || {},
              erzyshSession,
            );
            if (prepared.blocked) {
              functionResponses.push({
                ...(fc.id ? { id: fc.id } : {}),
                name: fc.name,
                response: { ok: false, error: prepared.blocked },
              });
              continue;
            }

            emitProgress(onProgress, {
              phase: "tool_start",
              step: toolRounds,
              maxSteps,
              toolName: fc.name,
              toolArgsPreview: argsPreview,
              toolsUsedCount: toolsUsed.length,
            });

            generateLog(
              { type: "info", system: "AiLive" },
              `Calling MCP tool: ${fc.name}`,
            );
            toolsUsed.push(fc.name);
            const res = await callMcpTool(fc.name, prepared.args, profile);
            resetTimeout();
            for (const u of res.imageUrls) {
              if (!imageUrls.includes(u)) imageUrls.push(u);
            }

            emitProgress(onProgress, {
              phase: "tool_done",
              step: toolRounds,
              maxSteps,
              toolName: fc.name,
              toolArgsPreview: argsPreview,
              toolOk: res.ok,
              toolsUsedCount: toolsUsed.length,
            });

            functionResponses.push({
              ...(fc.id ? { id: fc.id } : {}),
              name: fc.name,
              response: {
                ok: res.ok,
                result: res.text.slice(0, 4_500),
              },
            });
          }

          if (!settled && ws.readyState === WebSocket.OPEN) {
            emitProgress(onProgress, {
              phase: "thinking",
              step: Math.min(toolRounds + 1, maxSteps),
              maxSteps,
              detail:
                "Menganalisis hasil tool & menentukan langkah berikutnya...",
              toolsUsedCount: toolsUsed.length,
            });
            ws.send(
              JSON.stringify({
                toolResponse: { functionResponses },
              }),
            );
          }
        } finally {
          pendingToolCalls--;
        }
        return;
      }

      const serverContent = msg.serverContent as
        | {
            modelTurn?: { parts?: GeminiPart[] };
            outputTranscription?: { text?: string };
            turnComplete?: boolean;
          }
        | undefined;

      if (serverContent) {
        resetTimeout();
        if (serverContent.outputTranscription?.text) {
          transcriptChunks.push(serverContent.outputTranscription.text);
        }

        if (Array.isArray(serverContent.modelTurn?.parts)) {
          for (const part of serverContent.modelTurn.parts) {
            if (part.text && !(part as { thought?: boolean }).thought) {
              textChunks.push(part.text);
            }
            if (
              audioOutput &&
              part.inlineData?.data &&
              part.inlineData.mimeType?.startsWith("audio/")
            ) {
              const rateMatch = part.inlineData.mimeType.match(/rate=(\d+)/);
              if (rateMatch) {
                outputSampleRate = Number(rateMatch[1]) || 24000;
              }
              audioPcmChunks.push(Buffer.from(part.inlineData.data, "base64"));
            }
          }
        }

        if (serverContent.turnComplete && pendingToolCalls === 0) {
          finish();
        }
      }
    };
  });

  let audioBuffer: Buffer | undefined;
  if (audioOutput && audioPcmChunks.length > 0) {
    emitProgress(onProgress, {
      phase: "audio_render",
      step: Math.max(1, toolRounds),
      maxSteps,
      detail: "Mengonversi respons suara ke Voice Note...",
      toolsUsedCount: toolsUsed.length,
    });
    const combinedPcm = Buffer.concat(audioPcmChunks);
    audioBuffer = await convertPcmToOggOpus(combinedPcm, outputSampleRate);
  }

  const finalText = (
    transcriptChunks.join("").trim() ||
    textChunks.join("").trim() ||
    (audioBuffer
      ? "🎙️ Respons audio siap diputar."
      : "Tidak ada respons dari Gemini Live API.")
  ).trim();

  return {
    text: finalText,
    audioBuffer,
    voiceName: audioOutput ? voiceName : undefined,
    toolsUsed,
    imageUrls,
    model,
    mode: "live",
    stepsTaken: Math.max(1, toolRounds),
  };
}

export async function runAiMcpAgent(
  userPrompt: string,
  options: AiAgentOptions = {},
): Promise<AiAgentResult> {
  const keys = getGeminiKeys();
  const apiKey = keys[0]?.apiKey || "";
  if (!apiKey) {
    throw new Error(
      "GEMINI_API_KEY / GEMINI_API_KEYS belum diset. Atur lewat `.env set GEMINI_API_KEY <key>` (DM) atau halaman /wabot.",
    );
  }

  const audioOutput = Boolean(options.audioOutput || options.voiceName);
  const voiceName =
    options.voiceName?.trim() ||
    process.env.GEMINI_VOICE?.trim() ||
    DEFAULT_VOICE;

  const mediaInputs: AiMediaInput[] = [...(options.mediaInputs ?? [])];
  if (options.audioInput) {
    mediaInputs.push({
      buffer: options.audioInput.buffer,
      mimeType: options.audioInput.mimeType || "audio/ogg",
      kind: "audio",
    });
  }
  const hasAudioWithoutText =
    mediaInputs.some((m) => m.kind === "audio") && !userPrompt.trim();

  const hasUnsupportedLiveDoc = mediaInputs.some(
    (m) => m.kind === "document" || m.mimeType === "application/pdf",
  );

  const smartDecision = options.profile
    ? { profile: options.profile, needsThinking: false }
    : await detectSmartProfileWithDecision(userPrompt, hasAudioWithoutText);

  let model =
    options.model?.trim() ||
    process.env.GEMINI_MODEL?.trim() ||
    (options.think || smartDecision.needsThinking
      ? "gemini-3.8-live-extended-thinking"
      : DEFAULT_LIVE_MODEL);

  if ((options.useLive || audioOutput) && !isLiveApiModel(model)) {
    model = DEFAULT_LIVE_MODEL;
  }

  const useLiveTransport = isLiveApiModel(model) && !hasUnsupportedLiveDoc;
  const smartProfile = smartDecision.profile;
  const profile: McpProfile = smartProfile === "none" ? "all" : smartProfile;
  const allowWrite = Boolean(options.allowWrite);
  const maxSteps = Math.max(
    1,
    Math.min(MAX_ALLOWED_STEPS, options.maxSteps ?? DEFAULT_MAX_STEPS),
  );
  const erzyshSession = options.erzyshSession ?? null;
  const onProgress = options.onProgress;

  const mcpCfg = getMcpConfig();
  if (mcpCfg.configured && smartProfile !== "none") {
    emitProgress(onProgress, {
      phase: "loading_tools",
      step: 0,
      maxSteps,
      detail: `Memuat daftar tool MCP (${profile})...`,
      toolsUsedCount: 0,
    });
  }
  let functionDeclarations =
    mcpCfg.configured && smartProfile !== "none"
      ? compactDeclarationsForLive(await getGeminiToolDeclarations(profile))
      : [];

  if (!allowWrite) {
    functionDeclarations = functionDeclarations.filter(
      (fn) => !DANGEROUS_MCP_TOOLS.has(fn.name),
    );
  }

  const accountContext = erzyshSession
    ? `Akun Erzysh aktif: username="${erzyshSession.username}", userId="${erzyshSession.userId}", role=${erzyshSession.isAdmin ? "admin" : "user"}. Selalu gunakan userId ini untuk aksi akun Erzysh.`
    : "User BELUM login akun Erzysh. Jika user meminta aksi akun Erzysh (jadwal tambahan, catatan, tugas, profil), minta user login dulu lewat `.login <username> <password>` di DM.";

  const systemInstruction = [
    "Kamu asisten Erzysh di WhatsApp (Wabot v2 + Ghost Hub MCP).",
    `Waktu WIB: ${getJakartaTimeString()}.`,
    accountContext,
    audioOutput
      ? "Mode Voice Note: jawab natural Bahasa Indonesia tanpa simbol markdown."
      : "Jawab ringkas & rapi untuk WhatsApp (Bahasa Indonesia).",
    allowWrite
      ? "Mode --allow-write aktif."
      : "Mode read-only: jangan jalankan shell/write/delete; sarankan `--allow-write` jika perlu.",
    "Kamu dapat memanggil tool MCP berkali-kali secara berurutan (multi-step) sampai tugas benar-benar selesai; jangan berhenti di tengah jalan jika masih ada informasi atau aksi lanjutan yang dibutuhkan.",
    "Jangan mengarang data; laporkan apa adanya dari hasil tool.",
  ].join("\n");

  if (useLiveTransport) {
    const liveCandidates = iterateLiveCandidates(model);
    let lastLiveErr: unknown;
    for (const cand of liveCandidates) {
      try {
        const res = await runLiveApiSession({
          apiKey: cand.key.apiKey,
          model: cand.model,
          userPrompt,
          systemInstruction,
          functionDeclarations,
          profile,
          allowWrite,
          audioOutput,
          voiceName,
          mediaInputs,
          maxSteps,
          erzyshSession,
          onProgress,
        });
        reportSuccess(cand);
        return res;
      } catch (err) {
        lastLiveErr = err;
        const msg = err instanceof Error ? err.message : String(err);
        const codeMatch = msg.match(/code (\d{4})/);
        const wsCode = codeMatch ? Number(codeMatch[1]) : 1011;
        reportFailure(cand, { wsCode, message: msg });
      }
    }
    if (lastLiveErr) throw lastLiveErr;
  }

  // Standard REST generateContent transport
  const initialParts: GeminiPart[] = [];
  for (const item of mediaInputs) {
    if (item.buffer.length > MAX_INLINE_MEDIA_BYTES) {
      emitProgress(onProgress, {
        phase: "init",
        step: 0,
        maxSteps,
        detail: `Mengunggah media besar (${(item.buffer.length / (1024 * 1024)).toFixed(1)} MB) ke Gemini...`,
        toolsUsedCount: 0,
      });
      const uploaded = await uploadMediaToGeminiFilesApi(apiKey, item);
      initialParts.push({
        fileData: {
          mimeType: uploaded.mimeType,
          fileUri: uploaded.fileUri,
        },
      });
    } else {
      initialParts.push({
        inlineData: {
          mimeType: item.mimeType,
          data: item.buffer.toString("base64"),
        },
      });
    }
  }
  if (userPrompt.trim()) {
    initialParts.push({ text: userPrompt.trim() });
  } else if (mediaInputs.length > 0) {
    initialParts.push({
      text: buildDefaultMediaPrompt(mediaInputs),
    });
  }

  const contents: GeminiContent[] = [{ role: "user", parts: initialParts }];
  const toolsUsed: string[] = [];
  const imageUrls: string[] = [];
  let lastCallSig = "";
  let repeatCallCount = 0;

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  for (let step = 0; step < maxSteps; step++) {
    emitProgress(onProgress, {
      phase: "thinking",
      step: step + 1,
      maxSteps,
      detail:
        step === 0
          ? "Menganalisis permintaan..."
          : "Menganalisis hasil tool & menyusun langkah berikutnya...",
      toolsUsedCount: toolsUsed.length,
    });

    const body: Record<string, unknown> = {
      systemInstruction: { parts: [{ text: systemInstruction }] },
      contents,
      generationConfig: {
        temperature: 0.3,
        maxOutputTokens: 1536,
      },
    };

    if (functionDeclarations.length > 0) {
      body.tools = [{ functionDeclarations }];
    }

    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(45_000),
    });

    const data = (await res.json()) as GeminiGenerateResponse;
    if (!res.ok || data.error) {
      throw new Error(
        `Gemini API error (${data.error?.code ?? res.status}): ${data.error?.message ?? res.statusText}`,
      );
    }

    const candidateParts = data.candidates?.[0]?.content?.parts || [];
    const functionCalls = candidateParts.filter((p) => p.functionCall);

    if (functionCalls.length === 0) {
      const finalText = candidateParts
        .map((p) => p.text || "")
        .join("")
        .trim();
      emitProgress(onProgress, {
        phase: "done",
        step: step + 1,
        maxSteps,
        toolsUsedCount: toolsUsed.length,
      });
      return {
        text: finalText || "Tidak ada respons teks dari AI.",
        toolsUsed,
        imageUrls,
        model,
        mode: "rest",
        stepsTaken: step + 1,
      };
    }

    contents.push({ role: "model", parts: candidateParts });

    const responseParts: GeminiPart[] = [];
    for (const part of functionCalls) {
      const fc = part.functionCall!;
      const toolName = fc.name;
      const toolArgs = fc.args || {};
      const argsPreview = summarizeToolArgs(toolArgs);

      const sig = getToolCallSignature(toolName, toolArgs);
      if (sig === lastCallSig) {
        repeatCallCount++;
      } else {
        lastCallSig = sig;
        repeatCallCount = 1;
      }

      if (repeatCallCount >= 3) {
        responseParts.push({
          functionResponse: {
            name: toolName,
            response: {
              ok: false,
              error:
                "Deteksi pengulangan tool yang sama 3x berturut-turut. Gunakan data yang sudah ada atau selesaikan dengan ringkasan.",
            },
          },
        });
        continue;
      }

      if (!allowWrite && DANGEROUS_MCP_TOOLS.has(toolName)) {
        responseParts.push({
          functionResponse: {
            name: toolName,
            response: {
              ok: false,
              error:
                "Tool diblokir pada mode read-only. User perlu menambahkan flag --allow-write.",
            },
          },
        });
        continue;
      }

      const prepared = prepareErzyshToolArgs(toolName, toolArgs, erzyshSession);
      if (prepared.blocked) {
        responseParts.push({
          functionResponse: {
            name: toolName,
            response: { ok: false, error: prepared.blocked },
          },
        });
        continue;
      }

      emitProgress(onProgress, {
        phase: "tool_start",
        step: step + 1,
        maxSteps,
        toolName,
        toolArgsPreview: argsPreview,
        toolsUsedCount: toolsUsed.length,
      });

      generateLog(
        { type: "info", system: "AiAgent" },
        `Calling MCP tool: ${toolName}`,
      );
      toolsUsed.push(toolName);

      const toolResult = await callMcpTool(toolName, prepared.args, profile);
      for (const u of toolResult.imageUrls) {
        if (!imageUrls.includes(u)) imageUrls.push(u);
      }

      emitProgress(onProgress, {
        phase: "tool_done",
        step: step + 1,
        maxSteps,
        toolName,
        toolArgsPreview: argsPreview,
        toolOk: toolResult.ok,
        toolsUsedCount: toolsUsed.length,
      });

      responseParts.push({
        functionResponse: {
          name: toolName,
          response: {
            ok: toolResult.ok,
            result: toolResult.text.slice(0, 4_500),
          },
        },
      });
    }

    contents.push({ role: "function", parts: responseParts });
  }

  // Batas langkah tercapai: lakukan 1 panggilan akhir tanpa tool agar user tetap dapat ringkasan hasil
  emitProgress(onProgress, {
    phase: "thinking",
    step: maxSteps,
    maxSteps,
    detail: "Batas langkah tercapai, merangkum hasil akhir...",
    toolsUsedCount: toolsUsed.length,
  });
  try {
    contents.push({
      role: "user",
      parts: [
        {
          text: "Batas langkah tool calling tercapai. Segera berikan ringkasan lengkap dari semua data yang sudah berhasil kamu kumpulkan dan sebutkan jika ada langkah yang masih tersisa.",
        },
      ],
    });
    const finalRes = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemInstruction }] },
        contents,
        generationConfig: {
          temperature: 0.3,
          maxOutputTokens: 1536,
        },
      }),
      signal: AbortSignal.timeout(35_000),
    });
    const finalData = (await finalRes.json()) as GeminiGenerateResponse;
    const summaryText = (finalData.candidates?.[0]?.content?.parts || [])
      .map((p) => p.text || "")
      .join("")
      .trim();
    if (summaryText) {
      return {
        text: `${summaryText}\n\n_⚠️ Mencapai batas ${maxSteps} langkah (gunakan \`--max-steps=25\` jika perlu lebih panjang)._`,
        toolsUsed,
        imageUrls,
        model,
        mode: "rest",
        stepsTaken: maxSteps,
      };
    }
  } catch {
    // Fallback to default message below
  }

  return {
    text: `Batas ${maxSteps} langkah tool calling tercapai sebelum AI selesai menyusun jawaban akhir. Coba tambahkan \`--max-steps=25\`.`,
    toolsUsed,
    imageUrls,
    model,
    mode: "rest",
    stepsTaken: maxSteps,
  };
}

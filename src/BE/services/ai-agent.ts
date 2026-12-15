import { generateLog } from "../utils/logger";
import {
  callMcpTool,
  DANGEROUS_MCP_TOOLS,
  type GeminiFunctionDeclaration,
  getGeminiToolDeclarations,
  getMcpConfig,
  type McpProfile,
} from "./mcp-client";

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

export interface AiAudioInput {
  buffer: Buffer;
  mimeType: string;
}

export interface AiAgentOptions {
  profile?: McpProfile;
  allowWrite?: boolean;
  maxSteps?: number;
  model?: string;
  useLive?: boolean;
  audioOutput?: boolean;
  voiceName?: string;
  audioInput?: AiAudioInput;
}

export interface AiAgentResult {
  text: string;
  audioBuffer?: Buffer;
  voiceName?: string;
  toolsUsed: string[];
  imageUrls: string[];
  model: string;
  mode: "rest" | "live";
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
import { getFfmpegBin } from "./ffmpeg-manager";

async function convertAudioToPcm16k(inputBuf: Buffer): Promise<Buffer> {
  const ffmpegBin = await getFfmpegBin();
  const proc = Bun.spawn(
    [
      ffmpegBin,
      "-y",
      "-v",
      "error",
      "-i",
      "pipe:0",
      "-f",
      "s16le",
      "-acodec",
      "pcm_s16le",
      "-ar",
      "16000",
      "-ac",
      "1",
      "pipe:1",
    ],
    {
      stdin: new Uint8Array(inputBuf),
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
  audioInput?: AiAudioInput;
  maxSteps: number;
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
    audioInput,
    maxSteps,
  } = params;

  const pcmInput = audioInput
    ? await convertAudioToPcm16k(audioInput.buffer)
    : null;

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

  await new Promise<void>((resolve, reject) => {
    let settled = false;
    let setupDone = false;
    let pendingToolCalls = 0;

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

    const timeoutId = setTimeout(() => {
      finish(new Error("Sesi Gemini Live API timeout (45 detik)."));
    }, 45_000);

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
        ...(pcmInput ? { inputAudioTranscription: {} } : {}),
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
        const parts: GeminiPart[] = [];
        if (pcmInput) {
          parts.push({
            inlineData: {
              mimeType: "audio/pcm;rate=16000",
              data: pcmInput.toString("base64"),
            },
          });
        }
        if (userPrompt.trim()) {
          parts.push({ text: userPrompt.trim() });
        } else if (pcmInput) {
          parts.push({
            text: "Dengarkan audio ini lalu tanggapi atau jalankan perintah di dalamnya.",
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

            generateLog(
              { type: "info", system: "AiLive" },
              `Calling MCP tool: ${fc.name}`,
            );
            toolsUsed.push(fc.name);
            const res = await callMcpTool(fc.name, fc.args || {}, profile);
            for (const u of res.imageUrls) {
              if (!imageUrls.includes(u)) imageUrls.push(u);
            }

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
  };
}

export async function runAiMcpAgent(
  userPrompt: string,
  options: AiAgentOptions = {},
): Promise<AiAgentResult> {
  const apiKey =
    process.env.GEMINI_API_KEY?.trim() ||
    process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim() ||
    "";
  if (!apiKey) {
    throw new Error(
      "GEMINI_API_KEY belum diset. Atur lewat `.env set GEMINI_API_KEY <key>` (DM) atau halaman /wabot.",
    );
  }

  const audioOutput = Boolean(options.audioOutput || options.voiceName);
  const voiceName =
    options.voiceName?.trim() ||
    process.env.GEMINI_VOICE?.trim() ||
    DEFAULT_VOICE;

  let model =
    options.model?.trim() ||
    process.env.GEMINI_MODEL?.trim() ||
    "gemini-2.5-flash";

  // Automatically route to gemini-4-live if --live or audio output is requested on a non-live model
  if ((options.useLive || audioOutput) && !isLiveApiModel(model)) {
    model = DEFAULT_LIVE_MODEL;
  }

  const useLiveTransport = isLiveApiModel(model);
  const profile = options.profile || "all";
  const allowWrite = Boolean(options.allowWrite);
  const maxSteps = options.maxSteps ?? 6;

  const mcpCfg = getMcpConfig();
  let functionDeclarations = mcpCfg.configured
    ? await getGeminiToolDeclarations(profile)
    : [];

  if (!allowWrite) {
    functionDeclarations = functionDeclarations.filter(
      (fn) => !DANGEROUS_MCP_TOOLS.has(fn.name),
    );
  }

  const systemInstruction = [
    "Kamu adalah asisten pribadi Erzysh yang terhubung ke WhatsApp Bot (Wabot v2) dan Erzysh Ghost Hub MCP.",
    `Waktu saat ini (WIB / Asia/Jakarta): ${getJakartaTimeString()}.`,
    audioOutput
      ? "Kamu sedang berbicara dalam format pesan suara (Voice Note). Jawab secara natural, jelas, ekspresif, dalam Bahasa Indonesia tanpa simbol markdown seperti bintang atau backtick."
      : "Jawab dalam Bahasa Indonesia yang ringkas, jelas, dan rapi untuk tampilan WhatsApp (gunakan *bold*, _italic_, dan `code` seperlunya).",
    "Gunakan tool MCP yang tersedia bila diperlukan untuk website Erzysh (jadwal, tugas, catatan, kuota, deployment, DBaaS) atau perangkat Ghost Agent (daftar device, info sistem, baca file, screenshot).",
    allowWrite
      ? "Mode --allow-write aktif: kamu boleh menjalankan tool mutasi/shell jika diminta secara eksplisit."
      : "Mode read-only aktif: jangan mencoba menjalankan command shell, menulis file, atau menghapus data. Jika user meminta aksi tersebut, sarankan menambahkan flag `--allow-write`.",
    "Jangan mengarang data; laporkan apa adanya dari hasil tool.",
  ].join("\n");

  if (useLiveTransport) {
    return await runLiveApiSession({
      apiKey,
      model,
      userPrompt,
      systemInstruction,
      functionDeclarations,
      profile,
      allowWrite,
      audioOutput,
      voiceName,
      audioInput: options.audioInput,
      maxSteps,
    });
  }

  // Standard REST generateContent transport
  const initialParts: GeminiPart[] = [];
  if (options.audioInput) {
    initialParts.push({
      inlineData: {
        mimeType: options.audioInput.mimeType || "audio/ogg",
        data: options.audioInput.buffer.toString("base64"),
      },
    });
  }
  if (userPrompt.trim()) {
    initialParts.push({ text: userPrompt.trim() });
  } else if (options.audioInput) {
    initialParts.push({
      text: "Dengarkan audio ini lalu tanggapi atau jalankan perintah di dalamnya.",
    });
  }

  const contents: GeminiContent[] = [{ role: "user", parts: initialParts }];
  const toolsUsed: string[] = [];
  const imageUrls: string[] = [];

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  for (let step = 0; step < maxSteps; step++) {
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
      signal: AbortSignal.timeout(35_000),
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
      return {
        text: finalText || "Tidak ada respons teks dari AI.",
        toolsUsed,
        imageUrls,
        model,
        mode: "rest",
      };
    }

    contents.push({ role: "model", parts: candidateParts });

    const responseParts: GeminiPart[] = [];
    for (const part of functionCalls) {
      const fc = part.functionCall!;
      const toolName = fc.name;
      const toolArgs = fc.args || {};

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

      generateLog(
        { type: "info", system: "AiAgent" },
        `Calling MCP tool: ${toolName}`,
      );
      toolsUsed.push(toolName);

      const toolResult = await callMcpTool(toolName, toolArgs, profile);
      for (const u of toolResult.imageUrls) {
        if (!imageUrls.includes(u)) imageUrls.push(u);
      }

      responseParts.push({
        functionResponse: {
          name: toolName,
          response: {
            ok: toolResult.ok,
            result: toolResult.text.slice(0, 12_000),
          },
        },
      });
    }

    contents.push({ role: "function", parts: responseParts });
  }

  return {
    text: "Batas langkah tool calling tercapai sebelum AI selesai menyusun jawaban akhir.",
    toolsUsed,
    imageUrls,
    model,
    mode: "rest",
  };
}

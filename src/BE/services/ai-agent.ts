import { generateLog } from "../utils/logger";
import {
  callMcpTool,
  DANGEROUS_MCP_TOOLS,
  getGeminiToolDeclarations,
  getMcpConfig,
  type McpProfile,
} from "./mcp-client";

interface GeminiPart {
  text?: string;
  functionCall?: {
    name: string;
    args?: Record<string, unknown>;
  };
  functionResponse?: {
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

export interface AiAgentOptions {
  profile?: McpProfile;
  allowWrite?: boolean;
  maxSteps?: number;
}

export interface AiAgentResult {
  text: string;
  toolsUsed: string[];
  imageUrls: string[];
  model: string;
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
      "GEMINI_API_KEY belum diset di .env Wabot. Tambahkan GEMINI_API_KEY agar command .ai bisa dipakai.",
    );
  }

  const model = process.env.GEMINI_MODEL?.trim() || "gemini-2.5-flash";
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
    "Jawab dalam Bahasa Indonesia yang ringkas, jelas, dan rapi untuk tampilan WhatsApp (gunakan *bold*, _italic_, dan `code` seperlunya).",
    "Gunakan tool MCP yang tersedia untuk menjawab pertanyaan seputar website Erzysh (jadwal, tugas, catatan, kuota, deployment, DBaaS) atau perangkat Ghost Agent (daftar device, info sistem, baca file, screenshot).",
    allowWrite
      ? "Mode --allow-write aktif: kamu boleh menjalankan tool mutasi/shell jika diminta secara eksplisit."
      : "Mode read-only aktif: jangan mencoba menjalankan command shell, menulis file, atau menghapus data. Jika user meminta aksi tersebut, sarankan menambahkan flag `--allow-write`.",
    "Jangan mengarang data; laporkan apa adanya dari hasil tool.",
  ].join("\n");

  const contents: GeminiContent[] = [
    { role: "user", parts: [{ text: userPrompt }] },
  ];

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
  };
}

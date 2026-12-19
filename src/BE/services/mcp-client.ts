import { generateLog } from "../utils/logger";

export type McpProfile =
  "all" | "website" | "coding" | "desktop" | "mobile" | "academic";

export const VALID_MCP_PROFILES: readonly McpProfile[] = [
  "all",
  "website",
  "coding",
  "desktop",
  "mobile",
  "academic",
];

export interface McpToolDefinition {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
}

export interface McpToolCallResult {
  ok: boolean;
  text: string;
  isError?: boolean;
  imageUrls: string[];
  raw?: unknown;
}

export interface GeminiFunctionDeclaration {
  name: string;
  description?: string;
  parameters?: Record<string, unknown>;
}

/**
 * Tools that can mutate local files, run arbitrary commands, or delete data.
 * Blocked by default in autonomous `.ai` mode unless `--allow-write` is passed.
 */
export const DANGEROUS_MCP_TOOLS = new Set<string>([
  "run_command",
  "write_file",
  "edit_file",
  "ui_action",
  "erzysh_delete_tugas",
  "erzysh_delete_note",
  "erzysh_delete_custom_schedule",
  "erzysh_db_manage_structure",
  "erzysh_db_crud_record",
  "erzysh_wabot_control",
  "erzysh_update_academic_json",
  "erzysh_users_profile",
]);

interface JsonRpcResponse {
  jsonrpc?: string;
  id?: string | number | null;
  result?: unknown;
  error?: { code?: number; message?: string; data?: unknown };
}

const TOOL_CACHE_TTL_MS = 5 * 60 * 1000;
const toolsCache = new Map<
  McpProfile,
  { fetchedAt: number; tools: McpToolDefinition[] }
>();
const geminiToolsCache = new Map<
  McpProfile,
  { fetchedAt: number; tools: GeminiFunctionDeclaration[] }
>();

let rpcSeq = 1;

export function getMcpConfig(): {
  hubUrl: string;
  token: string;
  configured: boolean;
} {
  const hubUrl = (
    process.env.ERZYSH_HUB_URL?.trim() || "https://erzysh.netlify.app"
  ).replace(/\/+$/, "");
  const token =
    process.env.ERZYSH_MCP_TOKEN?.trim() ||
    process.env.MCP_STATIC_BEARER_TOKEN?.trim() ||
    process.env.WABOT_BRIDGE_SECRET?.trim() ||
    "";

  return {
    hubUrl,
    token,
    configured: Boolean(hubUrl && token),
  };
}

export function normalizeMcpProfile(input?: string): McpProfile {
  const lowered = (input || "all").trim().toLowerCase() as McpProfile;
  return VALID_MCP_PROFILES.includes(lowered) ? lowered : "all";
}

async function mcpJsonRpc(
  method: string,
  params: Record<string, unknown> | undefined,
  profile: McpProfile = "all",
  timeoutMs = 30_000,
): Promise<unknown> {
  const cfg = getMcpConfig();
  if (!cfg.configured) {
    throw new Error(
      "MCP belum dikonfigurasi. Set ERZYSH_MCP_TOKEN atau WABOT_BRIDGE_SECRET di .env.",
    );
  }

  const endpoint = `${cfg.hubUrl}/api/mcp?profile=${encodeURIComponent(profile)}`;
  const id = rpcSeq++;

  const res = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      Authorization: `Bearer ${cfg.token}`,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id,
      method,
      ...(params ? { params } : {}),
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (res.status === 401) {
    throw new Error(
      "MCP Unauthorized (HTTP 401). Set ERZYSH_MCP_TOKEN dengan MCP_STATIC_BEARER_TOKEN dari Vercel.",
    );
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(
      `MCP HTTP ${res.status}: ${errText.slice(0, 180) || res.statusText}`,
    );
  }

  const contentType = (res.headers.get("content-type") || "").toLowerCase();
  let parsed: JsonRpcResponse;

  if (contentType.includes("text/event-stream")) {
    const rawSse = await res.text();
    const dataLine = rawSse
      .split(/\r?\n/)
      .find((line) => line.startsWith("data:"));
    if (!dataLine) {
      throw new Error("Respons SSE MCP kosong.");
    }
    parsed = JSON.parse(dataLine.slice(5).trim()) as JsonRpcResponse;
  } else {
    parsed = (await res.json()) as JsonRpcResponse;
  }

  if (parsed.error) {
    throw new Error(
      `MCP RPC Error (${parsed.error.code ?? "?"}): ${parsed.error.message ?? "Unknown error"}`,
    );
  }

  return parsed.result;
}

export async function listMcpTools(
  profile: McpProfile = "all",
  forceRefresh = false,
): Promise<McpToolDefinition[]> {
  const cached = toolsCache.get(profile);
  if (
    !forceRefresh &&
    cached &&
    Date.now() - cached.fetchedAt < TOOL_CACHE_TTL_MS
  ) {
    return cached.tools;
  }

  const result = (await mcpJsonRpc(
    "tools/list",
    undefined,
    profile,
    15_000,
  )) as {
    tools?: McpToolDefinition[];
  };
  const tools = Array.isArray(result?.tools) ? result.tools : [];
  toolsCache.set(profile, { fetchedAt: Date.now(), tools });
  return tools;
}

function normalizeDirectImageUrl(rawUrl: string): string {
  const cleaned = rawUrl.replace(/[.,;]+$/, "");
  const pdMatch = cleaned.match(
    /^https?:\/\/pixeldrain\.com\/u\/([a-zA-Z0-9]+)/i,
  );
  if (pdMatch?.[1]) {
    return `https://pixeldrain.com/api/file/${pdMatch[1]}?download`;
  }
  return cleaned;
}

function extractImageUrlsFromText(text: string): string[] {
  const urls = new Set<string>();
  try {
    const parsed = JSON.parse(text) as Record<string, unknown>;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      for (const key of ["direct_url", "preview_url", "url"]) {
        const val = parsed[key];
        if (typeof val === "string" && /^https?:\/\//i.test(val)) {
          urls.add(normalizeDirectImageUrl(val));
        }
      }
    }
  } catch {
    // Not JSON; fall through to regex scan
  }

  const matches = text.match(/https?:\/\/[^\s"'<>)\]]+/gi) || [];
  for (const url of matches) {
    if (
      /\.(png|jpe?g|webp|gif)(\?|$)/i.test(url) ||
      url.includes("/api/ghost/screen") ||
      url.includes("pixeldrain.com/api/file/") ||
      url.includes("cdn.discordapp.com/attachments/") ||
      url.includes("preview") ||
      url.includes("screenshot")
    ) {
      urls.add(normalizeDirectImageUrl(url));
    }
  }
  return Array.from(urls);
}

export async function callMcpTool(
  name: string,
  args: Record<string, unknown> = {},
  profile: McpProfile = "all",
  timeoutMs = 45_000,
): Promise<McpToolCallResult> {
  try {
    const result = (await mcpJsonRpc(
      "tools/call",
      { name, arguments: args },
      profile,
      timeoutMs,
    )) as {
      isError?: boolean;
      content?: Array<{
        type?: string;
        text?: string;
        data?: string;
        mimeType?: string;
        uri?: string;
      }>;
    };

    const parts: string[] = [];
    const imageUrls: string[] = [];

    if (Array.isArray(result?.content)) {
      for (const item of result.content) {
        if (item.type === "text" && typeof item.text === "string") {
          parts.push(item.text);
          for (const u of extractImageUrlsFromText(item.text)) {
            if (!imageUrls.includes(u)) imageUrls.push(u);
          }
        } else if (item.type === "resource" && item.uri) {
          parts.push(`[Resource: ${item.uri}]`);
        }
      }
    }

    const joined = parts.join("\n").trim();
    const isError = Boolean(result?.isError);

    return {
      ok: !isError,
      isError,
      text: joined || (isError ? "Tool mengembalikan error kosong." : "OK"),
      imageUrls,
      raw: result,
    };
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    generateLog(
      { type: "warn", system: "MCP" },
      `Tool call [${name}] failed: ${msg}`,
    );
    return {
      ok: false,
      isError: true,
      text: msg,
      imageUrls: [],
    };
  }
}

export async function getGeminiToolDeclarations(
  profile: McpProfile = "all",
  forceRefresh = false,
): Promise<GeminiFunctionDeclaration[]> {
  const cached = geminiToolsCache.get(profile);
  if (
    !forceRefresh &&
    cached &&
    Date.now() - cached.fetchedAt < TOOL_CACHE_TTL_MS
  ) {
    return cached.tools;
  }

  const cfg = getMcpConfig();
  try {
    const res = await fetch(
      `${cfg.hubUrl}/api/mcp/gemini-tools?profile=${encodeURIComponent(profile)}`,
      {
        headers: cfg.token ? { Authorization: `Bearer ${cfg.token}` } : {},
        signal: AbortSignal.timeout(12_000),
      },
    );
    if (res.ok) {
      const data = (await res.json()) as {
        tools?: GeminiFunctionDeclaration[];
      };
      if (Array.isArray(data.tools) && data.tools.length > 0) {
        geminiToolsCache.set(profile, {
          fetchedAt: Date.now(),
          tools: data.tools,
        });
        return data.tools;
      }
    }
  } catch {
    // Fallback to tools/list conversion below
  }

  const mcpTools = await listMcpTools(profile, forceRefresh);
  const converted: GeminiFunctionDeclaration[] = mcpTools.map((t) => ({
    name: t.name,
    description: t.description || t.name,
    parameters: t.inputSchema || { type: "OBJECT", properties: {} },
  }));
  geminiToolsCache.set(profile, { fetchedAt: Date.now(), tools: converted });
  return converted;
}

export function truncateForWhatsApp(text: string, maxLen = 3600): string {
  if (text.length <= maxLen) return text;
  return `${text.slice(0, maxLen)}\n\n..._(dipotong, total ${text.length} karakter)_`;
}

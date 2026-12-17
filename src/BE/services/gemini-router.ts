import {
  deleteGeminiQuotaState,
  getActiveGeminiQuotaStates,
  upsertGeminiQuotaState,
} from "./database";
import { generateLog } from "../utils/logger";

export type GeminiTier = "decision" | "live" | "rest_text";

export const GEMINI_TIERS: Record<GeminiTier, readonly string[]> = {
  decision: ["gemini-decision-2", "gemini-decision-1"],
  live: [
    "gemini-4-live",
    "gemini-live-1",
    "gemini-3.8-live",
    "gemini-3.8-live-extended-thinking",
    "gemini-3.1-flash-live-preview",
  ],
  rest_text: [
    "gemini-3.1-flash-lite",
    "gemini-3.1-flash-lite-preview",
    "gemini-3.5-flash-lite",
  ],
} as const;

const KEY_DEAD_MODEL = "__KEY__";
const ONE_MINUTE_MS = 60_000;
const TWENTY_SECONDS_MS = 20_000;
const ONE_HOUR_MS = 60 * 60_000;
const SIX_HOURS_MS = 6 * 60 * 60_000;

export interface GeminiKeyEntry {
  label: string;
  apiKey: string;
  keyHash: string;
}

export interface GeminiCandidate {
  key: GeminiKeyEntry;
  model: string;
  tier: GeminiTier;
}

interface CooldownEntry {
  cooldownUntil: number;
  reason: string;
}

const cooldownCache = new Map<string, CooldownEntry>();
let cacheHydrated = false;

function hashKey(apiKey: string): string {
  return new Bun.CryptoHasher("sha256")
    .update(apiKey)
    .digest("hex")
    .slice(0, 12);
}

function cacheKey(keyHash: string, model: string): string {
  return `${keyHash}::${model}`;
}

function ensureHydrated(): void {
  if (cacheHydrated) return;
  cacheHydrated = true;
  try {
    const rows = getActiveGeminiQuotaStates(Date.now());
    for (const row of rows) {
      cooldownCache.set(cacheKey(row.key_hash, row.model), {
        cooldownUntil: row.cooldown_until,
        reason: row.reason ?? "persisted_cooldown",
      });
    }
  } catch {
    // DB might not be initialized in unit tests
  }
}

export function getGeminiKeys(): GeminiKeyEntry[] {
  const seen = new Set<string>();
  const entries: GeminiKeyEntry[] = [];

  const pushEntry = (raw: string, fallbackLabel: string) => {
    const trimmed = raw.trim();
    if (!trimmed) return;
    let label = fallbackLabel;
    let apiKey = trimmed;
    const colonIdx = trimmed.indexOf(":");
    if (colonIdx > 0 && trimmed.slice(colonIdx + 1).startsWith("AIza")) {
      label = trimmed.slice(0, colonIdx).trim() || fallbackLabel;
      apiKey = trimmed.slice(colonIdx + 1).trim();
    }
    if (!apiKey || seen.has(apiKey)) return;
    seen.add(apiKey);
    entries.push({
      label,
      apiKey,
      keyHash: hashKey(apiKey),
    });
  };

  const poolRaw = process.env.GEMINI_API_KEYS || "";
  if (poolRaw.trim()) {
    const parts = poolRaw.split(/[\r\n,]+/);
    parts.forEach((p, idx) => pushEntry(p, `pool-${idx + 1}`));
  }

  if (process.env.GEMINI_API_KEY) {
    pushEntry(process.env.GEMINI_API_KEY, "primary");
  }
  if (process.env.GOOGLE_GENERATIVE_AI_API_KEY) {
    pushEntry(process.env.GOOGLE_GENERATIVE_AI_API_KEY, "google-ai");
  }
  for (let i = 1; i <= 10; i++) {
    const val = process.env[`GEMINI_API_KEY_${i}`];
    if (val) pushEntry(val, `key-${i}`);
  }

  return entries;
}

function getCooldown(keyHash: string, model: string): CooldownEntry | null {
  ensureHydrated();
  const now = Date.now();
  const keyDead = cooldownCache.get(cacheKey(keyHash, KEY_DEAD_MODEL));
  if (keyDead && keyDead.cooldownUntil > now) return keyDead;
  const modelCd = cooldownCache.get(cacheKey(keyHash, model));
  if (modelCd && modelCd.cooldownUntil > now) return modelCd;
  return null;
}

function setCooldown(
  keyHash: string,
  model: string,
  durationMs: number,
  reason: string,
): void {
  ensureHydrated();
  const until = Date.now() + Math.max(1000, durationMs);
  cooldownCache.set(cacheKey(keyHash, model), {
    cooldownUntil: until,
    reason,
  });
  try {
    upsertGeminiQuotaState(keyHash, model, until, reason);
  } catch {
    // ignore DB errors
  }
}

function msUntilMidnightPT(): number {
  const now = new Date();
  // Approximate PT (UTC-8 / UTC-7): use America/Los_Angeles formatter
  const ptStr = now.toLocaleString("en-US", {
    timeZone: "America/Los_Angeles",
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const [hh, mm, ss] = ptStr.split(":").map((n) => Number(n) || 0);
  const elapsedTodayMs = ((hh * 60 + mm) * 60 + ss) * 1000;
  const remaining = 24 * 60 * 60 * 1000 - elapsedTodayMs;
  return Math.max(ONE_MINUTE_MS, remaining + 60_000);
}

function parseRetryDelayMs(message: string): number | null {
  const match = message.match(/retryDelay["\s:]+(\d+(?:\.\d+)?)s/i);
  if (match?.[1]) {
    return Math.ceil(Number(match[1]) * 1000);
  }
  const secMatch = message.match(/retry in (\d+(?:\.\d+)?)s/i);
  if (secMatch?.[1]) {
    return Math.ceil(Number(secMatch[1]) * 1000);
  }
  return null;
}

export interface FailureInfo {
  status?: number;
  wsCode?: number;
  message?: string;
}

/**
 * Classifies an API/WS failure and records cooldowns.
 * Returns "skip_model" if the model itself is invalid for this request (do not kill key).
 */
export function reportFailure(
  candidate: GeminiCandidate,
  info: FailureInfo,
): "rotate" | "skip_model" {
  const msg = (info.message || "").toLowerCase();
  const status = info.status ?? 0;
  const wsCode = info.wsCode ?? 0;

  // 400 API_KEY_INVALID / 403 -> mark key dead (1h)
  if (
    status === 403 ||
    (status === 400 &&
      (msg.includes("api_key_invalid") || msg.includes("api key not valid")))
  ) {
    setCooldown(
      candidate.key.keyHash,
      KEY_DEAD_MODEL,
      ONE_HOUR_MS,
      `key_invalid_${status}`,
    );
    generateLog(
      { type: "warn", system: "GeminiRouter" },
      `Key ${candidate.key.label} marked dead for 1h (${status}).`,
    );
    return "rotate";
  }

  // 400 INVALID_ARGUMENT (non-key) / WS 1007 -> skip model without killing key
  if (status === 400 || wsCode === 1007) {
    return "skip_model";
  }

  // 404 / 429 limit: 0 -> cooldown (key, model) 6h
  if (
    status === 404 ||
    (status === 429 && (msg.includes("limit: 0") || msg.includes("limit:0")))
  ) {
    setCooldown(
      candidate.key.keyHash,
      candidate.model,
      SIX_HOURS_MS,
      `unavailable_${status}`,
    );
    return "rotate";
  }

  // 429 PerDay -> cooldown until midnight PT
  if (status === 429 && (msg.includes("perday") || msg.includes("daily"))) {
    setCooldown(
      candidate.key.keyHash,
      candidate.model,
      msUntilMidnightPT(),
      "quota_per_day",
    );
    return "rotate";
  }

  // 429 PerMinute / 503 / 500 / WS 1011 / WS 1008 -> cooldown retryDelay or 60s (20s for 503)
  const retryMs = parseRetryDelayMs(info.message || "");
  const defaultMs = status === 503 ? TWENTY_SECONDS_MS : ONE_MINUTE_MS;
  setCooldown(
    candidate.key.keyHash,
    candidate.model,
    retryMs ?? defaultMs,
    `transient_${status || wsCode || "err"}`,
  );
  return "rotate";
}

export function reportSuccess(candidate: GeminiCandidate): void {
  ensureHydrated();
  const k = cacheKey(candidate.key.keyHash, candidate.model);
  if (cooldownCache.has(k)) {
    cooldownCache.delete(k);
    try {
      deleteGeminiQuotaState(candidate.key.keyHash, candidate.model);
    } catch {
      // ignore
    }
  }
}

/**
 * Model-First -> Key-Second candidate iterator.
 */
export function iterateCandidates(
  tier: GeminiTier,
  preferredModels?: readonly string[],
): GeminiCandidate[] {
  const keys = getGeminiKeys();
  const models = preferredModels?.length ? preferredModels : GEMINI_TIERS[tier];
  const out: GeminiCandidate[] = [];

  for (const model of models) {
    for (const key of keys) {
      if (!getCooldown(key.keyHash, model)) {
        out.push({ key, model, tier });
      }
    }
  }
  return out;
}

export function iterateLiveCandidates(
  preferredModel?: string,
): GeminiCandidate[] {
  const base = [...GEMINI_TIERS.live];
  if (preferredModel && base.includes(preferredModel)) {
    const reordered = [
      preferredModel,
      ...base.filter((m) => m !== preferredModel),
    ];
    return iterateCandidates("live", reordered);
  }
  return iterateCandidates("live");
}

export interface DecisionQuestion {
  id: string;
  type: "noul" | "choice" | "score";
  prompt: string;
  choices?: string[];
  criteria?: string[];
}

export interface RunDecisionParams {
  context: string;
  questions: DecisionQuestion[];
}

export async function runDecision(
  params: RunDecisionParams,
): Promise<{ model: string; answers: Record<string, string | number> }> {
  const candidates = iterateCandidates("decision");
  if (candidates.length === 0) {
    throw new Error("No available Gemini keys/models for decision tier.");
  }

  const schemaHint = params.questions
    .map((q) => {
      if (q.type === "noul")
        return `- ${q.id}: boolean ("yes" | "no") — ${q.prompt}`;
      if (q.type === "choice")
        return `- ${q.id}: one of [${(q.choices || []).join(", ")}] — ${q.prompt}`;
      return `- ${q.id}: score 1-5 based on criteria [${(q.criteria || []).join(", ")}] — ${q.prompt}`;
    })
    .join("\n");

  const promptText = `Classify the following input and return ONLY valid JSON mapping each question id to its answer.\n\nQuestions:\n${schemaHint}\n\nInput:\n${params.context}`;

  let lastErr: unknown;
  for (const cand of candidates) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cand.model)}:generateContent?key=${encodeURIComponent(cand.key.apiKey)}`;
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: promptText }] }],
          generationConfig: {
            temperature: 0,
            responseMimeType: "application/json",
          },
        }),
      });

      if (!res.ok) {
        const errText = await res.text().catch(() => "");
        reportFailure(cand, { status: res.status, message: errText });
        lastErr = new Error(
          `Decision HTTP ${res.status}: ${errText.slice(0, 200)}`,
        );
        continue;
      }

      const data = (await res.json()) as {
        candidates?: Array<{
          content?: { parts?: Array<{ text?: string }> };
        }>;
      };
      const rawText =
        data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || "{}";
      const parsed = JSON.parse(rawText) as Record<string, string | number>;
      reportSuccess(cand);
      return { model: cand.model, answers: parsed };
    } catch (err) {
      lastErr = err;
      reportFailure(cand, {
        status: 500,
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }
  throw lastErr instanceof Error
    ? lastErr
    : new Error("All decision candidates failed.");
}

export interface RunRestGenerateParams {
  contents: unknown[];
  systemInstruction?: unknown;
  tools?: unknown[];
  generationConfig?: Record<string, unknown>;
  preferredModel?: string;
}

export async function runRestGenerate(
  params: RunRestGenerateParams,
): Promise<{ model: string; data: unknown }> {
  const baseModels = [...GEMINI_TIERS.rest_text];
  const ordered =
    params.preferredModel && baseModels.includes(params.preferredModel)
      ? [
          params.preferredModel,
          ...baseModels.filter((m) => m !== params.preferredModel),
        ]
      : baseModels;
  const candidates = iterateCandidates("rest_text", ordered);
  if (candidates.length === 0) {
    throw new Error("No available Gemini keys/models for rest_text tier.");
  }

  let lastErr: unknown;
  for (const cand of candidates) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cand.model)}:generateContent?key=${encodeURIComponent(cand.key.apiKey)}`;
      const body: Record<string, unknown> = {
        contents: params.contents,
      };
      if (params.systemInstruction)
        body.systemInstruction = params.systemInstruction;
      if (params.tools?.length) body.tools = params.tools;
      if (params.generationConfig)
        body.generationConfig = params.generationConfig;

      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

      if (!res.ok) {
        const errText = await res.text().catch(() => "");
        reportFailure(cand, { status: res.status, message: errText });
        lastErr = new Error(
          `REST HTTP ${res.status}: ${errText.slice(0, 200)}`,
        );
        continue;
      }

      const data = await res.json();
      reportSuccess(cand);
      return { model: cand.model, data };
    } catch (err) {
      lastErr = err;
      reportFailure(cand, {
        status: 500,
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }
  throw lastErr instanceof Error
    ? lastErr
    : new Error("All rest_text candidates failed.");
}

export function getPoolStatus(): {
  totalKeys: number;
  keys: Array<{ label: string; keyHash: string; deadUntil: number | null }>;
  activeCooldowns: number;
} {
  ensureHydrated();
  const now = Date.now();
  const keys = getGeminiKeys();
  let activeCooldowns = 0;
  for (const entry of cooldownCache.values()) {
    if (entry.cooldownUntil > now) activeCooldowns++;
  }
  return {
    totalKeys: keys.length,
    keys: keys.map((k) => {
      const dead = cooldownCache.get(cacheKey(k.keyHash, KEY_DEAD_MODEL));
      return {
        label: k.label,
        keyHash: k.keyHash,
        deadUntil: dead && dead.cooldownUntil > now ? dead.cooldownUntil : null,
      };
    }),
    activeCooldowns,
  };
}

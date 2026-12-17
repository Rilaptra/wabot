import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { generateLog } from "../utils/logger";

export interface ManagedEnvMeta {
  key: string;
  label: string;
  isSecret: boolean;
  description: string;
}

export const MANAGED_ENV_KEYS: readonly ManagedEnvMeta[] = [
  {
    key: "GEMINI_API_KEY",
    label: "Gemini API Key",
    isSecret: true,
    description: "API key untuk command .ai (Gemini + MCP tool calling).",
  },
  {
    key: "GEMINI_API_KEYS",
    label: "Gemini API Keys Pool",
    isSecret: true,
    description:
      "Daftar API key Gemini (pisahkan koma/baris baru, opsional label:AIza...) untuk rotasi otomatis.",
  },
  {
    key: "GEMINI_MODEL",
    label: "Gemini Model",
    isSecret: false,
    description:
      "Model Gemini untuk .ai (mis. gemini-4-live untuk unlimited RPM Live API, atau gemini-2.5-flash).",
  },
  {
    key: "GEMINI_VOICE",
    label: "Gemini Live Voice",
    isSecret: false,
    description:
      "Suara default untuk output audio / VN (Kore, Puck, Charon, Fenrir, Aoede, Leda, Orus, Zephyr, dll).",
  },
  {
    key: "ERZYSH_MCP_TOKEN",
    label: "Erzysh MCP Token",
    isSecret: true,
    description:
      "Bearer token statis jika Vercel mengaktifkan MCP_STATIC_BEARER_TOKEN.",
  },
  {
    key: "PHONE_NUMBER",
    label: "WhatsApp Pairing Phone",
    isSecret: false,
    description: "Nomor HP (628xxx) untuk auto pairing code.",
  },
  {
    key: "DISCORD_WEBHOOK_URL",
    label: "Discord Webhook URL",
    isSecret: true,
    description: "Webhook Discord untuk notifikasi / log.",
  },
  {
    key: "WABOT_API_SECRET",
    label: "Wabot API Secret",
    isSecret: true,
    description: "Secret Bearer opsional untuk mengamankan API/WS lokal.",
  },
  {
    key: "AUTO_UPDATE",
    label: "Auto Update",
    isSecret: false,
    description:
      "Aktifkan git pull + restart otomatis (true/false, default: true).",
  },
  {
    key: "AUTO_UPDATE_INTERVAL_MINS",
    label: "Auto Update Interval (Menit)",
    isSecret: false,
    description:
      "Interval cek commit baru di origin/main dalam menit (default: 5).",
  },
];

const ALLOWED_KEY_SET = new Set(MANAGED_ENV_KEYS.map((m) => m.key));
const SECRET_KEY_SET = new Set(
  MANAGED_ENV_KEYS.filter((m) => m.isSecret).map((m) => m.key),
);

const ENV_FILE_PATH = path.join(process.cwd(), ".env");

export function isAllowedEnvKey(key: string): boolean {
  return ALLOWED_KEY_SET.has(key.trim().toUpperCase());
}

export function maskEnvValue(key: string, value?: string): string {
  const val = (value ?? "").trim();
  if (!val) return "";
  if (!SECRET_KEY_SET.has(key)) return val;
  if (val.length <= 8) return "••••••••";
  return `${val.slice(0, 4)}••••${val.slice(-4)}`;
}

export function getEnvOverview(): Array<{
  key: string;
  label: string;
  isSecret: boolean;
  isSet: boolean;
  maskedValue: string;
  description: string;
}> {
  return MANAGED_ENV_KEYS.map((meta) => {
    const raw = process.env[meta.key]?.trim() || "";
    return {
      key: meta.key,
      label: meta.label,
      isSecret: meta.isSecret,
      isSet: Boolean(raw),
      maskedValue: maskEnvValue(meta.key, raw),
      description: meta.description,
    };
  });
}

function serializeEnvValue(val: string): string {
  if (/[\s#"']/.test(val)) {
    return JSON.stringify(val);
  }
  return val;
}

export async function applyEnvChanges(patch: {
  set?: Record<string, string>;
  unset?: string[];
}): Promise<{ applied: string[]; removed: string[] }> {
  const applied: string[] = [];
  const removed: string[] = [];

  const toSet = new Map<string, string>();
  if (patch.set) {
    for (const [rawKey, rawVal] of Object.entries(patch.set)) {
      const key = rawKey.trim().toUpperCase();
      if (!ALLOWED_KEY_SET.has(key)) continue;
      const val = String(rawVal ?? "").trim();
      if (val) {
        toSet.set(key, val);
      }
    }
  }

  const toUnset = new Set<string>();
  if (Array.isArray(patch.unset)) {
    for (const rawKey of patch.unset) {
      const key = rawKey.trim().toUpperCase();
      if (!ALLOWED_KEY_SET.has(key)) continue;
      toUnset.add(key);
      toSet.delete(key);
    }
  }

  // 1. Update live process.env immediately
  for (const [key, val] of toSet.entries()) {
    process.env[key] = val;
    applied.push(key);
  }
  for (const key of toUnset) {
    delete process.env[key];
    removed.push(key);
  }

  // 2. Persist cleanly into local .env preserving comments & other keys
  const existingLines = existsSync(ENV_FILE_PATH)
    ? readFileSync(ENV_FILE_PATH, "utf-8").split(/\r?\n/)
    : [];

  const seenKeys = new Set<string>();
  const nextLines: string[] = [];

  for (const line of existingLines) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=/);
    if (!match) {
      nextLines.push(line);
      continue;
    }
    const key = match[1].toUpperCase();
    if (toUnset.has(key)) {
      continue;
    }
    if (toSet.has(key)) {
      nextLines.push(`${key}=${serializeEnvValue(toSet.get(key)!)}`);
      seenKeys.add(key);
      continue;
    }
    nextLines.push(line);
  }

  for (const [key, val] of toSet.entries()) {
    if (!seenKeys.has(key)) {
      nextLines.push(`${key}=${serializeEnvValue(val)}`);
    }
  }

  const finalContent = `${nextLines.filter((l, i, arr) => !(i === arr.length - 1 && l === "")).join("\n")}\n`;
  await Bun.write(ENV_FILE_PATH, finalContent);

  if (applied.length > 0 || removed.length > 0) {
    generateLog(
      { type: "info", system: "EnvStore" },
      `Updated .env live (set: ${applied.join(", ") || "-"}; removed: ${removed.join(", ") || "-"}).`,
    );
  }

  return { applied, removed };
}

function getHubAuth(): {
  hubUrl: string;
  secret: string;
  deviceId: string;
} | null {
  const hubUrl = process.env.ERZYSH_HUB_URL?.trim().replace(/\/+$/, "") || "";
  const secret = process.env.WABOT_BRIDGE_SECRET?.trim() || "";
  const deviceId = process.env.WABOT_DEVICE_ID?.trim() || "";
  if (!hubUrl || !secret) return null;
  return { hubUrl, secret, deviceId };
}

export async function pullRemoteBotEnv(): Promise<boolean> {
  const hub = getHubAuth();
  if (!hub) return false;

  try {
    const res = await fetch(`${hub.hubUrl}/api/wabot/env`, {
      method: "GET",
      headers: {
        "x-ghost-secret": hub.secret,
        "x-wabot-device-id": hub.deviceId,
      },
      signal: AbortSignal.timeout(8_000),
    });

    if (!res.ok) return false;
    const body = (await res.json()) as {
      ok?: boolean;
      env?: Record<string, string> | null;
    };
    if (!body.ok || !body.env || typeof body.env !== "object") return false;

    const keys = Object.keys(body.env);
    if (keys.length === 0) return false;

    await applyEnvChanges({ set: body.env });
    generateLog(
      { type: "info", system: "EnvStore" },
      `Synced ${keys.length} encrypted .env key(s) from Erzysh Hub.`,
    );
    return true;
  } catch {
    return false;
  }
}

export async function pushRemoteBotEnv(patch: {
  set?: Record<string, string>;
  unset?: string[];
}): Promise<{ synced: boolean; error?: string }> {
  const hub = getHubAuth();
  if (!hub) {
    return {
      synced: false,
      error: "Erzysh Hub tidak terhubung (tersimpan lokal saja).",
    };
  }

  try {
    const res = await fetch(`${hub.hubUrl}/api/wabot/env`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        "x-ghost-secret": hub.secret,
      },
      body: JSON.stringify({
        set: patch.set,
        unset: patch.unset,
        skipPush: true,
      }),
      signal: AbortSignal.timeout(10_000),
    });

    if (!res.ok) {
      const txt = await res.text().catch(() => "");
      return {
        synced: false,
        error: `HTTP ${res.status}: ${txt.slice(0, 120)}`,
      };
    }

    return { synced: true };
  } catch (err) {
    return {
      synced: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

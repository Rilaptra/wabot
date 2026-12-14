import crypto from "node:crypto";
import { getDb } from "../services/database";
import { generateLog } from "../utils/logger";
import { type IConfig, updateConfig } from "./config";

const AUTH_SCHEMA_VERSION = 1;
const DEBOUNCE_MS = 5_000;
const MAX_WAIT_MS = 15_000;

export interface EncryptedAuthSnapshot {
  schemaVersion: number;
  alg: "aes-256-gcm+gzip";
  iv: string;
  tag: string;
  data: string;
  entryCount: number;
  exportedAt: number;
}

interface PlainAuthPayload {
  schemaVersion: number;
  exportedAt: number;
  entries: Array<{ key: string; value: string; updated_at: number }>;
}

export interface AuthSyncStatus {
  enabled: boolean;
  hubUrl: string | null;
  deviceId: string | null;
  epoch: number;
  lastSyncAt: number | null;
  lastPullAt: number | null;
  dirty: boolean;
  fencedOut: boolean;
  lastError: string | null;
}

let dirty = false;
let flushing = false;
let fencedOut = false;
let lastSyncAt: number | null = null;
let lastPullAt: number | null = null;
let lastError: string | null = null;
let debounceTimer: ReturnType<typeof setTimeout> | null = null;
let firstDirtyAt: number | null = null;
let onFencedOutCallback: (() => void) | null = null;

function getSyncConfig() {
  const hubUrl = process.env.ERZYSH_HUB_URL?.trim().replace(/\/+$/, "") || "";
  const bridgeSecret = process.env.WABOT_BRIDGE_SECRET?.trim() || "";
  const syncSecret = process.env.WABOT_SYNC_SECRET?.trim() || bridgeSecret;
  const deviceId = process.env.WABOT_DEVICE_ID?.trim() || "";
  const epoch = Number(process.env.WABOT_EPOCH || "0");

  const enabled = Boolean(hubUrl && bridgeSecret && syncSecret);
  return { hubUrl, bridgeSecret, syncSecret, deviceId, epoch, enabled };
}

function deriveAesKey(secret: string): Buffer {
  return crypto
    .createHash("sha256")
    .update(`erzysh-wabot-auth-v1:${secret}`)
    .digest();
}

export function setOnFencedOut(cb: () => void): void {
  onFencedOutCallback = cb;
}

export function getAuthSyncStatus(): AuthSyncStatus {
  const cfg = getSyncConfig();
  return {
    enabled: cfg.enabled,
    hubUrl: cfg.enabled ? cfg.hubUrl : null,
    deviceId: cfg.deviceId || null,
    epoch: cfg.epoch,
    lastSyncAt,
    lastPullAt,
    dirty,
    fencedOut,
    lastError,
  };
}

export function exportEncryptedAuthSnapshot(
  syncSecret: string,
): EncryptedAuthSnapshot {
  const db = getDb();
  const entries = db
    .query<{ key: string; value: string; updated_at: number }, []>(
      "SELECT key, value, updated_at FROM auth_state ORDER BY key ASC",
    )
    .all();

  const payload: PlainAuthPayload = {
    schemaVersion: AUTH_SCHEMA_VERSION,
    exportedAt: Date.now(),
    entries,
  };

  const compressed = Buffer.from(
    Bun.gzipSync(Buffer.from(JSON.stringify(payload), "utf8")),
  );
  const key = deriveAesKey(syncSecret);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(compressed), cipher.final()]);
  const tag = cipher.getAuthTag();

  return {
    schemaVersion: AUTH_SCHEMA_VERSION,
    alg: "aes-256-gcm+gzip",
    iv: iv.toString("base64"),
    tag: tag.toString("base64"),
    data: encrypted.toString("base64"),
    entryCount: entries.length,
    exportedAt: payload.exportedAt,
  };
}

export function importEncryptedAuthSnapshot(
  snapshot: EncryptedAuthSnapshot,
  syncSecret: string,
): number {
  if (!snapshot || snapshot.schemaVersion !== AUTH_SCHEMA_VERSION) {
    throw new Error(
      `Unsupported auth snapshot schemaVersion: ${snapshot?.schemaVersion}`,
    );
  }

  const key = deriveAesKey(syncSecret);
  const iv = Buffer.from(snapshot.iv, "base64");
  const tag = Buffer.from(snapshot.tag, "base64");
  const ciphertext = Buffer.from(snapshot.data, "base64");

  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  const compressed = Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]);
  const plainJson = Buffer.from(Bun.gunzipSync(compressed)).toString("utf8");
  const payload = JSON.parse(plainJson) as PlainAuthPayload;

  if (
    payload.schemaVersion !== AUTH_SCHEMA_VERSION ||
    !Array.isArray(payload.entries)
  ) {
    throw new Error("Invalid decrypted auth snapshot structure");
  }

  if (payload.entries.length === 0) {
    return 0;
  }

  const db = getDb();
  const upsert = db.query(
    "INSERT OR REPLACE INTO auth_state (key, value, updated_at) VALUES (?1, ?2, ?3)",
  );

  const tx = db.transaction(() => {
    db.exec("DELETE FROM auth_state;");
    for (const row of payload.entries) {
      if (typeof row.key === "string" && typeof row.value === "string") {
        upsert.run(row.key, row.value, Number(row.updated_at) || Date.now());
      }
    }
  });
  tx();

  return payload.entries.length;
}

export async function pullRemoteAuthState(): Promise<boolean> {
  const cfg = getSyncConfig();
  if (!cfg.enabled) return false;

  try {
    const res = await fetch(`${cfg.hubUrl}/api/wabot/auth-sync`, {
      method: "GET",
      headers: {
        "x-ghost-secret": cfg.bridgeSecret,
        "x-wabot-device-id": cfg.deviceId,
      },
      signal: AbortSignal.timeout(10_000),
    });

    if (res.status === 404) {
      generateLog(
        { type: "info", system: "AuthSync" },
        "No remote auth snapshot yet on Erzysh Hub (using local SQLite).",
      );
      return false;
    }

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      lastError = `Pull failed HTTP ${res.status}: ${errText.slice(0, 120)}`;
      generateLog({ type: "warn", system: "AuthSync" }, lastError);
      return false;
    }

    const body = (await res.json()) as {
      ok?: boolean;
      epoch?: number;
      snapshot?: EncryptedAuthSnapshot | null;
    };

    if (!body.snapshot) {
      generateLog(
        { type: "info", system: "AuthSync" },
        "Remote auth store is empty (will upload after login).",
      );
      return false;
    }

    const count = importEncryptedAuthSnapshot(body.snapshot, cfg.syncSecret);
    lastPullAt = Date.now();
    lastError = null;
    generateLog(
      { type: "success", system: "AuthSync" },
      `Pulled encrypted auth snapshot (${count} keys, remote epoch ${body.epoch ?? "?"}) into wabot.sqlite.`,
    );
    return count > 0;
  } catch (error) {
    lastError = error instanceof Error ? error.message : String(error);
    generateLog(
      { type: "warn", system: "AuthSync" },
      `Failed to pull remote auth snapshot: ${lastError}`,
    );
    return false;
  }
}

export async function pullRemoteBotConfig(): Promise<boolean> {
  const cfg = getSyncConfig();
  if (!cfg.enabled) return false;

  try {
    const res = await fetch(`${cfg.hubUrl}/api/wabot/config`, {
      method: "GET",
      headers: {
        "x-ghost-secret": cfg.bridgeSecret,
        "x-wabot-device-id": cfg.deviceId,
      },
      signal: AbortSignal.timeout(8_000),
    });

    if (!res.ok) return false;
    const body = (await res.json()) as {
      ok?: boolean;
      config?: Partial<IConfig> | null;
    };
    if (!body.config) return false;

    await updateConfig(body.config);
    generateLog(
      { type: "info", system: "AuthSync" },
      "Synced remote Wabot config from Erzysh Hub.",
    );
    return true;
  } catch {
    return false;
  }
}

export function markAuthDirty(): void {
  const cfg = getSyncConfig();
  if (!cfg.enabled || fencedOut) return;

  dirty = true;
  if (firstDirtyAt === null) {
    firstDirtyAt = Date.now();
  }

  const elapsed = Date.now() - firstDirtyAt;
  if (elapsed >= MAX_WAIT_MS) {
    if (debounceTimer) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    void flushRemoteAuthState("max-wait");
    return;
  }

  if (debounceTimer) clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    void flushRemoteAuthState("debounce");
  }, DEBOUNCE_MS);
}

export async function flushRemoteAuthState(
  reason = "manual",
): Promise<boolean> {
  const cfg = getSyncConfig();
  if (!cfg.enabled || fencedOut) return false;
  if (debounceTimer) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
  if (flushing) return false;
  if (!dirty && reason !== "manual" && reason !== "shutdown") return true;

  flushing = true;
  try {
    const snapshot = exportEncryptedAuthSnapshot(cfg.syncSecret);
    if (snapshot.entryCount === 0 && reason !== "manual") {
      dirty = false;
      firstDirtyAt = null;
      return false;
    }

    const res = await fetch(`${cfg.hubUrl}/api/wabot/auth-sync`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        "x-ghost-secret": cfg.bridgeSecret,
      },
      body: JSON.stringify({
        deviceId: cfg.deviceId || "unknown",
        epoch: cfg.epoch,
        reason,
        snapshot,
      }),
      signal: AbortSignal.timeout(10_000),
    });

    if (res.status === 409) {
      fencedOut = true;
      dirty = false;
      firstDirtyAt = null;
      lastError = `Fenced out: local epoch ${cfg.epoch} is stale`;
      generateLog(
        { type: "error", system: "AuthSync" },
        `${lastError}. Stopping auth sync to prevent split-brain.`,
      );
      onFencedOutCallback?.();
      return false;
    }

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      lastError = `Push failed HTTP ${res.status}: ${errText.slice(0, 120)}`;
      generateLog({ type: "warn", system: "AuthSync" }, lastError);
      return false;
    }

    dirty = false;
    firstDirtyAt = null;
    lastSyncAt = Date.now();
    lastError = null;
    generateLog(
      { type: "info", system: "AuthSync" },
      `Synced ${snapshot.entryCount} encrypted auth keys (${reason}, epoch ${cfg.epoch}).`,
    );
    return true;
  } catch (error) {
    lastError = error instanceof Error ? error.message : String(error);
    generateLog(
      { type: "warn", system: "AuthSync" },
      `Auth sync push error (${reason}): ${lastError}`,
    );
    return false;
  } finally {
    flushing = false;
  }
}

import crypto from "node:crypto";
import { getDb } from "../services/database";
import { generateLog } from "../utils/logger";

const SNIPE_SCHEMA_VERSION = 1;
const DEBOUNCE_MS = 8_000;
const MAX_WAIT_MS = 25_000;
const MAX_SYNC_ENTRIES = 250;

export interface EncryptedSnipeSnapshot {
  schemaVersion: number;
  alg: "aes-256-gcm+gzip";
  iv: string;
  tag: string;
  data: string;
  entryCount: number;
  exportedAt: number;
}

interface SnipeSyncEntryRow {
  chat_jid: string;
  kind: string;
  message_id: string;
  sender_jid: string | null;
  sender_name: string | null;
  deleted_by_jid: string | null;
  media_type: string;
  text_preview: string | null;
  original_timestamp: number | null;
  captured_at: number;
  payload: string;
}

interface PlainSnipePayload {
  schemaVersion: number;
  exportedAt: number;
  entries: SnipeSyncEntryRow[];
}

let dirty = false;
let flushing = false;
let debounceTimer: ReturnType<typeof setTimeout> | null = null;
let firstDirtyAt: number | null = null;

function getSyncConfig() {
  const hubUrl = process.env.ERZYSH_HUB_URL?.trim().replace(/\/+$/, "") || "";
  const bridgeSecret = process.env.WABOT_BRIDGE_SECRET?.trim() || "";
  const syncSecret = process.env.WABOT_SYNC_SECRET?.trim() || bridgeSecret;
  const deviceId = process.env.WABOT_DEVICE_ID?.trim() || "";
  const enabled = Boolean(hubUrl && bridgeSecret && syncSecret);
  return { hubUrl, bridgeSecret, syncSecret, deviceId, enabled };
}

function deriveAesKey(secret: string): Buffer {
  return crypto
    .createHash("sha256")
    .update(`erzysh-wabot-snipe-v1:${secret}`)
    .digest();
}

export function exportEncryptedSnipeSnapshot(
  syncSecret: string,
): EncryptedSnipeSnapshot {
  const db = getDb();
  const entries = db
    .query<SnipeSyncEntryRow, [number]>(
      `SELECT chat_jid, kind, message_id, sender_jid, sender_name,
              deleted_by_jid, media_type, text_preview,
              original_timestamp, captured_at, payload
       FROM snipe_entries
       ORDER BY captured_at DESC, id DESC
       LIMIT ?1`,
    )
    .all(MAX_SYNC_ENTRIES);

  const payload: PlainSnipePayload = {
    schemaVersion: SNIPE_SCHEMA_VERSION,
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
    schemaVersion: SNIPE_SCHEMA_VERSION,
    alg: "aes-256-gcm+gzip",
    iv: iv.toString("base64"),
    tag: tag.toString("base64"),
    data: encrypted.toString("base64"),
    entryCount: entries.length,
    exportedAt: payload.exportedAt,
  };
}

export function importEncryptedSnipeSnapshot(
  snapshot: EncryptedSnipeSnapshot,
  syncSecret: string,
): number {
  if (!snapshot || snapshot.schemaVersion !== SNIPE_SCHEMA_VERSION) {
    throw new Error(
      `Unsupported snipe snapshot schemaVersion: ${snapshot?.schemaVersion}`,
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
  const payload = JSON.parse(plainJson) as PlainSnipePayload;

  if (
    payload.schemaVersion !== SNIPE_SCHEMA_VERSION ||
    !Array.isArray(payload.entries)
  ) {
    throw new Error("Invalid decrypted snipe snapshot structure");
  }

  if (payload.entries.length === 0) return 0;

  const db = getDb();
  const insertIgnore = db.query(
    `INSERT OR IGNORE INTO snipe_entries (
       chat_jid, kind, message_id, sender_jid, sender_name,
       deleted_by_jid, media_type, text_preview,
       original_timestamp, captured_at, payload
     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)`,
  );

  let inserted = 0;
  const tx = db.transaction(() => {
    for (const row of payload.entries) {
      if (!row?.chat_jid || !row?.kind || !row?.message_id || !row?.payload) {
        continue;
      }
      const res = insertIgnore.run(
        row.chat_jid,
        row.kind,
        row.message_id,
        row.sender_jid ?? null,
        row.sender_name ?? null,
        row.deleted_by_jid ?? null,
        row.media_type || "other",
        row.text_preview ?? null,
        row.original_timestamp ?? null,
        Number(row.captured_at) || Date.now(),
        row.payload,
      );
      inserted += res.changes;
    }
  });
  tx();

  return inserted;
}

export async function pullRemoteSnipeEntries(): Promise<number> {
  const cfg = getSyncConfig();
  if (!cfg.enabled) return 0;

  try {
    const res = await fetch(`${cfg.hubUrl}/api/wabot/snipe-sync`, {
      method: "GET",
      headers: {
        "x-ghost-secret": cfg.bridgeSecret,
        "x-wabot-device-id": cfg.deviceId,
      },
      signal: AbortSignal.timeout(10_000),
    });

    if (res.status === 404) return 0;
    if (!res.ok) {
      generateLog(
        { type: "warn", system: "SnipeSync" },
        `Pull failed HTTP ${res.status}`,
      );
      return 0;
    }

    const body = (await res.json()) as {
      ok?: boolean;
      snapshot?: EncryptedSnipeSnapshot | null;
    };
    if (!body.snapshot) return 0;

    const inserted = importEncryptedSnipeSnapshot(
      body.snapshot,
      cfg.syncSecret,
    );
    if (inserted > 0) {
      generateLog(
        { type: "success", system: "SnipeSync" },
        `Merged ${inserted} new snipe entries from Erzysh Hub.`,
      );
    }
    return inserted;
  } catch (error) {
    generateLog(
      { type: "warn", system: "SnipeSync" },
      `Failed to pull remote snipe entries: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    return 0;
  }
}

export function markSnipeDirty(): void {
  const cfg = getSyncConfig();
  if (!cfg.enabled) return;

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
    void flushRemoteSnipeEntries("max-wait");
    return;
  }

  if (debounceTimer) clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    void flushRemoteSnipeEntries("debounce");
  }, DEBOUNCE_MS);
}

export async function flushRemoteSnipeEntries(
  reason = "manual",
): Promise<boolean> {
  const cfg = getSyncConfig();
  if (!cfg.enabled) return false;
  if (debounceTimer) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
  if (flushing) return false;
  if (!dirty && reason !== "manual" && reason !== "shutdown") return true;

  flushing = true;
  try {
    const snapshot = exportEncryptedSnipeSnapshot(cfg.syncSecret);
    if (snapshot.entryCount === 0) {
      dirty = false;
      firstDirtyAt = null;
      return true;
    }

    const res = await fetch(`${cfg.hubUrl}/api/wabot/snipe-sync`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        "x-ghost-secret": cfg.bridgeSecret,
      },
      body: JSON.stringify({
        deviceId: cfg.deviceId || "unknown",
        reason,
        snapshot,
      }),
      signal: AbortSignal.timeout(10_000),
    });

    if (!res.ok) {
      generateLog(
        { type: "warn", system: "SnipeSync" },
        `Push failed HTTP ${res.status} (${reason})`,
      );
      return false;
    }

    dirty = false;
    firstDirtyAt = null;
    generateLog(
      { type: "info", system: "SnipeSync" },
      `Synced ${snapshot.entryCount} encrypted snipe entries (${reason}).`,
    );
    return true;
  } catch (error) {
    generateLog(
      { type: "warn", system: "SnipeSync" },
      `Snipe sync push error (${reason}): ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    return false;
  } finally {
    flushing = false;
  }
}

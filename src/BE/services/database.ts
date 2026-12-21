import { Database } from "bun:sqlite";
import path from "node:path";
import { generateLog } from "../utils/logger";

const DB_PATH = process.env.DB_PATH || path.join(process.cwd(), "wabot.sqlite");

let dbInstance: Database | null = null;

export function getDb(): Database {
  if (dbInstance) return dbInstance;

  const db = new Database(DB_PATH, { create: true });
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA synchronous = NORMAL;");
  db.exec("PRAGMA temp_store = MEMORY;");
  db.exec("PRAGMA busy_timeout = 5000;");

  db.exec(`
    CREATE TABLE IF NOT EXISTS auth_state (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      remote_jid TEXT,
      from_me INTEGER DEFAULT 0,
      timestamp INTEGER,
      payload TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_messages_ts ON messages(timestamp DESC);
    CREATE INDEX IF NOT EXISTS idx_messages_jid ON messages(remote_jid);

    CREATE TABLE IF NOT EXISTS command_stats (
      command TEXT PRIMARY KEY,
      count INTEGER NOT NULL DEFAULT 0,
      last_used INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS snipe_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      chat_jid TEXT NOT NULL,
      kind TEXT NOT NULL,
      message_id TEXT NOT NULL,
      sender_jid TEXT,
      sender_name TEXT,
      deleted_by_jid TEXT,
      media_type TEXT NOT NULL,
      text_preview TEXT,
      original_timestamp INTEGER,
      captured_at INTEGER NOT NULL,
      payload TEXT NOT NULL,
      UNIQUE(chat_jid, kind, message_id)
    );

    CREATE INDEX IF NOT EXISTS idx_snipe_chat_kind_time
      ON snipe_entries(chat_jid, kind, captured_at DESC, id DESC);

    CREATE TABLE IF NOT EXISTS erzysh_sessions (
      wa_id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      username TEXT NOT NULL,
      is_admin INTEGER NOT NULL DEFAULT 0,
      email TEXT,
      title TEXT,
      description TEXT,
      session_cookie TEXT,
      logged_in_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_erzysh_sessions_userid
      ON erzysh_sessions(user_id);

    CREATE TABLE IF NOT EXISTS gemini_quota_state (
      key_hash TEXT NOT NULL,
      model TEXT NOT NULL,
      cooldown_until INTEGER NOT NULL,
      reason TEXT,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (key_hash, model)
    );

    CREATE TABLE IF NOT EXISTS restart_notices (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      chat_jid TEXT NOT NULL,
      message_key_json TEXT,
      kind TEXT NOT NULL,
      started_at INTEGER NOT NULL
    );
  `);

  // Migrasi ringan kolom blob stiker untuk snipe_entries lama
  const snipeCols = db
    .query<{ name: string }, []>("PRAGMA table_info(snipe_entries)")
    .all()
    .map((c) => c.name);
  if (!snipeCols.includes("media_blob")) {
    db.exec("ALTER TABLE snipe_entries ADD COLUMN media_blob BLOB;");
  }
  if (!snipeCols.includes("audio_blob")) {
    db.exec("ALTER TABLE snipe_entries ADD COLUMN audio_blob BLOB;");
  }

  dbInstance = db;
  generateLog(
    { type: "info", system: "SQLite" },
    `Database initialized at ${DB_PATH} (WAL mode).`,
  );
  return db;
}

export function recordCommandUsage(commandName: string): void {
  const db = getDb();
  db.query(
    `INSERT INTO command_stats (command, count, last_used)
     VALUES (?1, 1, ?2)
     ON CONFLICT(command) DO UPDATE SET
       count = count + 1,
       last_used = excluded.last_used`,
  ).run(commandName, Date.now());
}

export function getCommandStats(): Array<{
  command: string;
  count: number;
  last_used: number;
}> {
  const db = getDb();
  return db
    .query(
      "SELECT command, count, last_used FROM command_stats ORDER BY count DESC, last_used DESC",
    )
    .all() as Array<{ command: string; count: number; last_used: number }>;
}

export function getDbStats(): {
  path: string;
  sizeBytes: number;
  authKeys: number;
  messages: number;
  totalCommandsRun: number;
} {
  const db = getDb();
  const authRow = db
    .query("SELECT COUNT(*) as total FROM auth_state")
    .get() as { total: number };
  const msgRow = db.query("SELECT COUNT(*) as total FROM messages").get() as {
    total: number;
  };
  const cmdRow = db
    .query("SELECT COALESCE(SUM(count), 0) as total FROM command_stats")
    .get() as { total: number };

  const file = Bun.file(DB_PATH);
  return {
    path: DB_PATH,
    sizeBytes: file.size,
    authKeys: authRow?.total ?? 0,
    messages: msgRow?.total ?? 0,
    totalCommandsRun: cmdRow?.total ?? 0,
  };
}

export function closeDatabase(): void {
  if (dbInstance) {
    try {
      dbInstance.exec("PRAGMA wal_checkpoint(TRUNCATE);");
      dbInstance.close();
      dbInstance = null;
      generateLog(
        { type: "info", system: "SQLite" },
        "Database closed cleanly.",
      );
    } catch (error) {
      generateLog(
        { type: "error", system: "SQLite" },
        "Error closing SQLite database:",
        error,
      );
    }
  }
}

export interface GeminiQuotaRow {
  key_hash: string;
  model: string;
  cooldown_until: number;
  reason: string | null;
  updated_at: number;
}

export function getActiveGeminiQuotaStates(now = Date.now()): GeminiQuotaRow[] {
  const db = getDb();
  return db
    .query(
      "SELECT key_hash, model, cooldown_until, reason, updated_at FROM gemini_quota_state WHERE cooldown_until > ?1",
    )
    .all(now) as GeminiQuotaRow[];
}

export function upsertGeminiQuotaState(
  keyHash: string,
  model: string,
  cooldownUntil: number,
  reason: string,
): void {
  const db = getDb();
  db.query(
    `INSERT INTO gemini_quota_state (key_hash, model, cooldown_until, reason, updated_at)
     VALUES (?1, ?2, ?3, ?4, ?5)
     ON CONFLICT(key_hash, model) DO UPDATE SET
       cooldown_until = excluded.cooldown_until,
       reason = excluded.reason,
       updated_at = excluded.updated_at`,
  ).run(keyHash, model, cooldownUntil, reason, Date.now());
}

export function deleteGeminiQuotaState(keyHash: string, model: string): void {
  const db = getDb();
  db.query(
    "DELETE FROM gemini_quota_state WHERE key_hash = ?1 AND model = ?2",
  ).run(keyHash, model);
}

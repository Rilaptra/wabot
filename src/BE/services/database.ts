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
  `);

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

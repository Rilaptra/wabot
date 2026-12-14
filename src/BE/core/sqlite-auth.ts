import {
  BufferJSON,
  initAuthCreds,
  proto,
  type AuthenticationCreds,
  type AuthenticationState,
  type SignalDataSet,
  type SignalDataTypeMap,
} from "@whiskeysockets/baileys";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { getDb } from "../services/database";
import { generateLog } from "../utils/logger";
import { markAuthDirty } from "./auth-sync";

const CREDS_KEY = "creds";

function migrateLegacyMultiFileAuthIfNeeded(legacyDir: string): void {
  const db = getDb();
  const existingCreds = db
    .query("SELECT 1 FROM auth_state WHERE key = ?1")
    .get(CREDS_KEY);

  if (existingCreds || !existsSync(legacyDir)) return;

  const credsFile = path.join(legacyDir, "creds.json");
  if (!existsSync(credsFile)) return;

  try {
    const files = readdirSync(legacyDir).filter((f) => f.endsWith(".json"));
    const upsert = db.query(
      "INSERT OR REPLACE INTO auth_state (key, value, updated_at) VALUES (?1, ?2, ?3)",
    );
    const now = Date.now();

    const tx = db.transaction(() => {
      for (const file of files) {
        const raw = readFileSync(path.join(legacyDir, file), "utf-8");
        const keyName =
          file === "creds.json"
            ? CREDS_KEY
            : file
                .replace(/\.json$/, "")
                .replace(/__/, "/")
                .replace(/--/, ":");
        upsert.run(keyName, raw, now);
      }
    });

    tx();
    generateLog(
      { type: "success", system: "SQLiteAuth" },
      `Migrated ${files.length} legacy auth files from ${legacyDir} into wabot.sqlite.`,
    );
  } catch (error) {
    generateLog(
      { type: "warn", system: "SQLiteAuth" },
      "Failed to migrate legacy auth folder (starting fresh):",
      error,
    );
  }
}

export async function useSQLiteAuthState(
  legacyDir = path.join(process.cwd(), "baileys_auth_session"),
): Promise<{
  state: AuthenticationState;
  saveCreds: () => Promise<void>;
  clearAuthState: () => void;
}> {
  const db = getDb();
  migrateLegacyMultiFileAuthIfNeeded(legacyDir);

  const selectStmt = db.query<{ value: string }, [string]>(
    "SELECT value FROM auth_state WHERE key = ?1",
  );
  const upsertStmt = db.query(
    "INSERT OR REPLACE INTO auth_state (key, value, updated_at) VALUES (?1, ?2, ?3)",
  );
  const deleteStmt = db.query("DELETE FROM auth_state WHERE key = ?1");

  const readData = <T>(key: string): T | null => {
    const row = selectStmt.get(key);
    if (!row) return null;
    try {
      return JSON.parse(row.value, BufferJSON.reviver) as T;
    } catch {
      return null;
    }
  };

  const writeData = (key: string, data: unknown): void => {
    upsertStmt.run(key, JSON.stringify(data, BufferJSON.replacer), Date.now());
    markAuthDirty();
  };

  const creds: AuthenticationCreds =
    readData<AuthenticationCreds>(CREDS_KEY) || initAuthCreds();

  const state: AuthenticationState = {
    creds,
    keys: {
      get: async <T extends keyof SignalDataTypeMap>(
        type: T,
        ids: string[],
      ): Promise<{ [id: string]: SignalDataTypeMap[T] }> => {
        const result: { [id: string]: SignalDataTypeMap[T] } = {};
        for (const id of ids) {
          let value = readData<SignalDataTypeMap[T]>(`${type}:${id}`);
          if (type === "app-state-sync-key" && value) {
            value = proto.Message.AppStateSyncKeyData.fromObject(
              value as Record<string, unknown>,
            ) as unknown as SignalDataTypeMap[T];
          }
          if (value !== null && value !== undefined) {
            result[id] = value;
          }
        }
        return result;
      },
      set: async (data: SignalDataSet): Promise<void> => {
        const now = Date.now();
        const tx = db.transaction(() => {
          for (const category of Object.keys(data) as Array<
            keyof SignalDataSet
          >) {
            const entries = data[category];
            if (!entries) continue;
            for (const id of Object.keys(entries)) {
              const value = entries[id];
              const key = `${category}:${id}`;
              if (value === null || value === undefined) {
                deleteStmt.run(key);
              } else {
                upsertStmt.run(
                  key,
                  JSON.stringify(value, BufferJSON.replacer),
                  now,
                );
              }
            }
          }
        });
        tx();
        markAuthDirty();
      },
    },
  };

  const saveCreds = async (): Promise<void> => {
    writeData(CREDS_KEY, state.creds);
  };

  const clearAuthState = (): void => {
    db.exec("DELETE FROM auth_state;");
    generateLog(
      { type: "warn", system: "SQLiteAuth" },
      "SQLite auth_state cleared.",
    );
  };

  return { state, saveCreds, clearAuthState };
}

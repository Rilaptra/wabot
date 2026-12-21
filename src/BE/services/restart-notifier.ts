import type { WAMessage, WAMessageKey } from "@whiskeysockets/baileys";
import pkg from "../../../package.json";
import { generateLog } from "../utils/logger";
import { getDb } from "./database";
import { Messages } from "./message-store";

export type RestartNoticeKind = "wabot" | "ghost" | "all" | "update";

interface RestartNoticeRow {
  id: number;
  chat_jid: string;
  message_key_json: string | null;
  kind: RestartNoticeKind;
  started_at: number;
}

const MAX_AGE_MS = 10 * 60_000;

export class RestartNotifier {
  private static isFlushing = false;

  public static schedule(
    chatJid: string,
    sentMsg: WAMessage | undefined,
    kind: RestartNoticeKind,
  ): number | null {
    try {
      const db = getDb();
      const now = Date.now();
      db.query("DELETE FROM restart_notices WHERE started_at < ?1").run(
        now - MAX_AGE_MS,
      );
      const messageKeyJson = sentMsg?.key ? JSON.stringify(sentMsg.key) : null;
      const res = db
        .query(
          `INSERT INTO restart_notices (chat_jid, message_key_json, kind, started_at)
           VALUES (?1, ?2, ?3, ?4)`,
        )
        .run(chatJid, messageKeyJson, kind, now);
      return Number(res.lastInsertRowid);
    } catch (error) {
      generateLog(
        { type: "warn", system: "RestartNotifier" },
        "Gagal menyimpan restart notice ke SQLite:",
        error,
      );
      return null;
    }
  }

  public static cancel(id: number | null): void {
    if (id === null) return;
    try {
      getDb().query("DELETE FROM restart_notices WHERE id = ?1").run(id);
    } catch {
      // Ignore cancel errors
    }
  }

  public static async flushOnOpen(): Promise<void> {
    if (this.isFlushing) return;
    this.isFlushing = true;
    try {
      const db = getDb();
      const rows = db
        .query<RestartNoticeRow, []>(
          "SELECT id, chat_jid, message_key_json, kind, started_at FROM restart_notices ORDER BY id ASC",
        )
        .all();

      if (rows.length === 0) return;
      db.exec("DELETE FROM restart_notices;");

      const now = Date.now();
      const activeRows = rows.filter(
        (row) => now - row.started_at <= MAX_AGE_MS,
      );
      if (activeRows.length === 0) return;

      await Bun.sleep(1500);

      const version = pkg.version || "unknown";

      for (const row of activeRows) {
        const elapsedSec = Math.max(
          1,
          Math.round((Date.now() - row.started_at) / 1000),
        );
        const title =
          row.kind === "update"
            ? "✅ *Wabot berhasil diperbarui & sudah online kembali!*"
            : row.kind === "ghost" || row.kind === "all"
              ? "✅ *Ghost Agent & Wabot sudah online kembali!*"
              : "✅ *Wabot sudah online kembali!*";
        const text = `${title}\n⏱️ Waktu restart: *${elapsedSec} detik* • Versi: \`v${version}\``;

        let edited = false;
        if (row.message_key_json) {
          try {
            const key = JSON.parse(row.message_key_json) as WAMessageKey;
            if (key?.id) {
              await Messages.send(row.chat_jid, { text, edit: key });
              edited = true;
            }
          } catch (error) {
            generateLog(
              { type: "warn", system: "RestartNotifier" },
              `Gagal mengedit pesan restart #${row.id}, fallback ke pesan baru:`,
              error,
            );
          }
        }

        if (!edited) {
          try {
            await Messages.send(row.chat_jid, { text });
          } catch (error) {
            generateLog(
              { type: "warn", system: "RestartNotifier" },
              `Gagal mengirim notifikasi restart selesai #${row.id}:`,
              error,
            );
          }
        }
      }
    } catch (error) {
      generateLog(
        { type: "warn", system: "RestartNotifier" },
        "Gagal memproses restart_notices saat connection open:",
        error,
      );
    } finally {
      this.isFlushing = false;
    }
  }
}

import {
  BufferJSON,
  extractMessageContent,
  type WAMessage,
  type proto,
} from "@whiskeysockets/baileys";
import { getDb } from "./database";
import { generateLog } from "../utils/logger";

export type SnipeKind = "deleted" | "viewonce";
export type SnipeMediaType =
  "text" | "image" | "video" | "audio" | "sticker" | "document" | "other";

export interface SnipeEntry {
  id: number;
  chatJid: string;
  kind: SnipeKind;
  messageId: string;
  senderJid: string | null;
  senderName: string | null;
  deletedByJid: string | null;
  mediaType: SnipeMediaType;
  textPreview: string;
  originalTimestamp: number | null;
  capturedAt: number;
  message: WAMessage;
}

export interface UnwrappedViewOnce {
  mediaType: "image" | "video" | "audio";
  innerMessage: proto.IMessage;
  caption: string;
}

const MAX_ENTRIES_PER_CHAT_KIND = 30;

/**
 * Membuka lapisan ephemeral/viewOnce untuk mendeteksi media sekali lihat (gambar/video/audio).
 */
export function unwrapViewOnceMessage(
  rawMsg: proto.IMessage | null | undefined,
): UnwrappedViewOnce | null {
  if (!rawMsg) return null;

  let current: proto.IMessage | null | undefined = rawMsg;
  if (current.ephemeralMessage?.message) {
    current = current.ephemeralMessage.message;
  }

  const voContainer =
    current?.viewOnceMessage?.message ||
    current?.viewOnceMessageV2?.message ||
    current?.viewOnceMessageV2Extension?.message;

  const target = voContainer || current;
  if (!target) return null;

  const isExplicitViewOnce = Boolean(voContainer);

  if (
    target.imageMessage &&
    (isExplicitViewOnce || target.imageMessage.viewOnce)
  ) {
    return {
      mediaType: "image",
      innerMessage: {
        imageMessage: { ...target.imageMessage, viewOnce: false },
      },
      caption: target.imageMessage.caption || "",
    };
  }

  if (
    target.videoMessage &&
    (isExplicitViewOnce || target.videoMessage.viewOnce)
  ) {
    return {
      mediaType: "video",
      innerMessage: {
        videoMessage: { ...target.videoMessage, viewOnce: false },
      },
      caption: target.videoMessage.caption || "",
    };
  }

  if (
    target.audioMessage &&
    (isExplicitViewOnce || target.audioMessage.viewOnce)
  ) {
    return {
      mediaType: "audio",
      innerMessage: {
        audioMessage: { ...target.audioMessage, viewOnce: false },
      },
      caption: "",
    };
  }

  return null;
}

/**
 * Mengekstrak tipe media dan pratinjau teks dari sebuah WAMessage.
 */
export function extractMessageSummary(msg: WAMessage): {
  mediaType: SnipeMediaType;
  textPreview: string;
} {
  const vo = unwrapViewOnceMessage(msg.message);
  if (vo) {
    return {
      mediaType: vo.mediaType,
      textPreview: vo.caption || `[Sekali Lihat: ${vo.mediaType}]`,
    };
  }

  const content = extractMessageContent(msg.message);
  if (!content) {
    return { mediaType: "other", textPreview: "" };
  }

  if (content.imageMessage) {
    return {
      mediaType: "image",
      textPreview: content.imageMessage.caption || "",
    };
  }
  if (content.videoMessage) {
    return {
      mediaType: "video",
      textPreview: content.videoMessage.caption || "",
    };
  }
  if (content.stickerMessage) {
    return { mediaType: "sticker", textPreview: "[Stiker]" };
  }
  if (content.audioMessage) {
    return {
      mediaType: "audio",
      textPreview: content.audioMessage.ptt ? "[Voice Note]" : "[Audio]",
    };
  }
  if (content.documentMessage) {
    return {
      mediaType: "document",
      textPreview:
        content.documentMessage.caption ||
        content.documentMessage.fileName ||
        "[Dokumen]",
    };
  }

  const text = content.conversation || content.extendedTextMessage?.text || "";
  if (text) {
    return { mediaType: "text", textPreview: text };
  }

  return { mediaType: "other", textPreview: "[Pesan non-teks]" };
}

function getNumericTimestamp(ts: WAMessage["messageTimestamp"]): number | null {
  if (ts === null || ts === undefined) return null;
  const num = typeof ts === "number" ? ts : Number(ts);
  return Number.isFinite(num) && num > 0 ? num : null;
}

interface SnipeDbRow {
  id: number;
  chat_jid: string;
  kind: SnipeKind;
  message_id: string;
  sender_jid: string | null;
  sender_name: string | null;
  deleted_by_jid: string | null;
  media_type: SnipeMediaType;
  text_preview: string | null;
  original_timestamp: number | null;
  captured_at: number;
  payload: string;
}

function mapRow(row: SnipeDbRow): SnipeEntry | null {
  try {
    const parsed = JSON.parse(row.payload, BufferJSON.reviver) as WAMessage;
    return {
      id: row.id,
      chatJid: row.chat_jid,
      kind: row.kind,
      messageId: row.message_id,
      senderJid: row.sender_jid,
      senderName: row.sender_name,
      deletedByJid: row.deleted_by_jid,
      mediaType: row.media_type,
      textPreview: row.text_preview ?? "",
      originalTimestamp: row.original_timestamp,
      capturedAt: row.captured_at,
      message: parsed,
    };
  } catch (error) {
    generateLog(
      { type: "error", system: "SnipeStore" },
      `Gagal parse payload snipe #${row.id}:`,
      error,
    );
    return null;
  }
}

export class SnipeStore {
  private static pruneChat(chatJid: string, kind: SnipeKind): void {
    try {
      const db = getDb();
      db.query(
        `DELETE FROM snipe_entries
         WHERE chat_jid = ?1 AND kind = ?2
           AND id NOT IN (
             SELECT id FROM snipe_entries
             WHERE chat_jid = ?1 AND kind = ?2
             ORDER BY captured_at DESC, id DESC
             LIMIT ?3
           )`,
      ).run(chatJid, kind, MAX_ENTRIES_PER_CHAT_KIND);
    } catch {
      // Ignore prune errors
    }
  }

  private static save(
    chatJid: string,
    kind: SnipeKind,
    msg: WAMessage,
    deletedByJid?: string | null,
  ): void {
    const messageId = msg.key?.id;
    if (!chatJid || !messageId || !msg.message) return;

    const { mediaType, textPreview } = extractMessageSummary(msg);
    const senderJid =
      msg.key.participant ||
      (msg.key.fromMe ? "me" : msg.key.remoteJid) ||
      null;
    const senderName = msg.pushName || null;
    const originalTimestamp = getNumericTimestamp(msg.messageTimestamp);
    const capturedAt = Date.now();

    const payload = JSON.stringify(
      {
        key: msg.key,
        message: msg.message,
        messageTimestamp: msg.messageTimestamp,
        pushName: msg.pushName,
      },
      BufferJSON.replacer,
    );

    try {
      const db = getDb();
      db.query(
        `INSERT OR REPLACE INTO snipe_entries (
           chat_jid, kind, message_id, sender_jid, sender_name,
           deleted_by_jid, media_type, text_preview,
           original_timestamp, captured_at, payload
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)`,
      ).run(
        chatJid,
        kind,
        messageId,
        senderJid,
        senderName,
        deletedByJid ?? null,
        mediaType,
        textPreview.slice(0, 500),
        originalTimestamp,
        capturedAt,
        payload,
      );
      this.pruneChat(chatJid, kind);
    } catch (error) {
      generateLog(
        { type: "error", system: "SnipeStore" },
        `Gagal menyimpan snipe (${kind}) untuk ${chatJid}:`,
        error,
      );
    }
  }

  public static recordDeleted(
    chatJid: string,
    originalMsg: WAMessage,
    deletedByJid?: string | null,
  ): void {
    this.save(chatJid, "deleted", originalMsg, deletedByJid);
  }

  public static recordViewOnce(chatJid: string, msg: WAMessage): void {
    this.save(chatJid, "viewonce", msg, null);
  }

  public static getEntry(
    chatJid: string,
    kind: SnipeKind,
    index1Based = 1,
  ): SnipeEntry | null {
    const offset = Math.max(0, index1Based - 1);
    const db = getDb();
    const row = db
      .query<SnipeDbRow, [string, string, number]>(
        `SELECT * FROM snipe_entries
         WHERE chat_jid = ?1 AND kind = ?2
         ORDER BY captured_at DESC, id DESC
         LIMIT 1 OFFSET ?3`,
      )
      .get(chatJid, kind, offset);
    return row ? mapRow(row) : null;
  }

  public static listEntries(
    chatJid: string,
    kind: SnipeKind,
    limit = 10,
  ): SnipeEntry[] {
    const db = getDb();
    const rows = db
      .query<SnipeDbRow, [string, string, number]>(
        `SELECT * FROM snipe_entries
         WHERE chat_jid = ?1 AND kind = ?2
         ORDER BY captured_at DESC, id DESC
         LIMIT ?3`,
      )
      .all(chatJid, kind, Math.max(1, Math.min(limit, 30)));
    return rows.map(mapRow).filter((e): e is SnipeEntry => e !== null);
  }

  public static count(chatJid: string, kind: SnipeKind): number {
    const db = getDb();
    const row = db
      .query<{ total: number }, [string, string]>(
        "SELECT COUNT(*) as total FROM snipe_entries WHERE chat_jid = ?1 AND kind = ?2",
      )
      .get(chatJid, kind);
    return row?.total ?? 0;
  }

  public static clearChat(chatJid: string, kind?: SnipeKind): number {
    const db = getDb();
    if (kind) {
      const res = db
        .query("DELETE FROM snipe_entries WHERE chat_jid = ?1 AND kind = ?2")
        .run(chatJid, kind);
      return res.changes;
    }
    const res = db
      .query("DELETE FROM snipe_entries WHERE chat_jid = ?1")
      .run(chatJid);
    return res.changes;
  }
}

import {
  BufferJSON,
  downloadMediaMessage,
  extractMessageContent,
  type WAMessage,
  type proto,
} from "@whiskeysockets/baileys";
import { markSnipeDirty } from "../core/snipe-sync";
import { getDb } from "./database";
import { generateLog } from "../utils/logger";

export type SnipeKind = "deleted" | "viewonce";
export type SnipeMediaType =
  "text" | "image" | "video" | "audio" | "sticker" | "document" | "other";

export type StickerMessageWithAudio = proto.Message.IStickerMessage & {
  audioMessage?: proto.Message.IAudioMessage;
};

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
  mediaBlob: Buffer | null;
  audioBlob: Buffer | null;
}

export interface UnwrappedViewOnce {
  mediaType: "image" | "video" | "audio";
  innerMessage: proto.IMessage;
  caption: string;
}

export interface SnipeChatSummary {
  chatJid: string;
  deletedCount: number;
  viewOnceCount: number;
  lastCapturedAt: number;
  lastSenderName: string | null;
}

interface SnipeChatSummaryRow {
  chat_jid: string;
  deleted_count: number;
  viewonce_count: number;
  last_captured_at: number;
  last_sender_name: string | null;
}

const MAX_ENTRIES_PER_CHAT_KIND = 100;
const MAX_CACHED_BLOB_BYTES = 2 * 1024 * 1024;

/**
 * Mengekstrak stickerMessage dari pesan stiker biasa, ephemeral, maupun audioStickerMessage (Sound Sticker).
 */
export function extractStickerFromMessage(
  msg: WAMessage | null | undefined,
): { wrapped: WAMessage; sticker: StickerMessageWithAudio } | null {
  if (!msg?.message) return null;

  const raw = msg.message as Record<string, unknown>;
  const audioSticker = (
    raw.audioStickerMessage as
      { message?: { stickerMessage?: StickerMessageWithAudio } } | undefined
  )?.message?.stickerMessage;

  if (audioSticker) {
    return {
      wrapped: {
        ...msg,
        message: { stickerMessage: audioSticker },
      } as WAMessage,
      sticker: audioSticker,
    };
  }

  const content = extractMessageContent(msg.message);
  const extractedSticker = content?.stickerMessage as
    StickerMessageWithAudio | undefined;
  if (extractedSticker) {
    return {
      wrapped: {
        ...msg,
        message: { stickerMessage: extractedSticker },
      } as WAMessage,
      sticker: extractedSticker,
    };
  }

  if (msg.message.stickerMessage) {
    return {
      wrapped: msg,
      sticker: msg.message.stickerMessage as StickerMessageWithAudio,
    };
  }

  return null;
}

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

  const stickerInfo = extractStickerFromMessage(msg);
  if (stickerInfo) {
    const hasSound = Boolean(stickerInfo.sticker.audioMessage);
    const isAnim = Boolean(stickerInfo.sticker.isAnimated);
    const label = hasSound
      ? isAnim
        ? "[Sound Sticker Animasi]"
        : "[Sound Sticker]"
      : isAnim
        ? "[Stiker Animasi]"
        : "[Stiker]";
    return { mediaType: "sticker", textPreview: label };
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
  media_blob: Uint8Array | null;
  audio_blob: Uint8Array | null;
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
      mediaBlob: row.media_blob ? Buffer.from(row.media_blob) : null,
      audioBlob: row.audio_blob ? Buffer.from(row.audio_blob) : null,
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

function normalizeChatJids(chatJid: string | string[]): string[] {
  const list = Array.isArray(chatJid) ? chatJid : [chatJid];
  return [...new Set(list.map((j) => j.trim()).filter(Boolean))];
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
      markSnipeDirty();
    } catch (error) {
      generateLog(
        { type: "error", system: "SnipeStore" },
        `Gagal menyimpan snipe (${kind}) untuk ${chatJid}:`,
        error,
      );
    }
  }

  private static async cacheStickerMedia(
    chatJid: string,
    kind: SnipeKind,
    messageId: string,
    msg: WAMessage,
  ): Promise<void> {
    const stickerInfo = extractStickerFromMessage(msg);
    if (!stickerInfo) return;

    try {
      const stickerBuf = (await downloadMediaMessage(
        stickerInfo.wrapped,
        "buffer",
        {},
      )) as Buffer;

      let audioBuf: Buffer | null = null;
      if (stickerInfo.sticker.audioMessage) {
        try {
          const audioWrapper: WAMessage = {
            key: stickerInfo.wrapped.key,
            message: { audioMessage: stickerInfo.sticker.audioMessage },
          };
          audioBuf = (await downloadMediaMessage(
            audioWrapper,
            "buffer",
            {},
          )) as Buffer;
        } catch {
          audioBuf = null;
        }
      }

      const validMedia =
        stickerBuf &&
        stickerBuf.length > 0 &&
        stickerBuf.length <= MAX_CACHED_BLOB_BYTES
          ? stickerBuf
          : null;
      const validAudio =
        audioBuf &&
        audioBuf.length > 0 &&
        audioBuf.length <= MAX_CACHED_BLOB_BYTES
          ? audioBuf
          : null;

      if (!validMedia && !validAudio) return;

      const db = getDb();
      db.query(
        `UPDATE snipe_entries
         SET media_blob = COALESCE(?1, media_blob),
             audio_blob = COALESCE(?2, audio_blob)
         WHERE chat_jid = ?3 AND kind = ?4 AND message_id = ?5`,
      ).run(validMedia, validAudio, chatJid, kind, messageId);
    } catch (error) {
      generateLog(
        { type: "warn", system: "SnipeStore" },
        `Gagal cache media stiker untuk snipe ${messageId}:`,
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
    if (originalMsg.key?.id && extractStickerFromMessage(originalMsg)) {
      void this.cacheStickerMedia(
        chatJid,
        "deleted",
        originalMsg.key.id,
        originalMsg,
      );
    }
  }

  public static recordViewOnce(chatJid: string, msg: WAMessage): void {
    this.save(chatJid, "viewonce", msg, null);
  }

  public static getEntry(
    chatJid: string | string[],
    kind: SnipeKind,
    index1Based = 1,
  ): SnipeEntry | null {
    const jids = normalizeChatJids(chatJid);
    if (jids.length === 0) return null;
    const offset = Math.max(0, index1Based - 1);
    const placeholders = jids.map((_, i) => `?${i + 1}`).join(", ");
    const kindIdx = jids.length + 1;
    const offsetIdx = jids.length + 2;
    const db = getDb();
    const row = db
      .query<SnipeDbRow, (string | number)[]>(
        `SELECT * FROM snipe_entries
         WHERE chat_jid IN (${placeholders}) AND kind = ?${kindIdx}
         ORDER BY captured_at DESC, id DESC
         LIMIT 1 OFFSET ?${offsetIdx}`,
      )
      .get(...jids, kind, offset);
    return row ? mapRow(row) : null;
  }

  public static listEntries(
    chatJid: string | string[],
    kind: SnipeKind,
    limit = 10,
  ): SnipeEntry[] {
    const jids = normalizeChatJids(chatJid);
    if (jids.length === 0) return [];
    const placeholders = jids.map((_, i) => `?${i + 1}`).join(", ");
    const kindIdx = jids.length + 1;
    const limitIdx = jids.length + 2;
    const db = getDb();
    const rows = db
      .query<SnipeDbRow, (string | number)[]>(
        `SELECT * FROM snipe_entries
         WHERE chat_jid IN (${placeholders}) AND kind = ?${kindIdx}
         ORDER BY captured_at DESC, id DESC
         LIMIT ?${limitIdx}`,
      )
      .all(
        ...jids,
        kind,
        Math.max(1, Math.min(limit, MAX_ENTRIES_PER_CHAT_KIND)),
      );
    return rows.map(mapRow).filter((e): e is SnipeEntry => e !== null);
  }

  public static count(chatJid: string | string[], kind: SnipeKind): number {
    const jids = normalizeChatJids(chatJid);
    if (jids.length === 0) return 0;
    const placeholders = jids.map((_, i) => `?${i + 1}`).join(", ");
    const kindIdx = jids.length + 1;
    const db = getDb();
    const row = db
      .query<{ total: number }, string[]>(
        `SELECT COUNT(*) as total FROM snipe_entries WHERE chat_jid IN (${placeholders}) AND kind = ?${kindIdx}`,
      )
      .get(...jids, kind);
    return row?.total ?? 0;
  }

  public static clearChat(
    chatJid: string | string[],
    kind?: SnipeKind,
  ): number {
    const jids = normalizeChatJids(chatJid);
    if (jids.length === 0) return 0;
    const placeholders = jids.map((_, i) => `?${i + 1}`).join(", ");
    const db = getDb();
    if (kind) {
      const kindIdx = jids.length + 1;
      const res = db
        .query(
          `DELETE FROM snipe_entries WHERE chat_jid IN (${placeholders}) AND kind = ?${kindIdx}`,
        )
        .run(...jids, kind);
      return res.changes;
    }
    const res = db
      .query(`DELETE FROM snipe_entries WHERE chat_jid IN (${placeholders})`)
      .run(...jids);
    return res.changes;
  }

  public static listChats(limit = 20): SnipeChatSummary[] {
    const db = getDb();
    const safeLimit = Math.max(1, Math.min(limit, 50));
    const rows = db
      .query<SnipeChatSummaryRow, [number]>(
        `SELECT
           chat_jid,
           SUM(CASE WHEN kind = 'deleted' THEN 1 ELSE 0 END) AS deleted_count,
           SUM(CASE WHEN kind = 'viewonce' THEN 1 ELSE 0 END) AS viewonce_count,
           MAX(captured_at) AS last_captured_at,
           (
             SELECT s2.sender_name
             FROM snipe_entries s2
             WHERE s2.chat_jid = snipe_entries.chat_jid
               AND s2.sender_name IS NOT NULL
               AND s2.sender_name != ''
             ORDER BY s2.captured_at DESC, s2.id DESC
             LIMIT 1
           ) AS last_sender_name
         FROM snipe_entries
         GROUP BY chat_jid
         ORDER BY last_captured_at DESC
         LIMIT ?1`,
      )
      .all(safeLimit);

    return rows.map((row) => ({
      chatJid: row.chat_jid,
      deletedCount: Number(row.deleted_count ?? 0),
      viewOnceCount: Number(row.viewonce_count ?? 0),
      lastCapturedAt: Number(row.last_captured_at ?? 0),
      lastSenderName: row.last_sender_name ?? null,
    }));
  }
}

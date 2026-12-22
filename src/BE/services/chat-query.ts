import {
  BufferJSON,
  downloadMediaMessage,
  extractMessageContent,
  type WAMessage,
} from "@whiskeysockets/baileys";
import { sock } from "../core/bot";
import { getDb } from "./database";
import { getFfmpegBin } from "./ffmpeg-manager";
import { Messages } from "./message-store";
import {
  extractMessageSummary,
  extractStickerFromMessage,
  unwrapViewOnceMessage,
} from "./snipe-store";

interface RawChatRow {
  remote_jid: string;
  message_count: number;
  last_ts: number;
  last_payload: string | null;
}

interface RawMessageRow {
  id: string;
  remote_jid: string | null;
  from_me: number;
  timestamp: number;
  payload: string;
}

export interface ChatListItem {
  chatJid: string;
  displayName: string;
  isGroup: boolean;
  phoneNumber: string | null;
  messageCount: number;
  lastTimestamp: number;
  lastTimeWib: string;
  lastMessageFromMe: boolean;
  lastMessageType: string;
  lastMessageText: string;
}

export interface FormattedChatMessage {
  id: string;
  timestamp: number;
  timeWib: string;
  fromMe: boolean;
  sender: string;
  mediaType: string;
  text: string;
  quotedText?: string;
}

export interface SearchMatchItem extends FormattedChatMessage {
  chatJid: string;
  chatName: string;
}

const GROUP_CACHE_TTL_MS = 5 * 60_000;
const groupSubjectCache = new Map<
  string,
  { subject: string; fetchedAt: number }
>();

function stripDeviceFromJid(jid: string): string {
  const [user, server] = jid.split("@");
  if (!server) return jid;
  return `${user.split(":")[0]}@${server}`;
}

function formatWibTime(tsSecOrMs: number | null | undefined): string {
  if (!tsSecOrMs || !Number.isFinite(tsSecOrMs)) return "-";
  const ms = tsSecOrMs < 1e12 ? tsSecOrMs * 1000 : tsSecOrMs;
  return new Date(ms).toLocaleString("id-ID", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function parsePayload(raw: string | null): WAMessage | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw, BufferJSON.reviver) as WAMessage;
  } catch {
    return null;
  }
}

function normalizePhoneDigits(raw: string): string | null {
  const digits = raw.replace(/\D/g, "");
  if (digits.length < 8 || digits.length > 15) return null;
  if (digits.startsWith("0")) {
    return `62${digits.slice(1)}`;
  }
  return digits;
}

async function resolvePhoneFromJid(jid: string): Promise<string | null> {
  const clean = stripDeviceFromJid(jid);
  if (clean.endsWith("@s.whatsapp.net")) {
    return clean.split("@")[0] || null;
  }
  if (clean.endsWith("@lid")) {
    try {
      const pn = await sock.signalRepository?.lidMapping?.getPNForLID(clean);
      if (pn) {
        return stripDeviceFromJid(pn).split("@")[0] || null;
      }
    } catch {
      // Ignore LID mapping errors
    }
  }
  return null;
}

async function expandJids(jid: string): Promise<string[]> {
  const clean = stripDeviceFromJid(jid);
  const set = new Set<string>([clean]);
  if (clean.endsWith("@lid")) {
    try {
      const pn = await sock.signalRepository?.lidMapping?.getPNForLID(clean);
      if (pn) set.add(stripDeviceFromJid(pn));
    } catch {
      // Ignore
    }
  } else if (clean.endsWith("@s.whatsapp.net")) {
    try {
      const lid = await sock.signalRepository?.lidMapping?.getLIDForPN(clean);
      if (lid) set.add(stripDeviceFromJid(lid));
    } catch {
      // Ignore
    }
  }
  return [...set];
}

async function resolveChatDisplayName(
  chatJid: string,
  fallbackPushName?: string | null,
): Promise<{ displayName: string; phoneNumber: string | null }> {
  const clean = stripDeviceFromJid(chatJid);
  if (clean.endsWith("@g.us")) {
    const cached = groupSubjectCache.get(clean);
    if (cached && Date.now() - cached.fetchedAt < GROUP_CACHE_TTL_MS) {
      return { displayName: cached.subject, phoneNumber: null };
    }
    try {
      const meta = await sock.groupMetadata(clean);
      if (meta?.subject) {
        groupSubjectCache.set(clean, {
          subject: meta.subject,
          fetchedAt: Date.now(),
        });
        return { displayName: meta.subject, phoneNumber: null };
      }
    } catch {
      // Fallback below
    }
    return { displayName: clean, phoneNumber: null };
  }

  const phoneNumber = await resolvePhoneFromJid(clean);
  if (phoneNumber && fallbackPushName) {
    return {
      displayName: `${fallbackPushName} (+${phoneNumber})`,
      phoneNumber,
    };
  }
  if (phoneNumber) {
    return { displayName: `+${phoneNumber}`, phoneNumber };
  }
  return {
    displayName: fallbackPushName || clean,
    phoneNumber: null,
  };
}

function extractQuotedPreview(msg: WAMessage): string | undefined {
  const content = extractMessageContent(msg.message);
  const quoted = content?.extendedTextMessage?.contextInfo?.quotedMessage;
  if (!quoted) return undefined;
  const qContent = extractMessageContent(quoted);
  const qText =
    qContent?.conversation ||
    qContent?.extendedTextMessage?.text ||
    qContent?.imageMessage?.caption ||
    qContent?.videoMessage?.caption ||
    "";
  return qText ? qText.slice(0, 140) : undefined;
}

function formatMessageRow(row: RawMessageRow): FormattedChatMessage | null {
  const parsed = parsePayload(row.payload);
  if (!parsed?.message) return null;

  const { mediaType, textPreview } = extractMessageSummary(parsed);
  const fromMe = Boolean(row.from_me || parsed.key?.fromMe);
  const rawSender = parsed.pushName
    ? parsed.pushName
    : fromMe
      ? "Me"
      : parsed.key?.participant
        ? stripDeviceFromJid(parsed.key.participant).split("@")[0]
        : row.remote_jid
          ? stripDeviceFromJid(row.remote_jid).split("@")[0]
          : "Unknown";

  const quotedText = extractQuotedPreview(parsed);
  return {
    id: row.id,
    timestamp: Number(row.timestamp || 0),
    timeWib: formatWibTime(row.timestamp),
    fromMe,
    sender: fromMe ? "Me" : rawSender,
    mediaType,
    text: textPreview || (mediaType === "text" ? "" : `[${mediaType}]`),
    ...(quotedText ? { quotedText } : {}),
  };
}

export async function listChats(params?: {
  query?: string;
  limit?: number;
}): Promise<{ totalReturned: number; chats: ChatListItem[] }> {
  const db = getDb();
  const safeLimit = Math.max(1, Math.min(Number(params?.limit) || 20, 50));
  const queryLower = (params?.query || "").trim().toLowerCase();
  const scanLimit = queryLower ? 200 : safeLimit;

  const rows = db
    .query<RawChatRow, [number]>(
      `SELECT
         remote_jid,
         COUNT(*) AS message_count,
         MAX(timestamp) AS last_ts,
         (
           SELECT m2.payload
           FROM messages m2
           WHERE m2.remote_jid = messages.remote_jid
           ORDER BY m2.timestamp DESC, m2.rowid DESC
           LIMIT 1
         ) AS last_payload
       FROM messages
       WHERE remote_jid IS NOT NULL
         AND remote_jid != ''
         AND remote_jid != 'status@broadcast'
       GROUP BY remote_jid
       ORDER BY last_ts DESC
       LIMIT ?1`,
    )
    .all(scanLimit);

  const items: ChatListItem[] = [];
  for (const row of rows) {
    const lastMsg = parsePayload(row.last_payload);
    const pushName = !lastMsg?.key?.fromMe ? lastMsg?.pushName || null : null;
    const { displayName, phoneNumber } = await resolveChatDisplayName(
      row.remote_jid,
      pushName,
    );
    const summary = lastMsg
      ? extractMessageSummary(lastMsg)
      : { mediaType: "other", textPreview: "" };

    const item: ChatListItem = {
      chatJid: row.remote_jid,
      displayName,
      isGroup: row.remote_jid.endsWith("@g.us"),
      phoneNumber,
      messageCount: Number(row.message_count || 0),
      lastTimestamp: Number(row.last_ts || 0),
      lastTimeWib: formatWibTime(row.last_ts),
      lastMessageFromMe: Boolean(lastMsg?.key?.fromMe),
      lastMessageType: summary.mediaType,
      lastMessageText: (summary.textPreview || "").slice(0, 160),
    };

    if (queryLower) {
      const hay = [
        item.displayName,
        item.phoneNumber || "",
        item.chatJid,
        pushName || "",
        item.lastMessageText,
      ]
        .join(" ")
        .toLowerCase();
      if (!hay.includes(queryLower)) continue;
    }

    items.push(item);
    if (items.length >= safeLimit) break;
  }

  return { totalReturned: items.length, chats: items };
}

async function resolveChatInput(
  rawChat: string,
): Promise<{ jids: string[]; chatJid: string; chatName: string } | null> {
  const trimmed = rawChat.trim();
  if (!trimmed) return null;

  if (
    trimmed.endsWith("@g.us") ||
    trimmed.endsWith("@lid") ||
    trimmed.endsWith("@s.whatsapp.net")
  ) {
    const jids = await expandJids(trimmed);
    const { displayName } = await resolveChatDisplayName(trimmed);
    return {
      jids,
      chatJid: stripDeviceFromJid(trimmed),
      chatName: displayName,
    };
  }

  const digits = /^[+]?\d[\d\-().\s]{6,}$/.test(trimmed)
    ? normalizePhoneDigits(trimmed)
    : null;
  if (digits) {
    const pnJid = `${digits}@s.whatsapp.net`;
    const jids = await expandJids(pnJid);
    const { displayName } = await resolveChatDisplayName(pnJid);
    return { jids, chatJid: pnJid, chatName: displayName };
  }

  const listed = await listChats({ query: trimmed, limit: 1 });
  const found = listed.chats[0];
  if (!found) return null;
  const jids = await expandJids(found.chatJid);
  return {
    jids,
    chatJid: found.chatJid,
    chatName: found.displayName,
  };
}

export async function readChatMessages(params: {
  chat: string;
  limit?: number;
  beforeTimestamp?: number;
}): Promise<{
  found: boolean;
  chatJid: string | null;
  chatName: string | null;
  totalReturned: number;
  messages: FormattedChatMessage[];
}> {
  const resolved = await resolveChatInput(params.chat);
  if (!resolved || resolved.jids.length === 0) {
    return {
      found: false,
      chatJid: null,
      chatName: null,
      totalReturned: 0,
      messages: [],
    };
  }

  const safeLimit = Math.max(1, Math.min(Number(params.limit) || 30, 100));
  const placeholders = resolved.jids.map((_, i) => `?${i + 1}`).join(", ");
  const hasBefore =
    typeof params.beforeTimestamp === "number" &&
    Number.isFinite(params.beforeTimestamp) &&
    params.beforeTimestamp > 0;

  const db = getDb();
  const rows = hasBefore
    ? db
        .query<RawMessageRow, (string | number)[]>(
          `SELECT id, remote_jid, from_me, timestamp, payload
           FROM messages
           WHERE remote_jid IN (${placeholders})
             AND timestamp < ?${resolved.jids.length + 1}
           ORDER BY timestamp DESC, rowid DESC
           LIMIT ?${resolved.jids.length + 2}`,
        )
        .all(...resolved.jids, Math.floor(params.beforeTimestamp!), safeLimit)
    : db
        .query<RawMessageRow, (string | number)[]>(
          `SELECT id, remote_jid, from_me, timestamp, payload
           FROM messages
           WHERE remote_jid IN (${placeholders})
           ORDER BY timestamp DESC, rowid DESC
           LIMIT ?${resolved.jids.length + 1}`,
        )
        .all(...resolved.jids, safeLimit);

  const messages = rows
    .map(formatMessageRow)
    .filter((m): m is FormattedChatMessage => m !== null)
    .reverse();

  return {
    found: true,
    chatJid: resolved.chatJid,
    chatName: resolved.chatName,
    totalReturned: messages.length,
    messages,
  };
}

export async function searchMessages(params: {
  query: string;
  chat?: string;
  limit?: number;
}): Promise<{
  query: string;
  totalReturned: number;
  matches: SearchMatchItem[];
}> {
  const query = (params.query || "").trim();
  if (!query) {
    return { query: "", totalReturned: 0, matches: [] };
  }

  const safeLimit = Math.max(1, Math.min(Number(params.limit) || 20, 50));
  const queryLower = query.toLowerCase();
  const likePattern = `%${query}%`;

  let scopedJids: string[] | null = null;
  if (params.chat && params.chat.trim()) {
    const resolved = await resolveChatInput(params.chat);
    if (!resolved) {
      return { query, totalReturned: 0, matches: [] };
    }
    scopedJids = resolved.jids;
  }

  const db = getDb();
  const rows =
    scopedJids && scopedJids.length > 0
      ? (() => {
          const placeholders = scopedJids.map((_, i) => `?${i + 1}`).join(", ");
          const likeIdx = scopedJids.length + 1;
          return db
            .query<RawMessageRow, (string | number)[]>(
              `SELECT id, remote_jid, from_me, timestamp, payload
               FROM messages
               WHERE remote_jid IN (${placeholders})
                 AND payload LIKE ?${likeIdx}
               ORDER BY timestamp DESC, rowid DESC
               LIMIT 400`,
            )
            .all(...scopedJids, likePattern);
        })()
      : db
          .query<RawMessageRow, [string]>(
            `SELECT id, remote_jid, from_me, timestamp, payload
             FROM messages
             WHERE remote_jid IS NOT NULL
               AND remote_jid != 'status@broadcast'
               AND payload LIKE ?1
             ORDER BY timestamp DESC, rowid DESC
             LIMIT 400`,
          )
          .all(likePattern);

  const chatNameCache = new Map<string, string>();
  const matches: SearchMatchItem[] = [];

  for (const row of rows) {
    if (!row.remote_jid) continue;
    const formatted = formatMessageRow(row);
    if (!formatted) continue;

    const hay =
      `${formatted.text} ${formatted.sender} ${formatted.quotedText || ""}`.toLowerCase();
    if (!hay.includes(queryLower)) continue;

    let chatName = chatNameCache.get(row.remote_jid);
    if (!chatName) {
      const resolvedName = await resolveChatDisplayName(
        row.remote_jid,
        formatted.fromMe ? null : formatted.sender,
      );
      chatName = resolvedName.displayName;
      chatNameCache.set(row.remote_jid, chatName);
    }

    matches.push({
      ...formatted,
      chatJid: row.remote_jid,
      chatName,
    });
    if (matches.length >= safeLimit) break;
  }

  return {
    query,
    totalReturned: matches.length,
    matches,
  };
}

export interface MessageMediaResult {
  found: boolean;
  messageId: string;
  mediaType?: string;
  mimeType?: string;
  caption?: string;
  base64?: string;
  sizeBytes?: number;
  error?: string;
}

const MAX_RAW_IMAGE_BYTES = 650 * 1024;
const HARD_MAX_IMAGE_BYTES = 720 * 1024;

async function compressImageToJpeg(input: Buffer): Promise<Buffer | null> {
  try {
    const ffmpegBin = await getFfmpegBin();
    const proc = Bun.spawn(
      [
        ffmpegBin,
        "-hide_banner",
        "-loglevel",
        "error",
        "-i",
        "pipe:0",
        "-vf",
        "scale='min(1280,iw)':-2",
        "-vframes",
        "1",
        "-q:v",
        "6",
        "-f",
        "image2pipe",
        "-vcodec",
        "mjpeg",
        "pipe:1",
      ],
      {
        stdin: new Blob([input]),
        stdout: "pipe",
        stderr: "pipe",
      },
    );

    const [stdoutBuf, code] = await Promise.all([
      new Response(proc.stdout).arrayBuffer(),
      proc.exited,
    ]);
    if (code === 0 && stdoutBuf.byteLength > 0) {
      return Buffer.from(stdoutBuf);
    }
    return null;
  } catch {
    return null;
  }
}

export async function getMessageMedia(
  messageId: string,
): Promise<MessageMediaResult> {
  const id = (messageId || "").trim();
  if (!id) {
    return { found: false, messageId: "", error: "messageId wajib diisi." };
  }

  let msg: WAMessage | null | undefined = await Messages.get(id);
  let cachedBlob: Buffer | null = null;

  if (!msg) {
    const row = getDb()
      .query<{ payload: string; media_blob: Uint8Array | null }, [string]>(
        "SELECT payload, media_blob FROM snipe_entries WHERE message_id = ?1 ORDER BY captured_at DESC LIMIT 1",
      )
      .get(id);
    if (row) {
      msg = parsePayload(row.payload);
      if (row.media_blob) {
        cachedBlob = Buffer.from(row.media_blob);
      }
    }
  }

  if (!msg?.message) {
    return {
      found: false,
      messageId: id,
      error: "Pesan tidak ditemukan di SQLite lokal Wabot.",
    };
  }

  let targetMsg: WAMessage | null = null;
  let mediaType = "other";
  let mimeType = "image/jpeg";
  let caption = "";

  const vo = unwrapViewOnceMessage(msg.message);
  if (vo && vo.mediaType === "image") {
    targetMsg = { ...msg, message: vo.innerMessage };
    mediaType = "image";
    mimeType = vo.innerMessage.imageMessage?.mimetype || "image/jpeg";
    caption = vo.caption || "";
  } else {
    const stickerInfo = extractStickerFromMessage(msg);
    if (stickerInfo) {
      targetMsg = stickerInfo.wrapped;
      mediaType = "sticker";
      mimeType = stickerInfo.sticker.mimetype || "image/webp";
    } else {
      const content = extractMessageContent(msg.message);
      if (content?.imageMessage) {
        targetMsg = { ...msg, message: { imageMessage: content.imageMessage } };
        mediaType = "image";
        mimeType = content.imageMessage.mimetype || "image/jpeg";
        caption = content.imageMessage.caption || "";
      } else if (
        content?.documentMessage &&
        (content.documentMessage.mimetype || "")
          .toLowerCase()
          .startsWith("image/")
      ) {
        targetMsg = {
          ...msg,
          message: { documentMessage: content.documentMessage },
        };
        mediaType = "image";
        mimeType = content.documentMessage.mimetype || "image/jpeg";
        caption =
          content.documentMessage.caption ||
          content.documentMessage.fileName ||
          "";
      } else {
        const summary = extractMessageSummary(msg);
        return {
          found: true,
          messageId: id,
          mediaType: summary.mediaType,
          error: "Pesan ini bukan gambar/stiker.",
        };
      }
    }
  }

  let buffer: Buffer;
  try {
    buffer =
      cachedBlob ||
      ((await downloadMediaMessage(targetMsg, "buffer", {})) as Buffer);
  } catch (error) {
    return {
      found: true,
      messageId: id,
      mediaType,
      error: `Gagal mengunduh media (mungkin sudah kedaluwarsa di server WhatsApp): ${
        error instanceof Error ? error.message : String(error)
      }`,
    };
  }

  if (!buffer || buffer.length === 0) {
    return {
      found: true,
      messageId: id,
      mediaType,
      error: "Buffer media kosong.",
    };
  }

  if (buffer.length > MAX_RAW_IMAGE_BYTES) {
    const compressed = await compressImageToJpeg(buffer);
    if (compressed && compressed.length < buffer.length) {
      buffer = compressed;
      mimeType = "image/jpeg";
    }
  }

  if (buffer.length > HARD_MAX_IMAGE_BYTES) {
    return {
      found: true,
      messageId: id,
      mediaType,
      mimeType,
      error: `Ukuran gambar terlalu besar untuk dikirim via relay (${Math.round(buffer.length / 1024)} KB > 720 KB).`,
    };
  }

  return {
    found: true,
    messageId: id,
    mediaType,
    mimeType,
    ...(caption ? { caption } : {}),
    base64: buffer.toString("base64"),
    sizeBytes: buffer.length,
  };
}

import { mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import {
  BufferJSON,
  downloadMediaMessage,
  extractMessageContent,
  type WAMessage,
  type proto,
} from "@whiskeysockets/baileys";
import { generateLog } from "../utils/logger";
import {
  extractStickerFromMessage,
  unwrapViewOnceMessage,
} from "./snipe-store";

export const INSPECT_DIR = path.resolve(process.cwd(), "debug_inspect");
export const INSPECT_SNAPSHOTS_DIR = path.join(INSPECT_DIR, "snapshots");

const MAX_SNAPSHOTS = 20;
const MAX_MEDIA_SAVE_BYTES = 10 * 1024 * 1024;
const WATCH_DEFAULT_SEC = 60;
const WATCH_MAX_SEC = 300;

const WRAPPER_KEYS = [
  "ephemeralMessage",
  "viewOnceMessage",
  "viewOnceMessageV2",
  "viewOnceMessageV2Extension",
  "documentWithCaptionMessage",
  "audioStickerMessage",
  "editedMessage",
  "associatedChildMessage",
  "groupStatusMessage",
  "groupStatusMessageV2",
  "botInvokeMessage",
] as const;

export interface ProtoAnalysis {
  topKeys: string[];
  wrapperChain: string[];
  contentKeys: string[];
  primaryType: string;
  highlights: string[];
  schemaTree: string[];
}

export interface InspectResult {
  snapshotFile: string;
  latestFile: string;
  stanzaId: string;
  chatJid: string;
  foundInSqlite: boolean;
  analysis: ProtoAnalysis;
  mediaSummary: string | null;
  hasMedia: boolean;
}

interface WatchEntry {
  chatJid: string;
  expiresAt: number;
  silent: boolean;
  onCaptured?: (result: InspectResult) => Promise<void>;
}

const activeWatches = new Map<string, WatchEntry>();

function inspectRiffChunks(
  buf: Buffer,
): Array<{ fourCC: string; size: number }> {
  if (
    buf.length < 12 ||
    buf.toString("ascii", 0, 4) !== "RIFF" ||
    buf.toString("ascii", 8, 12) !== "WEBP"
  ) {
    return [];
  }
  const chunks: Array<{ fourCC: string; size: number }> = [];
  let offset = 12;
  while (offset + 8 <= buf.length) {
    const fourCC = buf.toString("ascii", offset, offset + 4);
    const size = buf.readUInt32LE(offset + 4);
    chunks.push({ fourCC, size });
    offset += 8 + size + (size % 2);
  }
  return chunks;
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return (
    Boolean(val) &&
    typeof val === "object" &&
    !Array.isArray(val) &&
    !Buffer.isBuffer(val) &&
    !(val instanceof Uint8Array)
  );
}

function buildCompactTree(
  value: unknown,
  prefix = "",
  depth = 0,
  lines: string[] = [],
  maxLines = 45,
): string[] {
  if (lines.length >= maxLines || depth > 5) return lines;
  if (!isPlainObject(value)) return lines;

  for (const [k, v] of Object.entries(value)) {
    if (lines.length >= maxLines) break;
    if (v === undefined || v === null) continue;
    // Lewati field noise internal yang terlalu panjang di ringkasan tree
    if (k === "deviceListMetadata" || k === "messageSecret") {
      lines.push(`${prefix}${k}: <redacted>`);
      continue;
    }

    if (Buffer.isBuffer(v) || v instanceof Uint8Array) {
      lines.push(`${prefix}${k}: <Buffer ${v.byteLength}B>`);
    } else if (Array.isArray(v)) {
      lines.push(`${prefix}${k}: Array(${v.length})`);
      if (v.length > 0 && isPlainObject(v[0]) && depth < 4) {
        buildCompactTree(v[0], `${prefix}  [0].`, depth + 1, lines, maxLines);
      }
    } else if (isPlainObject(v)) {
      const subKeys = Object.keys(v);
      lines.push(
        `${prefix}${k} {${subKeys.slice(0, 6).join(", ")}${subKeys.length > 6 ? ", ..." : ""}}`,
      );
      if (depth < 4) {
        buildCompactTree(v, `${prefix}  `, depth + 1, lines, maxLines);
      }
    } else if (typeof v === "string") {
      const clean = v.replace(/\s+/g, " ").trim();
      const short = clean.length > 60 ? `${clean.slice(0, 60)}…` : clean;
      lines.push(`${prefix}${k}: "${short}"`);
    } else {
      lines.push(`${prefix}${k}: ${String(v)}`);
    }
  }
  return lines;
}

export function analyzeMessageProto(
  rawMessage: proto.IMessage | null | undefined,
): ProtoAnalysis {
  if (!rawMessage) {
    return {
      topKeys: [],
      wrapperChain: [],
      contentKeys: [],
      primaryType: "empty",
      highlights: [],
      schemaTree: [],
    };
  }

  const topKeys = Object.keys(rawMessage).filter(
    (k) => k !== "messageContextInfo",
  );
  const wrapperChain: string[] = [];
  let cursor: Record<string, unknown> = rawMessage as Record<string, unknown>;

  for (let i = 0; i < 6; i++) {
    let advanced = false;
    for (const wk of WRAPPER_KEYS) {
      const wrapped = cursor[wk] as
        { message?: Record<string, unknown> } | undefined;
      if (wrapped && isPlainObject(wrapped.message)) {
        wrapperChain.push(wk);
        cursor = wrapped.message;
        advanced = true;
        break;
      }
    }
    if (!advanced) break;
  }

  const extracted = extractMessageContent(rawMessage) || {};
  const contentKeys = Object.keys(extracted).filter(
    (k) => k !== "messageContextInfo",
  );
  const cursorKeys = Object.keys(cursor).filter(
    (k) => k !== "messageContextInfo",
  );

  const primaryType = wrapperChain.includes("audioStickerMessage")
    ? "audioStickerMessage"
    : cursorKeys[0] || contentKeys[0] || topKeys[0] || "unknown";

  const highlights: string[] = [];
  const merged = { ...extracted, ...cursor } as Record<string, unknown>;

  // Interactive / NativeFlow / Buttons / Template / List / Poll highlights
  const interactive = merged.interactiveMessage as
    Record<string, unknown> | undefined;
  if (interactive) {
    const nfm = interactive.nativeFlowMessage as
      { buttons?: Array<{ name?: string }> } | undefined;
    if (nfm?.buttons?.length) {
      const names = nfm.buttons.map((b) => b.name || "unknown").join(", ");
      highlights.push(`NativeFlow buttons(${nfm.buttons.length}): ${names}`);
    }
    const carousel = interactive.carouselMessage as
      { cards?: unknown[] } | undefined;
    if (carousel?.cards?.length) {
      highlights.push(`Carousel cards: ${carousel.cards.length}`);
    }
  }

  const buttonsMsg = merged.buttonsMessage as
    | {
        buttons?: Array<{
          buttonId?: string;
          buttonText?: { displayText?: string };
        }>;
      }
    | undefined;
  if (buttonsMsg?.buttons?.length) {
    highlights.push(`Buttons(${buttonsMsg.buttons.length})`);
  }

  const templateMsg = merged.templateMessage as
    Record<string, unknown> | undefined;
  if (templateMsg) {
    highlights.push(`Template keys: ${Object.keys(templateMsg).join(", ")}`);
  }

  const listMsg = merged.listMessage as
    { title?: string; sections?: unknown[] } | undefined;
  if (listMsg) {
    highlights.push(
      `List "${listMsg.title || "-"}" (${listMsg.sections?.length || 0} sections)`,
    );
  }

  const pollMsg = (merged.pollCreationMessage ||
    merged.pollCreationMessageV2 ||
    merged.pollCreationMessageV3) as
    { name?: string; options?: unknown[] } | undefined;
  if (pollMsg) {
    highlights.push(
      `Poll "${pollMsg.name || "-"}" (${pollMsg.options?.length || 0} opsi)`,
    );
  }

  const stickerMsg = merged.stickerMessage as
    | (proto.Message.IStickerMessage & {
        audioMessage?: proto.Message.IAudioMessage;
      })
    | undefined;
  if (stickerMsg) {
    const parts = [
      stickerMsg.isAnimated ? "animated" : "static",
      stickerMsg.mimetype || "image/webp",
    ];
    if (stickerMsg.audioMessage) {
      parts.push(
        `audio: ${stickerMsg.audioMessage.mimetype || "audio/ogg"} (${stickerMsg.audioMessage.seconds || 0}s)`,
      );
    }
    highlights.push(`Sticker: ${parts.join(", ")}`);
  }

  const protocolMsg = merged.protocolMessage as
    { type?: number | string } | undefined;
  if (protocolMsg) {
    highlights.push(`Protocol type: ${String(protocolMsg.type ?? "-")}`);
  }

  const schemaTree = buildCompactTree(cursor);

  return {
    topKeys,
    wrapperChain,
    contentKeys,
    primaryType,
    highlights,
    schemaTree,
  };
}

export function buildShortPreview(msg: WAMessage): string {
  const analysis = analyzeMessageProto(msg.message);
  const content = extractMessageContent(msg.message);
  const text =
    content?.conversation ||
    content?.extendedTextMessage?.text ||
    content?.imageMessage?.caption ||
    content?.videoMessage?.caption ||
    content?.documentMessage?.caption ||
    content?.documentMessage?.fileName ||
    "";

  if (text) {
    const clean = text.replace(/\s+/g, " ").trim();
    return clean.length > 50 ? `${clean.slice(0, 50)}…` : clean;
  }
  if (analysis.highlights.length > 0) {
    return analysis.highlights[0];
  }
  return `[${analysis.primaryType}]`;
}

function pruneSnapshots(): void {
  try {
    const files = readdirSync(INSPECT_SNAPSHOTS_DIR)
      .filter((f) => f.endsWith(".json"))
      .map((f) => {
        const full = path.join(INSPECT_SNAPSHOTS_DIR, f);
        return { name: f, full, mtime: statSync(full).mtimeMs };
      })
      .sort((a, b) => b.mtime - a.mtime);

    for (const old of files.slice(MAX_SNAPSHOTS)) {
      rmSync(old.full, { force: true });
    }
  } catch {
    // Ignore prune errors
  }
}

function formatSnapshotStamp(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
}

export async function dumpMessageForInspect(
  targetMsg: WAMessage,
  options: {
    source: string;
    foundInSqlite: boolean;
    quotedMessage?: proto.IMessage | null;
    skipMedia?: boolean;
  },
): Promise<InspectResult> {
  mkdirSync(INSPECT_SNAPSHOTS_DIR, { recursive: true });

  const stanzaId = targetMsg.key?.id || "unknown";
  const chatJid = targetMsg.key?.remoteJid || "unknown";
  const analysis = analyzeMessageProto(targetMsg.message);
  const safeType = analysis.primaryType
    .replace(/[^a-zA-Z0-9_-]/g, "_")
    .slice(0, 32);
  const shortId = stanzaId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 12) || "msg";
  const snapshotName = `${formatSnapshotStamp()}-${safeType}-${shortId}.json`;
  const snapshotFile = path.join(INSPECT_SNAPSHOTS_DIR, snapshotName);
  const latestFile = path.join(INSPECT_DIR, "latest-message.json");

  const payloadObj = {
    inspectedAt: new Date().toISOString(),
    source: options.source,
    stanzaId,
    chatJid,
    foundInSqlite: options.foundInSqlite,
    analysis,
    message: targetMsg,
    quotedMessage: options.quotedMessage ?? null,
  };
  const payloadJson = JSON.stringify(payloadObj, BufferJSON.replacer, 2);

  await Promise.all([
    Bun.write(latestFile, payloadJson),
    Bun.write(snapshotFile, payloadJson),
  ]);
  pruneSnapshots();

  let mediaSummary: string | null = null;
  let hasMedia = false;

  if (!options.skipMedia && targetMsg.message) {
    const stickerInfo = extractStickerFromMessage(targetMsg);
    const voInfo = unwrapViewOnceMessage(targetMsg.message);
    const content = extractMessageContent(targetMsg.message);

    const downloadTarget: WAMessage | null = stickerInfo
      ? stickerInfo.wrapped
      : voInfo
        ? ({ ...targetMsg, message: voInfo.innerMessage } as WAMessage)
        : content &&
            (content.imageMessage ||
              content.videoMessage ||
              content.audioMessage ||
              content.documentMessage ||
              content.stickerMessage)
          ? targetMsg
          : null;

    if (downloadTarget) {
      try {
        const buf = (await downloadMediaMessage(
          downloadTarget,
          "buffer",
          {},
        )) as Buffer;

        if (buf && buf.length > 0) {
          hasMedia = true;
          const magicHex = buf.subarray(0, 16).toString("hex");
          const magicAscii = buf
            .subarray(0, 16)
            .toString("ascii")
            .replace(/[^\x20-\x7e]/g, ".");
          const riffChunks = inspectRiffChunks(buf);

          let ffprobeStreams = "-";
          if (buf.length <= MAX_MEDIA_SAVE_BYTES) {
            const binPath = path.join(INSPECT_DIR, "latest-media.bin");
            await Bun.write(binPath, buf);

            try {
              const { getFfprobeBin } = await import("./ffmpeg-manager");
              const ffprobeBin = await getFfprobeBin();
              const proc = Bun.spawn(
                [
                  ffprobeBin,
                  "-v",
                  "quiet",
                  "-print_format",
                  "json",
                  "-show_format",
                  "-show_streams",
                  binPath,
                ],
                { stdout: "pipe", stderr: "pipe" },
              );
              const [stdout, code] = await Promise.all([
                new Response(proc.stdout).text(),
                proc.exited,
              ]);
              if (code === 0 && stdout.trim()) {
                await Bun.write(
                  path.join(INSPECT_DIR, "latest-ffprobe.json"),
                  stdout,
                );
                const parsed = JSON.parse(stdout) as {
                  streams?: Array<{ codec_type?: string; codec_name?: string }>;
                };
                ffprobeStreams =
                  (parsed.streams || [])
                    .map((s) => `${s.codec_type}:${s.codec_name}`)
                    .join(", ") || "no streams";
              }
            } catch {
              ffprobeStreams = "ffprobe skip";
            }
          } else {
            ffprobeStreams = "skip (>10MB)";
          }

          const parts = [
            `Size: \`${buf.length} B\``,
            `Magic: \`${magicAscii}\` (\`${magicHex.slice(0, 16)}\`)`,
          ];
          if (riffChunks.length > 0) {
            parts.push(
              `RIFF: \`${riffChunks.map((c) => `${c.fourCC}(${c.size})`).join(", ")}\``,
            );
          }
          if (ffprobeStreams !== "-") {
            parts.push(`FFprobe: \`${ffprobeStreams}\``);
          }
          mediaSummary = parts.join("\n├ ");
        }
      } catch (err) {
        generateLog(
          { type: "warn", system: "inspect" },
          "Media download skipped:",
          err,
        );
      }
    }
  }

  return {
    snapshotFile,
    latestFile,
    stanzaId,
    chatJid,
    foundInSqlite: options.foundInSqlite,
    analysis,
    mediaSummary,
    hasMedia,
  };
}

export class InspectService {
  public static armWatch(
    chatJid: string,
    durationSec = WATCH_DEFAULT_SEC,
    silent = false,
    onCaptured?: (result: InspectResult) => Promise<void>,
  ): { durationSec: number; expiresAt: number } {
    const clamped = Math.max(
      10,
      Math.min(WATCH_MAX_SEC, Math.round(durationSec)),
    );
    const expiresAt = Date.now() + clamped * 1000;
    activeWatches.set(chatJid, { chatJid, expiresAt, silent, onCaptured });
    return { durationSec: clamped, expiresAt };
  }

  public static disarmWatch(chatJid: string): boolean {
    return activeWatches.delete(chatJid);
  }

  public static getWatch(chatJid: string): WatchEntry | null {
    const entry = activeWatches.get(chatJid);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      activeWatches.delete(chatJid);
      return null;
    }
    return entry;
  }

  /**
   * Dipanggil secara pasif dari MessageStore saat pesan masuk.
   * One-shot: langsung disarm begitu 1 pesan tertangkap (anti-loop & anti-ban).
   */
  public static async handleIncomingMessage(msg: WAMessage): Promise<void> {
    const chatJid = msg.key?.remoteJid;
    if (!chatJid || !msg.message) return;

    const watch = this.getWatch(chatJid);
    if (!watch) return;

    // Jangan tangkap command .inspect itu sendiri
    const content = extractMessageContent(msg.message);
    const text = (
      content?.conversation ||
      content?.extendedTextMessage?.text ||
      ""
    ).trim();
    if (/^[.!/](inspect|debugmsg|dump|dbg)\b/i.test(text)) {
      return;
    }

    // One-shot disarm segera sebelum proses async
    activeWatches.delete(chatJid);

    try {
      const result = await dumpMessageForInspect(msg, {
        source: "watch",
        foundInSqlite: true,
        skipMedia: false,
      });
      if (!watch.silent && watch.onCaptured) {
        await watch.onCaptured(result);
      }
    } catch (err) {
      generateLog(
        { type: "warn", system: "inspect-watch" },
        "Gagal memproses watch capture:",
        err,
      );
    }
  }

  public static listSnapshots(): Array<{
    name: string;
    sizeBytes: number;
    mtimeMs: number;
  }> {
    try {
      return readdirSync(INSPECT_SNAPSHOTS_DIR)
        .filter((f) => f.endsWith(".json"))
        .map((name) => {
          const st = statSync(path.join(INSPECT_SNAPSHOTS_DIR, name));
          return { name, sizeBytes: st.size, mtimeMs: st.mtimeMs };
        })
        .sort((a, b) => b.mtimeMs - a.mtimeMs);
    } catch {
      return [];
    }
  }

  public static clearDumps(): number {
    let removed = 0;
    try {
      if (readdirSync(INSPECT_SNAPSHOTS_DIR).length > 0) {
        removed += readdirSync(INSPECT_SNAPSHOTS_DIR).length;
      }
    } catch {
      // Directory may not exist yet
    }
    rmSync(INSPECT_DIR, { recursive: true, force: true });
    return removed;
  }
}

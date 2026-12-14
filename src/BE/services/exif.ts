/**
 * Pure TypeScript WebP RIFF EXIF metadata injector for WhatsApp stickers.
 * Works on both static and animated WebP buffers with zero external dependencies.
 */

export interface StickerExifOptions {
  pack?: string;
  author?: string;
  emojis?: string[];
  packId?: string;
}

function buildExifPayload(options: StickerExifOptions): Buffer {
  const metadata = {
    "sticker-pack-id":
      options.packId || `erzysh.wabot.${crypto.randomUUID().slice(0, 8)}`,
    "sticker-pack-name": options.pack || "Erzy.sh Stickers",
    "sticker-pack-publisher": options.author || "Wabot v2",
    emojis:
      options.emojis && options.emojis.length > 0 ? options.emojis : ["✨"],
  };

  const jsonBuf = Buffer.from(JSON.stringify(metadata), "utf-8");

  // Standard WhatsApp Little-Endian TIFF EXIF header (22 bytes)
  const exifAttr = Buffer.from([
    0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00, 0x01, 0x00, 0x41, 0x57,
    0x07, 0x00, 0x00, 0x00, 0x00, 0x00, 0x16, 0x00, 0x00, 0x00,
  ]);
  exifAttr.writeUInt32LE(jsonBuf.length, 14);

  return Buffer.concat([exifAttr, jsonBuf]);
}

function makeChunk(fourCC: string, payload: Buffer): Buffer {
  const header = Buffer.alloc(8);
  header.write(fourCC, 0, 4, "ascii");
  header.writeUInt32LE(payload.length, 4);
  const pad = payload.length % 2 === 1 ? Buffer.from([0x00]) : Buffer.alloc(0);
  return Buffer.concat([header, payload, pad]);
}

function getDimensionsFromSimpleWebp(
  fourCC: string,
  payload: Buffer,
): { width: number; height: number; hasAlpha: boolean } {
  if (fourCC === "VP8 " && payload.length >= 10) {
    const width = payload.readUInt16LE(6) & 0x3fff;
    const height = payload.readUInt16LE(8) & 0x3fff;
    return { width, height, hasAlpha: false };
  }
  if (fourCC === "VP8L" && payload.length >= 5) {
    const bits = payload.readUInt32LE(1);
    const width = (bits & 0x3fff) + 1;
    const height = ((bits >> 14) & 0x3fff) + 1;
    const hasAlpha = Boolean((bits >> 28) & 0x1);
    return { width, height, hasAlpha };
  }
  return { width: 512, height: 512, hasAlpha: true };
}

/**
 * Injects or replaces WhatsApp EXIF sticker metadata in a WebP buffer.
 */
export function addStickerExif(
  webpBuffer: Buffer,
  options: StickerExifOptions,
): Buffer {
  if (
    webpBuffer.length < 12 ||
    webpBuffer.toString("ascii", 0, 4) !== "RIFF" ||
    webpBuffer.toString("ascii", 8, 12) !== "WEBP"
  ) {
    return webpBuffer;
  }

  const chunks: Array<{ fourCC: string; payload: Buffer }> = [];
  let offset = 12;

  while (offset + 8 <= webpBuffer.length) {
    const fourCC = webpBuffer.toString("ascii", offset, offset + 4);
    const size = webpBuffer.readUInt32LE(offset + 4);
    const dataStart = offset + 8;
    const dataEnd = Math.min(dataStart + size, webpBuffer.length);
    const payload = Buffer.from(webpBuffer.subarray(dataStart, dataEnd));
    chunks.push({ fourCC, payload });
    offset = dataStart + size + (size % 2);
  }

  // Remove any existing EXIF chunk
  const filtered = chunks.filter((c) => c.fourCC !== "EXIF");

  let vp8x = filtered.find((c) => c.fourCC === "VP8X");
  if (!vp8x) {
    const primary =
      filtered.find((c) => c.fourCC === "VP8L" || c.fourCC === "VP8 ") ||
      filtered[0];
    const dims = primary
      ? getDimensionsFromSimpleWebp(primary.fourCC, primary.payload)
      : { width: 512, height: 512, hasAlpha: true };

    const vp8xPayload = Buffer.alloc(10);
    // Bit 3 (0x08) = EXIF, Bit 4 (0x10) = Alpha
    let flags = 0x08;
    if (dims.hasAlpha) flags |= 0x10;
    vp8xPayload[0] = flags;

    const wMinus1 = Math.max(0, dims.width - 1);
    const hMinus1 = Math.max(0, dims.height - 1);
    vp8xPayload[4] = wMinus1 & 0xff;
    vp8xPayload[5] = (wMinus1 >> 8) & 0xff;
    vp8xPayload[6] = (wMinus1 >> 16) & 0xff;
    vp8xPayload[7] = hMinus1 & 0xff;
    vp8xPayload[8] = (hMinus1 >> 8) & 0xff;
    vp8xPayload[9] = (hMinus1 >> 16) & 0xff;

    vp8x = { fourCC: "VP8X", payload: vp8xPayload };
    filtered.unshift(vp8x);
  } else {
    // Ensure EXIF bit (0x08) is set
    vp8x.payload[0] = (vp8x.payload[0] ?? 0) | 0x08;
  }

  const exifChunk = makeChunk("EXIF", buildExifPayload(options));
  const bodyChunks = filtered.map((c) => makeChunk(c.fourCC, c.payload));
  bodyChunks.push(exifChunk);

  const totalBody = Buffer.concat(bodyChunks);
  const riffHeader = Buffer.alloc(12);
  riffHeader.write("RIFF", 0, 4, "ascii");
  riffHeader.writeUInt32LE(4 + totalBody.length, 4);
  riffHeader.write("WEBP", 8, 4, "ascii");

  return Buffer.concat([riffHeader, totalBody]);
}

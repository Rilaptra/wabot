import { rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { addStickerExif } from "./exif";
import { getFfmpegBin, getFfprobeBin } from "./ffmpeg-manager";

const MAX_IMAGE_PIXELS = 4096 * 4096;

async function withTempFiles<T>(
  inputBuffer: Buffer,
  inputExt: string,
  outputExt: string,
  fn: (inputPath: string, outputPath: string) => Promise<T>,
): Promise<T> {
  const id = crypto.randomUUID().slice(0, 10);
  const inputPath = path.join(os.tmpdir(), `wabot-in-${id}.${inputExt}`);
  const outputPath = path.join(os.tmpdir(), `wabot-out-${id}.${outputExt}`);

  await Bun.write(inputPath, inputBuffer);
  try {
    return await fn(inputPath, outputPath);
  } finally {
    rmSync(inputPath, { force: true });
    rmSync(outputPath, { force: true });
  }
}

async function runFfmpeg(args: string[]): Promise<void> {
  const ffmpegBin = await getFfmpegBin();
  let proc;
  try {
    proc = Bun.spawn(
      [ffmpegBin, "-y", "-hide_banner", "-loglevel", "error", ...args],
      {
        stdout: "pipe",
        stderr: "pipe",
      },
    );
  } catch (err) {
    throw new Error(
      `Failed to spawn ffmpeg: ${
        err instanceof Error ? err.message : String(err)
      }. Pastikan ffmpeg sudah terpasang di PATH.`,
    );
  }

  const [stderrText, exitCode] = await Promise.all([
    new Response(proc.stderr).text(),
    proc.exited,
  ]);

  if (exitCode !== 0) {
    throw new Error(`ffmpeg failed (code ${exitCode}): ${stderrText.trim()}`);
  }
}

/**
 * Checks if a media buffer contains an audio stream via ffprobe.
 */
export async function hasAudioStream(inputBuffer: Buffer): Promise<boolean> {
  const id = crypto.randomUUID().slice(0, 10);
  const inputPath = path.join(os.tmpdir(), `wabot-probe-${id}.bin`);
  await Bun.write(inputPath, inputBuffer);
  try {
    const ffprobeBin = await getFfprobeBin();
    const proc = Bun.spawn(
      [
        ffprobeBin,
        "-v",
        "error",
        "-select_streams",
        "a",
        "-show_entries",
        "stream=codec_type",
        "-of",
        "csv=p=0",
        inputPath,
      ],
      { stdout: "pipe", stderr: "pipe" },
    );
    const [stdout, code] = await Promise.all([
      new Response(proc.stdout).text(),
      proc.exited,
    ]);
    return code === 0 && stdout.trim().length > 0;
  } catch {
    return false;
  } finally {
    rmSync(inputPath, { force: true });
  }
}

/**
 * Detects Animated WebP containers (`RIFF....WEBPVP8X` with the ANIM bit set).
 * WhatsApp Sticker Maker often wraps single-frame static stickers in this container,
 * which native `Bun.Image` cannot decode directly.
 */
function isAnimatedWebp(buf: Buffer): boolean {
  return (
    buf.length >= 21 &&
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WEBP" &&
    buf.subarray(12, 16).toString("ascii") === "VP8X" &&
    (buf[20]! & 0x02) !== 0
  );
}

/**
 * Decodes the first frame of an animated WebP (or other unsupported image container)
 * to PNG via ffmpeg so `Bun.Image` can process it normally.
 */
async function decodeFirstFrameToPng(inputBuffer: Buffer): Promise<Buffer> {
  return withTempFiles(inputBuffer, "bin", "png", async (inPath, outPath) => {
    await runFfmpeg(["-i", inPath, "-frames:v", "1", outPath]);
    return Buffer.from(await Bun.file(outPath).arrayBuffer());
  });
}

async function withBunImage<T>(
  inputBuffer: Buffer,
  fn: (pipeline: InstanceType<typeof Bun.Image>) => Promise<T>,
): Promise<T> {
  if (isAnimatedWebp(inputBuffer)) {
    const pngBuf = await decodeFirstFrameToPng(inputBuffer);
    return await fn(new Bun.Image(pngBuf, { maxPixels: MAX_IMAGE_PIXELS }));
  }

  try {
    return await fn(
      new Bun.Image(inputBuffer, { maxPixels: MAX_IMAGE_PIXELS }),
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (/decode failed/i.test(message)) {
      const pngBuf = await decodeFirstFrameToPng(inputBuffer);
      return await fn(new Bun.Image(pngBuf, { maxPixels: MAX_IMAGE_PIXELS }));
    }
    throw err;
  }
}

/**
 * Static image -> 512x512 WebP sticker with EXIF using native Bun.Image.
 */
export async function imageToSticker(
  inputBuffer: Buffer,
  options: { pack?: string; author?: string; crop?: boolean } = {},
): Promise<Buffer> {
  const webp = await withBunImage(inputBuffer, (pipeline) => {
    const resized = options.crop
      ? pipeline.resize(512, 512, { fit: "fill" })
      : pipeline.resize(512, 512, { fit: "inside" });
    return resized.webp({ quality: 82 }).buffer();
  });
  return addStickerExif(webp, {
    pack: options.pack,
    author: options.author,
  });
}

/**
 * Any video / GIF -> 512x512 animated WebP sticker (silent, standard WhatsApp sticker).
 */
export async function videoToAnimatedSticker(
  inputBuffer: Buffer,
  options: {
    pack?: string;
    author?: string;
    crop?: boolean;
    maxSeconds?: number;
    fps?: number;
  } = {},
): Promise<Buffer> {
  const maxSeconds = options.maxSeconds ?? 7;
  const fps = options.fps ?? 15;
  const vf = options.crop
    ? `fps=${fps},scale=512:512:force_original_aspect_ratio=increase:flags=lanczos,crop=512:512`
    : `fps=${fps},scale=512:512:force_original_aspect_ratio=decrease:flags=lanczos,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000`;

  const webpBuf = await withTempFiles(
    inputBuffer,
    "mp4",
    "webp",
    async (inPath, outPath) => {
      await runFfmpeg([
        "-i",
        inPath,
        "-t",
        String(maxSeconds),
        "-vf",
        vf,
        "-vcodec",
        "libwebp",
        "-lossless",
        "0",
        "-compression_level",
        "6",
        "-q:v",
        "55",
        "-loop",
        "0",
        "-preset",
        "default",
        "-an",
        "-fps_mode",
        "passthrough",
        outPath,
      ]);
      return Buffer.from(await Bun.file(outPath).arrayBuffer());
    },
  );

  return addStickerExif(webpBuf, {
    pack: options.pack,
    author: options.author,
  });
}

/**
 * Gets media duration in whole seconds via ffprobe (clamped to maxSeconds).
 */
export async function getMediaDurationSeconds(
  inputBuffer: Buffer,
  maxSeconds = 7,
): Promise<number> {
  const id = crypto.randomUUID().slice(0, 10);
  const inputPath = path.join(os.tmpdir(), `wabot-dur-${id}.bin`);
  await Bun.write(inputPath, inputBuffer);
  try {
    const ffprobeBin = await getFfprobeBin();
    const proc = Bun.spawn(
      [
        ffprobeBin,
        "-v",
        "error",
        "-show_entries",
        "format=duration",
        "-of",
        "default=noprint_wrappers=1:nokey=1",
        inputPath,
      ],
      { stdout: "pipe", stderr: "pipe" },
    );
    const [stdout, code] = await Promise.all([
      new Response(proc.stdout).text(),
      proc.exited,
    ]);
    if (code === 0) {
      const parsed = parseFloat(stdout.trim());
      if (Number.isFinite(parsed) && parsed > 0) {
        return Math.max(1, Math.min(maxSeconds, Math.round(parsed)));
      }
    }
    return maxSeconds;
  } catch {
    return maxSeconds;
  } finally {
    rmSync(inputPath, { force: true });
  }
}

/**
 * Video -> Native WhatsApp Sound Sticker bundle:
 * Produces a 512x512 animated WebP sticker + OGG Opus audio + duration (for audioStickerMessage).
 */
export async function videoToSoundSticker(
  inputBuffer: Buffer,
  options: {
    pack?: string;
    author?: string;
    crop?: boolean;
    maxSeconds?: number;
  } = {},
): Promise<{
  sticker: Buffer;
  audio: Buffer | null;
  seconds: number;
}> {
  const maxSeconds = options.maxSeconds ?? 7;
  const [sticker, audioPresent, seconds] = await Promise.all([
    videoToAnimatedSticker(inputBuffer, options),
    hasAudioStream(inputBuffer),
    getMediaDurationSeconds(inputBuffer, maxSeconds),
  ]);

  if (!audioPresent) {
    return { sticker, audio: null, seconds: 0 };
  }

  const audio = await extractAudio(inputBuffer, {
    asVoiceNote: true,
    maxSeconds,
  });
  return { sticker, audio, seconds };
}

/**
 * Static sticker or image -> PNG / JPG / WEBP using native Bun.Image.
 */
export async function convertImageFormat(
  inputBuffer: Buffer,
  format: "png" | "jpg" | "jpeg" | "webp",
  options: { width?: number; quality?: number } = {},
): Promise<Buffer> {
  const quality = options.quality ?? 90;
  return withBunImage(inputBuffer, (initial) => {
    let pipeline = initial;
    if (options.width && options.width > 0 && options.width <= 4096) {
      pipeline = pipeline.resize(options.width, options.width, {
        fit: "inside",
        withoutEnlargement: true,
      });
    }
    if (format === "jpg" || format === "jpeg") {
      return pipeline.jpeg({ quality }).buffer();
    }
    if (format === "webp") {
      return pipeline.webp({ quality }).buffer();
    }
    return pipeline.png().buffer();
  });
}

/**
 * Animated WebP sticker or video -> WhatsApp-compatible MP4 (for gifPlayback or normal video).
 */
export async function convertToMp4(
  inputBuffer: Buffer,
  options: {
    inputExt?: string;
    mute?: boolean;
    audioBuffer?: Buffer | null;
  } = {},
): Promise<Buffer> {
  const inputExt = options.inputExt || "webp";
  return withTempFiles(
    inputBuffer,
    inputExt,
    "mp4",
    async (inPath, outPath) => {
      const hasExtraAudio = Boolean(options.audioBuffer && !options.mute);
      const audioPath = hasExtraAudio
        ? path.join(
            os.tmpdir(),
            `wabot-aud-${crypto.randomUUID().slice(0, 10)}.ogg`,
          )
        : null;

      if (audioPath && options.audioBuffer) {
        await Bun.write(audioPath, options.audioBuffer);
      }

      try {
        const args = ["-i", inPath];
        if (audioPath) {
          args.push("-i", audioPath);
        }
        args.push(
          "-vf",
          "scale=trunc(iw/2)*2:trunc(ih/2)*2",
          "-c:v",
          "libx264",
          "-pix_fmt",
          "yuv420p",
          "-movflags",
          "+faststart",
        );
        if (options.mute) {
          args.push("-an");
        } else {
          args.push("-c:a", "aac", "-b:a", "128k");
          if (audioPath) {
            args.push("-shortest");
          }
        }
        args.push(outPath);

        await runFfmpeg(args);
        return Buffer.from(await Bun.file(outPath).arrayBuffer());
      } finally {
        if (audioPath) rmSync(audioPath, { force: true });
      }
    },
  );
}

/**
 * Extract audio from video/media as MP3 or OGG Opus voice note.
 */
export async function extractAudio(
  inputBuffer: Buffer,
  options: {
    asVoiceNote?: boolean;
    maxSeconds?: number;
    inputExt?: string;
  } = {},
): Promise<Buffer> {
  const ext = options.asVoiceNote ? "ogg" : "mp3";
  const inExt = options.inputExt || "mp4";
  return withTempFiles(inputBuffer, inExt, ext, async (inPath, outPath) => {
    const args = ["-i", inPath, "-vn"];
    if (options.maxSeconds) {
      args.push("-t", String(options.maxSeconds));
    }
    if (options.asVoiceNote) {
      args.push("-c:a", "libopus", "-b:a", "64k", "-vbr", "on");
    } else {
      args.push("-c:a", "libmp3lame", "-q:a", "3");
    }
    args.push(outPath);

    await runFfmpeg(args);
    return Buffer.from(await Bun.file(outPath).arrayBuffer());
  });
}

/**
 * Merges a static image or video with a custom audio buffer into a playable WhatsApp MP4.
 */
export async function mixVisualWithAudio(
  visualBuffer: Buffer,
  audioBuffer: Buffer,
  options: {
    visualType: "image" | "video";
    crop?: boolean;
    maxSeconds?: number;
  },
): Promise<Buffer> {
  const id = crypto.randomUUID().slice(0, 10);
  const visExt = options.visualType === "image" ? "png" : "mp4";
  const visPath = path.join(os.tmpdir(), `wabot-mix-v-${id}.${visExt}`);
  const audPath = path.join(os.tmpdir(), `wabot-mix-a-${id}.bin`);
  const outPath = path.join(os.tmpdir(), `wabot-mix-o-${id}.mp4`);

  const preparedVisual =
    options.visualType === "image"
      ? await withBunImage(visualBuffer, (pipeline) => pipeline.png().buffer())
      : visualBuffer;

  await Promise.all([
    Bun.write(visPath, preparedVisual),
    Bun.write(audPath, audioBuffer),
  ]);

  const maxSeconds = options.maxSeconds ?? 60;
  const vf = options.crop
    ? "scale=720:720:force_original_aspect_ratio=increase:flags=lanczos,crop=720:720"
    : "scale=trunc(iw/2)*2:trunc(ih/2)*2";

  try {
    const args =
      options.visualType === "image"
        ? [
            "-loop",
            "1",
            "-i",
            visPath,
            "-i",
            audPath,
            "-t",
            String(maxSeconds),
            "-vf",
            vf,
            "-c:v",
            "libx264",
            "-tune",
            "stillimage",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "aac",
            "-b:a",
            "128k",
            "-map",
            "0:v:0",
            "-map",
            "1:a:0",
            "-shortest",
            "-movflags",
            "+faststart",
            outPath,
          ]
        : [
            "-i",
            visPath,
            "-i",
            audPath,
            "-t",
            String(maxSeconds),
            "-vf",
            vf,
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "aac",
            "-b:a",
            "128k",
            "-map",
            "0:v:0",
            "-map",
            "1:a:0",
            "-shortest",
            "-movflags",
            "+faststart",
            outPath,
          ];

    await runFfmpeg(args);
    return Buffer.from(await Bun.file(outPath).arrayBuffer());
  } finally {
    rmSync(visPath, { force: true });
    rmSync(audPath, { force: true });
    rmSync(outPath, { force: true });
  }
}

/**
 * Merges an image or video with a custom audio buffer into a Native WhatsApp Sound Sticker bundle.
 */
export async function mixToSoundSticker(
  visualBuffer: Buffer,
  audioBuffer: Buffer,
  options: {
    visualType: "image" | "video";
    pack?: string;
    author?: string;
    crop?: boolean;
    maxSeconds?: number;
  },
): Promise<{ sticker: Buffer; audio: Buffer; seconds: number }> {
  const maxSeconds = options.maxSeconds ?? 7;
  const [sticker, audio, seconds] = await Promise.all([
    options.visualType === "video"
      ? videoToAnimatedSticker(visualBuffer, {
          pack: options.pack,
          author: options.author,
          crop: options.crop,
          maxSeconds,
        })
      : imageToSticker(visualBuffer, {
          pack: options.pack,
          author: options.author,
          crop: options.crop,
        }),
    extractAudio(audioBuffer, { asVoiceNote: true, maxSeconds }),
    getMediaDurationSeconds(audioBuffer, maxSeconds),
  ]);

  return { sticker, audio, seconds };
}

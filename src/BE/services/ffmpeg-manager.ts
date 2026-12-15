import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { generateLog } from "../utils/logger";

const IS_WIN = process.platform === "win32";
const FFMPEG_NAME = IS_WIN ? "ffmpeg.exe" : "ffmpeg";
const FFPROBE_NAME = IS_WIN ? "ffprobe.exe" : "ffprobe";
const LOCAL_BIN_DIR = path.join(os.homedir(), ".erzysh", "bin");

const WIN_DOWNLOAD_URLS = [
  "https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip",
  "https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-gpl.zip",
];

let resolvedFfmpegPath: string | null = null;
let resolvedFfprobePath: string | null = null;
let installPromise: Promise<boolean> | null = null;

function prependToPath(dir: string): void {
  const sep = IS_WIN ? ";" : ":";
  const current = process.env.PATH || "";
  const parts = current.split(sep).filter(Boolean);
  const normalized = dir.toLowerCase();
  if (!parts.some((p) => p.toLowerCase() === normalized)) {
    process.env.PATH = `${dir}${sep}${current}`;
  }
}

function findExecutableRecursive(
  dir: string,
  targetName: string,
  maxDepth = 4,
): string | null {
  if (maxDepth < 0 || !existsSync(dir)) return null;
  try {
    const entries = readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isFile() && entry.name.toLowerCase() === targetName) {
        return full;
      }
      if (entry.isDirectory()) {
        const found = findExecutableRecursive(full, targetName, maxDepth - 1);
        if (found) return found;
      }
    }
  } catch {
    // Ignore permission errors
  }
  return null;
}

function discoverExistingBinaries(): boolean {
  const fromPathFfmpeg = Bun.which("ffmpeg");
  const fromPathFfprobe = Bun.which("ffprobe");
  if (fromPathFfmpeg) {
    resolvedFfmpegPath = fromPathFfmpeg;
    resolvedFfprobePath = fromPathFfprobe || FFPROBE_NAME;
    return true;
  }

  const candidateDirs: string[] = [LOCAL_BIN_DIR];
  if (IS_WIN) {
    const localAppData = process.env.LOCALAPPDATA || "";
    const userProfile = process.env.USERPROFILE || os.homedir();
    candidateDirs.push(
      path.join(localAppData, "Microsoft", "WinGet", "Links"),
      path.join(userProfile, "scoop", "shims"),
      "C:\\ffmpeg\\bin",
      "C:\\ProgramData\\chocolatey\\bin",
    );
  } else {
    candidateDirs.push("/usr/local/bin", "/usr/bin", "/opt/homebrew/bin");
  }

  for (const dir of candidateDirs) {
    const ffmpegCandidate = path.join(dir, FFMPEG_NAME);
    if (existsSync(ffmpegCandidate)) {
      resolvedFfmpegPath = ffmpegCandidate;
      const ffprobeCandidate = path.join(dir, FFPROBE_NAME);
      resolvedFfprobePath = existsSync(ffprobeCandidate)
        ? ffprobeCandidate
        : FFPROBE_NAME;
      prependToPath(dir);
      return true;
    }
  }

  // Deep scan WinGet Packages directory on Windows (in case links haven't refreshed)
  if (IS_WIN && process.env.LOCALAPPDATA) {
    const wingetPkgDir = path.join(
      process.env.LOCALAPPDATA,
      "Microsoft",
      "WinGet",
      "Packages",
    );
    if (existsSync(wingetPkgDir)) {
      try {
        for (const entry of readdirSync(wingetPkgDir)) {
          if (!entry.toLowerCase().includes("ffmpeg")) continue;
          const found = findExecutableRecursive(
            path.join(wingetPkgDir, entry),
            FFMPEG_NAME,
            4,
          );
          if (found) {
            const binDir = path.dirname(found);
            resolvedFfmpegPath = found;
            const probe = path.join(binDir, FFPROBE_NAME);
            resolvedFfprobePath = existsSync(probe) ? probe : FFPROBE_NAME;
            prependToPath(binDir);
            return true;
          }
        }
      } catch {
        // Ignore scan errors
      }
    }
  }

  return false;
}

async function installFfmpegWindows(): Promise<boolean> {
  mkdirSync(LOCAL_BIN_DIR, { recursive: true });
  const tempDir = path.join(
    os.tmpdir(),
    `wabot-ffmpeg-${crypto.randomUUID().slice(0, 8)}`,
  );
  const zipPath = path.join(tempDir, "ffmpeg.zip");
  const extractDir = path.join(tempDir, "extracted");

  try {
    mkdirSync(extractDir, { recursive: true });

    let downloaded = false;
    for (const url of WIN_DOWNLOAD_URLS) {
      try {
        generateLog(
          { type: "info", system: "FFmpeg" },
          `Mengunduh FFmpeg portable dari ${url}...`,
        );
        const res = await fetch(url, { redirect: "follow" });
        if (!res.ok) continue;

        const arrayBuf = await res.arrayBuffer();
        if (arrayBuf.byteLength < 5_000_000) continue;

        await Bun.write(zipPath, arrayBuf);
        downloaded = true;
        break;
      } catch (err) {
        generateLog(
          { type: "warn", system: "FFmpeg" },
          `Gagal mengunduh dari ${url}:`,
          err,
        );
      }
    }

    if (downloaded) {
      generateLog(
        { type: "info", system: "FFmpeg" },
        "Mengekstrak ffmpeg.exe & ffprobe.exe...",
      );

      // Windows 10/11 memiliki tar.exe bawaan yang jauh lebih cepat dari Expand-Archive
      let extracted = false;
      const tarBin = Bun.which("tar");
      if (tarBin) {
        const proc = Bun.spawn([tarBin, "-xf", zipPath, "-C", extractDir], {
          stdout: "pipe",
          stderr: "pipe",
        });
        const code = await proc.exited;
        if (code === 0) extracted = true;
      }

      if (!extracted) {
        const psProc = Bun.spawn(
          [
            "powershell",
            "-NoProfile",
            "-ExecutionPolicy",
            "Bypass",
            "-Command",
            `Expand-Archive -Path '${zipPath}' -DestinationPath '${extractDir}' -Force`,
          ],
          { stdout: "pipe", stderr: "pipe" },
        );
        const psCode = await psProc.exited;
        if (psCode === 0) extracted = true;
      }

      if (extracted) {
        const foundFfmpeg = findExecutableRecursive(extractDir, FFMPEG_NAME, 4);
        const foundFfprobe = findExecutableRecursive(
          extractDir,
          FFPROBE_NAME,
          4,
        );
        if (foundFfmpeg) {
          const destFfmpeg = path.join(LOCAL_BIN_DIR, FFMPEG_NAME);
          copyFileSync(foundFfmpeg, destFfmpeg);
          resolvedFfmpegPath = destFfmpeg;

          if (foundFfprobe) {
            const destFfprobe = path.join(LOCAL_BIN_DIR, FFPROBE_NAME);
            copyFileSync(foundFfprobe, destFfprobe);
            resolvedFfprobePath = destFfprobe;
          }

          prependToPath(LOCAL_BIN_DIR);
          generateLog(
            { type: "success", system: "FFmpeg" },
            `FFmpeg berhasil dipasang otomatis di ${LOCAL_BIN_DIR}`,
          );
          return true;
        }
      }
    }

    // Fallback: winget silent install
    const wingetBin = Bun.which("winget");
    if (wingetBin) {
      generateLog(
        { type: "info", system: "FFmpeg" },
        "Mencoba instalasi FFmpeg melalui winget...",
      );
      const proc = Bun.spawn(
        [
          wingetBin,
          "install",
          "--id",
          "Gyan.FFmpeg",
          "-e",
          "--silent",
          "--accept-package-agreements",
          "--accept-source-agreements",
        ],
        { stdout: "pipe", stderr: "pipe" },
      );
      const code = await proc.exited;
      if (code === 0 && discoverExistingBinaries()) {
        generateLog(
          { type: "success", system: "FFmpeg" },
          `FFmpeg berhasil dipasang melalui winget (${resolvedFfmpegPath}).`,
        );
        return true;
      }
    }

    return false;
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

async function installFfmpegUnix(): Promise<boolean> {
  if (process.platform === "darwin") {
    const brew = Bun.which("brew");
    if (brew) {
      generateLog(
        { type: "info", system: "FFmpeg" },
        "Menginstal FFmpeg melalui Homebrew...",
      );
      const proc = Bun.spawn([brew, "install", "ffmpeg"], {
        stdout: "pipe",
        stderr: "pipe",
      });
      if ((await proc.exited) === 0 && discoverExistingBinaries()) {
        return true;
      }
    }
    return false;
  }

  // Linux: coba apt-get non-interaktif jika tersedia
  const apt = Bun.which("apt-get");
  if (apt) {
    const isRoot =
      typeof process.getuid === "function" && process.getuid() === 0;
    const prefix = isRoot ? [] : ["sudo", "-n"];
    const proc = Bun.spawn(
      [
        ...prefix,
        "sh",
        "-c",
        "apt-get update -qq && apt-get install -y -qq ffmpeg",
      ],
      { stdout: "pipe", stderr: "pipe" },
    );
    if ((await proc.exited) === 0 && discoverExistingBinaries()) {
      generateLog(
        { type: "success", system: "FFmpeg" },
        "FFmpeg berhasil dipasang melalui apt-get.",
      );
      return true;
    }
  }

  return false;
}

/**
 * Memastikan ffmpeg & ffprobe tersedia di sistem. Jika belum ada, otomatis diunduh & dipasang.
 */
export async function ensureFfmpegInstalled(): Promise<boolean> {
  if (resolvedFfmpegPath && existsSync(resolvedFfmpegPath)) {
    return true;
  }

  if (discoverExistingBinaries()) {
    return true;
  }

  if (installPromise) {
    return installPromise;
  }

  installPromise = (async () => {
    try {
      generateLog(
        { type: "warn", system: "FFmpeg" },
        "FFmpeg tidak ditemukan di PATH. Memulai instalasi otomatis...",
      );
      const ok = IS_WIN
        ? await installFfmpegWindows()
        : await installFfmpegUnix();
      if (!ok) {
        generateLog(
          { type: "error", system: "FFmpeg" },
          "Instalasi otomatis FFmpeg gagal. Silakan pasang FFmpeg secara manual.",
        );
      }
      return ok;
    } catch (error) {
      generateLog(
        { type: "error", system: "FFmpeg" },
        "Error saat instalasi otomatis FFmpeg:",
        error,
      );
      return false;
    } finally {
      installPromise = null;
    }
  })();

  return installPromise;
}

export async function getFfmpegBin(): Promise<string> {
  await ensureFfmpegInstalled();
  return resolvedFfmpegPath || FFMPEG_NAME;
}

export async function getFfprobeBin(): Promise<string> {
  await ensureFfmpegInstalled();
  return resolvedFfprobePath || FFPROBE_NAME;
}

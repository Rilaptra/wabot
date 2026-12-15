import { generateLog } from "../utils/logger";

export interface AutoUpdaterStatus {
  enabled: boolean;
  intervalMins: number;
  checking: boolean;
  updating: boolean;
  currentCommit: string | null;
  latestRemoteCommit: string | null;
  behindCount: number;
  upToDate: boolean | null;
  lastCheckAt: number | null;
  lastUpdateAt: number | null;
  lastResult: string | null;
}

const DEFAULT_INTERVAL_MINS = 5;
const MIN_INTERVAL_MINS = 1;
const MAX_INTERVAL_MINS = 1440;
const INITIAL_DELAY_MS = 45_000;

let timer: ReturnType<typeof setInterval> | null = null;
let initialTimer: ReturnType<typeof setTimeout> | null = null;
let checking = false;
let updating = false;
let currentCommit: string | null = null;
let latestRemoteCommit: string | null = null;
let behindCount = 0;
let upToDate: boolean | null = null;
let lastCheckAt: number | null = null;
let lastUpdateAt: number | null = null;
let lastResult: string | null = null;
let shutdownHandler: ((signal: string) => Promise<void>) | null = null;

function isAutoUpdateEnabled(): boolean {
  const raw = (process.env.AUTO_UPDATE ?? "true").trim().toLowerCase();
  return raw !== "false" && raw !== "0" && raw !== "off" && raw !== "no";
}

function getIntervalMins(): number {
  const parsed = Number(
    process.env.AUTO_UPDATE_INTERVAL_MINS || DEFAULT_INTERVAL_MINS,
  );
  if (!Number.isFinite(parsed) || parsed < MIN_INTERVAL_MINS) {
    return DEFAULT_INTERVAL_MINS;
  }
  return Math.min(Math.floor(parsed), MAX_INTERVAL_MINS);
}

async function runCmd(
  cmd: string[],
  timeoutMs = 30_000,
): Promise<{ ok: boolean; code: number; stdout: string; stderr: string }> {
  try {
    const proc = Bun.spawn(cmd, {
      cwd: process.cwd(),
      stdout: "pipe",
      stderr: "pipe",
    });

    const timeout = setTimeout(() => {
      try {
        proc.kill();
      } catch {
        // ignore
      }
    }, timeoutMs);

    const [stdout, stderr, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    clearTimeout(timeout);

    return {
      ok: code === 0,
      code,
      stdout: stdout.trim(),
      stderr: stderr.trim(),
    };
  } catch (err) {
    return {
      ok: false,
      code: -1,
      stdout: "",
      stderr: err instanceof Error ? err.message : String(err),
    };
  }
}

export function getAutoUpdaterStatus(): AutoUpdaterStatus {
  return {
    enabled: isAutoUpdateEnabled(),
    intervalMins: getIntervalMins(),
    checking,
    updating,
    currentCommit,
    latestRemoteCommit,
    behindCount,
    upToDate,
    lastCheckAt,
    lastResult,
    lastUpdateAt,
  };
}

export async function checkAndApplyAutoUpdate(
  trigger: "timer" | "manual" = "timer",
): Promise<{ updated: boolean; message: string }> {
  if (!isAutoUpdateEnabled() && trigger === "timer") {
    return { updated: false, message: "Auto-update dinonaktifkan via env." };
  }
  if (checking || updating) {
    return { updated: false, message: "Pemeriksaan update sedang berjalan." };
  }

  checking = true;
  lastCheckAt = Date.now();

  try {
    const headRes = await runCmd(
      ["git", "rev-parse", "--short", "HEAD"],
      8_000,
    );
    if (!headRes.ok) {
      lastResult = "Bukan repositori git";
      return { updated: false, message: lastResult };
    }
    currentCommit = headRes.stdout;

    // Fetch latest remote branch without touching working tree
    const fetchRes = await runCmd(
      ["git", "fetch", "origin", "main", "--quiet"],
      20_000,
    );
    if (!fetchRes.ok) {
      lastResult = `git fetch gagal: ${fetchRes.stderr.slice(0, 120)}`;
      generateLog({ type: "warn", system: "AutoUpdate" }, lastResult);
      return { updated: false, message: lastResult };
    }

    const remoteHeadRes = await runCmd(
      ["git", "rev-parse", "--short", "origin/main"],
      8_000,
    );
    if (remoteHeadRes.ok && remoteHeadRes.stdout) {
      latestRemoteCommit = remoteHeadRes.stdout;
    }

    const behindRes = await runCmd(
      ["git", "rev-list", "--count", "HEAD..origin/main"],
      8_000,
    );
    behindCount = Number(behindRes.stdout || "0");
    if (!behindRes.ok || behindCount <= 0) {
      behindCount = 0;
      upToDate = true;
      lastResult = `Up-to-date (${currentCommit})`;
      return { updated: false, message: lastResult };
    }
    upToDate = false;

    // Protect local development repos with uncommitted tracked changes
    const dirtyRes = await runCmd(
      ["git", "status", "--porcelain", "-uno"],
      8_000,
    );
    if (dirtyRes.ok && dirtyRes.stdout.length > 0) {
      lastResult = `Ada ${behindCount} commit baru, tetapi dilewati karena ada perubahan lokal belum di-commit`;
      generateLog({ type: "warn", system: "AutoUpdate" }, lastResult);
      return { updated: false, message: lastResult };
    }

    updating = true;
    generateLog(
      { type: "info", system: "AutoUpdate" },
      `Ditemukan ${behindCount} commit baru di origin/main. Menarik pembaruan otomatis...`,
    );

    const diffFilesRes = await runCmd(
      ["git", "diff", "--name-only", "HEAD..origin/main"],
      8_000,
    );
    const changedFiles = diffFilesRes.stdout.split(/\r?\n/).filter(Boolean);
    const depsChanged = changedFiles.some(
      (f) => f === "package.json" || f === "bun.lock",
    );

    const pullRes = await runCmd(
      ["git", "pull", "--ff-only", "origin", "main"],
      30_000,
    );
    if (!pullRes.ok) {
      lastResult = `git pull gagal: ${pullRes.stderr.slice(0, 160)}`;
      generateLog({ type: "error", system: "AutoUpdate" }, lastResult);
      return { updated: false, message: lastResult };
    }

    if (depsChanged) {
      generateLog(
        { type: "info", system: "AutoUpdate" },
        "Perubahan dependensi terdeteksi — menjalankan bun install...",
      );
      const installRes = await runCmd(["bun", "install"], 60_000);
      if (!installRes.ok) {
        generateLog(
          { type: "warn", system: "AutoUpdate" },
          `bun install selesai dengan warning: ${installRes.stderr.slice(0, 140)}`,
        );
      }
    }

    const newHeadRes = await runCmd(
      ["git", "rev-parse", "--short", "HEAD"],
      8_000,
    );
    const newCommit = newHeadRes.ok ? newHeadRes.stdout : "latest";
    currentCommit = newCommit;
    latestRemoteCommit = newCommit;
    const appliedCount = behindCount;
    behindCount = 0;
    upToDate = true;
    lastUpdateAt = Date.now();
    lastResult = `Updated to ${newCommit} (+${appliedCount} commit)`;

    generateLog(
      { type: "success", system: "AutoUpdate" },
      `Update selesai (${newCommit}). Melakukan graceful restart agar kode baru aktif...`,
    );

    // Trigger graceful shutdown so Ghost Agent watchdog immediately respawns Wabot on new code
    if (shutdownHandler) {
      setTimeout(() => {
        void shutdownHandler?.("AUTO_UPDATE");
      }, 1500);
    }

    return { updated: true, message: lastResult };
  } finally {
    checking = false;
    updating = false;
  }
}

export function triggerGracefulRestart(
  reason = "MANUAL_RESTART",
  delayMs = 1200,
): boolean {
  if (!shutdownHandler) return false;
  setTimeout(() => {
    void shutdownHandler?.(reason);
  }, delayMs);
  return true;
}

export function startAutoUpdater(
  onShutdown: (signal: string) => Promise<void>,
): void {
  shutdownHandler = onShutdown;
  stopAutoUpdater();

  void runCmd(["git", "rev-parse", "--short", "HEAD"], 5_000).then((r) => {
    if (r.ok && r.stdout) currentCommit = r.stdout;
  });

  if (!isAutoUpdateEnabled()) {
    generateLog(
      { type: "info", system: "AutoUpdate" },
      "Auto-updater dinonaktifkan (AUTO_UPDATE=false).",
    );
    return;
  }

  const intervalMins = getIntervalMins();
  const intervalMs = intervalMins * 60 * 1000;

  initialTimer = setTimeout(() => {
    void checkAndApplyAutoUpdate("timer");
  }, INITIAL_DELAY_MS);

  timer = setInterval(() => {
    void checkAndApplyAutoUpdate("timer");
  }, intervalMs);

  generateLog(
    { type: "info", system: "AutoUpdate" },
    `Auto-updater aktif (cek origin/main otomatis setiap ${intervalMins} menit).`,
  );
}

export function stopAutoUpdater(): void {
  if (initialTimer) {
    clearTimeout(initialTimer);
    initialTimer = null;
  }
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}

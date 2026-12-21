import { readdirSync, statSync, unlinkSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import chalk from "chalk";
import {
  flushRemoteAuthState,
  pullRemoteAuthState,
  pullRemoteBotConfig,
  setOnFencedOut,
} from "./BE/core/auth-sync";
import {
  flushRemoteSnipeEntries,
  pullRemoteSnipeEntries,
} from "./BE/core/snipe-sync";
import { startAutoUpdater, stopAutoUpdater } from "./BE/core/auto-updater";
import { connectToWhatsApp } from "./BE/core/bot";
import { loadConfig } from "./BE/core/config";
import { pullRemoteBotEnv } from "./BE/core/env-store";
import { Server } from "./BE/core/server";
import { closeDatabase } from "./BE/services/database";
import { ensureFfmpegInstalled } from "./BE/services/ffmpeg-manager";
import { generateLog, progressBar } from "./BE/utils/logger";

const timestamp = Date.now();

function cleanupStaleTempFiles(): void {
  try {
    const tmpDir = os.tmpdir();
    const cutoff = Date.now() - 60 * 60 * 1000;
    for (const name of readdirSync(tmpDir)) {
      if (!name.startsWith("wabot-")) continue;
      const full = path.join(tmpDir, name);
      try {
        const st = statSync(full);
        if (st.isFile() && st.mtimeMs < cutoff) {
          unlinkSync(full);
        }
      } catch {
        // ignore individual temp file errors
      }
    }
  } catch {
    // ignore tmpdir scan errors
  }
}

async function main() {
  cleanupStaleTempFiles();
  void ensureFfmpegInstalled();
  await loadConfig();

  progressBar(0, 3, timestamp, { title: "Initializing Control Server" });
  const server = new Server({ connection: "connecting" });
  await server.start();

  progressBar(1, 3, timestamp, { title: "Syncing Auth & Connecting WhatsApp" });
  await pullRemoteAuthState();
  await pullRemoteSnipeEntries();
  await pullRemoteBotConfig();
  await pullRemoteBotEnv();
  const botInstance = await connectToWhatsApp();

  progressBar(3, 3, timestamp, { title: "Wabot v2 Ready!" });
  generateLog(
    { type: "success", system: "main" },
    chalk.green("Wabot v2 & Dashboard started successfully!"),
  );

  const shutdown = async (signal: string) => {
    generateLog(
      { type: "warn", system: "main" },
      `Menerima sinyal ${signal}. Memulai graceful shutdown...`,
    );
    try {
      stopAutoUpdater();
      await flushRemoteSnipeEntries("shutdown");
      await flushRemoteAuthState("shutdown");
      await server.stop();
      const activeSock = Server.botInstance ?? botInstance;
      activeSock?.end(new Error(`Shutdown by ${signal}`));
      closeDatabase();
      generateLog({ type: "warn", system: "main" }, "Sampai jumpa!");
      process.exit(0);
    } catch (err) {
      generateLog(
        { type: "error", system: "main" },
        "Gagal melakukan graceful shutdown:",
        err,
      );
      closeDatabase();
      process.exit(1);
    }
  };

  setOnFencedOut(() => {
    void shutdown("FENCED_OUT");
  });

  startAutoUpdater(shutdown);

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

main().catch((err) => {
  generateLog(
    { type: "error", system: "main" },
    "Terjadi error fatal saat menjalankan aplikasi:",
    err,
  );
  closeDatabase();
  process.exit(1);
});

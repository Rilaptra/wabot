import * as dotenv from "dotenv";
import { connectToWhatsApp } from "./lib/socket";
import { generateLog } from "./lib/utils";
import { loadConfig } from "./lib/config";
import { startExpressServer } from "./server"; // Import the server starter

// Load environment variables
dotenv.config();

const RETRY_DELAY = 5000;

/**
 * Fungsi utama untuk menjalankan bot.
 * Meng-handle koneksi awal dan mencoba kembali jika gagal.
 */
async function main() {
  try {
    // Muat konfigurasi
    await loadConfig();

    // Mulai koneksi ke WhatsApp dan server Express secara bersamaan
    await Promise.all([
      connectToWhatsApp(),
      startExpressServer()
    ]);

    generateLog(
      { type: "info", system: "Main" },
      "Bot and Express server started successfully."
    );

  } catch (error) {
    generateLog(
      { type: "error", system: "Main" },
      "Failed to start the application (Bot or Express Server):",
      error
    );
    generateLog(
      { type: "info", system: "Main" },
      `Retrying application startup in ${RETRY_DELAY / 1000} seconds...`
    );
    // Tunggu sebelum mencoba lagi
    setTimeout(main, RETRY_DELAY);
  }
}

// Jalankan fungsi utama
main();

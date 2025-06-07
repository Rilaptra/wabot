import * as dotenv from "dotenv";
import { connectToWhatsApp } from "./lib/socket";
import { generateLog } from "./lib/utils";
import { loadConfig } from "./lib/config";

// Load environment variables
dotenv.config();

const RETRY_DELAY = 5000;

/**
 * Fungsi utama untuk menjalankan bot.
 * Meng-handle koneksi awal dan mencoba kembali jika gagal.
 */
async function main() {
  try {
    // Muat konfigurasi sebelum memulai koneksi
    await loadConfig();
    // Mulai koneksi ke WhatsApp
    await connectToWhatsApp();
  } catch (error) {
    generateLog(
      { type: "error", system: "Main" },
      "Failed to start the bot:",
      error
    );
    generateLog(
      { type: "info", system: "Main" },
      `Retrying to connect in ${RETRY_DELAY / 1000} seconds...`
    );
    // Tunggu sebelum mencoba lagi
    setTimeout(main, RETRY_DELAY);
  }
}

// Jalankan fungsi utama
main();

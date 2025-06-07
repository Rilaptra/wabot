import { promises as fs } from "fs";
import path from "path";
import { generateLog } from "./utils";

// Path menuju file konfigurasi
const configPath = path.join(process.cwd(), "config.json");

// Interface untuk struktur konfigurasi
interface IConfig {
  prefix: string[];
  admins: string[];
}

// Inisialisasi konfigurasi default
let config: IConfig = {
  prefix: ["."],
  admins: [],
};

/**
 * Memuat konfigurasi dari config.json.
 * Jika file tidak ada, akan dibuat dengan nilai default.
 */
export async function loadConfig(): Promise<void> {
  try {
    const data = await fs.readFile(configPath, "utf-8");
    config = JSON.parse(data);
    generateLog(
      { type: "info", system: "Config" },
      "Configuration loaded successfully."
    );
  } catch (error: any) {
    if (error.code === "ENOENT") {
      // File tidak ditemukan, buat baru
      generateLog(
        { type: "warn", system: "Config" },
        "config.json not found, creating a new one with default values."
      );
      await saveConfig();
    } else {
      generateLog(
        { type: "error", system: "Config" },
        "Failed to load config.json:",
        error
      );
      // Keluar jika ada error parsing atau I/O lain, karena bot tidak bisa jalan tanpa config.
      process.exit(1);
    }
  }
}

/**
 * Menyimpan konfigurasi saat ini ke file config.json.
 */
export async function saveConfig(): Promise<void> {
  try {
    await fs.writeFile(configPath, JSON.stringify(config, null, 2));
    generateLog(
      { type: "info", system: "Config" },
      "Configuration saved successfully."
    );
  } catch (error) {
    generateLog(
      { type: "error", system: "Config" },
      "Failed to save config.json:",
      error
    );
  }
}

/**
 * Mendapatkan konfigurasi yang sedang berjalan.
 * @returns {IConfig} Objek konfigurasi.
 */
export function getConfig(): IConfig {
  return config;
}

import path from "node:path";
import { generateLog } from "../utils/logger";

const configPath = path.join(process.cwd(), "config.json");

export interface IConfig {
  prefix: string[];
  admins: string[];
  port?: number;
}

let config: IConfig = {
  prefix: ["."],
  admins: [],
};

/**
 * Memuat konfigurasi dari config.json menggunakan Bun.file().
 * Jika file tidak ada, akan dibuat dengan nilai default.
 */
export async function loadConfig(): Promise<void> {
  try {
    const file = Bun.file(configPath);
    if (!(await file.exists())) {
      generateLog(
        { type: "warn", system: "Config" },
        "config.json not found, creating a new one with default values.",
      );
      await saveConfig();
      return;
    }

    config = (await file.json()) as IConfig;
    generateLog(
      { type: "info", system: "Config" },
      "Configuration loaded successfully.",
    );
  } catch (error) {
    generateLog(
      { type: "error", system: "Config" },
      "Failed to load config.json:",
      error,
    );
    process.exit(1);
  }
}

/**
 * Menyimpan konfigurasi saat ini ke file config.json menggunakan Bun.write().
 */
export async function saveConfig(): Promise<void> {
  try {
    await Bun.write(configPath, JSON.stringify(config, null, 2));
    generateLog(
      { type: "info", system: "Config" },
      "Configuration saved successfully.",
    );
  } catch (error) {
    generateLog(
      { type: "error", system: "Config" },
      "Failed to save config.json:",
      error,
    );
  }
}

export { config };

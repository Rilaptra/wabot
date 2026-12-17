import path from "node:path";
import { generateLog } from "../utils/logger";

const configPath = path.join(process.cwd(), "config.json");

export interface IConfig {
  prefix: string[];
  admins: string[];
  port?: number;
  stickerPack?: string;
  stickerAuthor?: string;
  aiModerationGroups?: string[];
}

const DEFAULT_CONFIG: IConfig = {
  prefix: ["."],
  admins: [],
  port: 3000,
  stickerPack: "Erzy.sh Stickers",
  stickerAuthor: "Wabot v2",
};

let config: IConfig = { ...DEFAULT_CONFIG };

export async function loadConfig(): Promise<IConfig> {
  try {
    const file = Bun.file(configPath);
    if (!(await file.exists())) {
      generateLog(
        { type: "warn", system: "Config" },
        "config.json not found, creating a new one with default values.",
      );
      await saveConfig();
      return config;
    }

    const parsed = (await file.json()) as Partial<IConfig>;
    config = {
      ...DEFAULT_CONFIG,
      ...parsed,
      prefix:
        Array.isArray(parsed.prefix) && parsed.prefix.length > 0
          ? parsed.prefix
          : DEFAULT_CONFIG.prefix,
      admins: Array.isArray(parsed.admins) ? parsed.admins : [],
    };
    generateLog(
      { type: "info", system: "Config" },
      "Configuration loaded successfully.",
    );
    return config;
  } catch (error) {
    generateLog(
      { type: "error", system: "Config" },
      "Failed to load config.json:",
      error,
    );
    process.exit(1);
  }
}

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

export async function updateConfig(
  partial: Partial<IConfig>,
): Promise<IConfig> {
  if (partial.prefix && Array.isArray(partial.prefix)) {
    const cleaned = partial.prefix.map((p) => p.trim()).filter(Boolean);
    if (cleaned.length > 0) config.prefix = [...new Set(cleaned)];
  }
  if (partial.admins && Array.isArray(partial.admins)) {
    config.admins = [
      ...new Set(partial.admins.map((a) => a.trim()).filter(Boolean)),
    ];
  }
  if (
    typeof partial.port === "number" &&
    partial.port > 0 &&
    partial.port < 65536
  ) {
    config.port = partial.port;
  }
  if (typeof partial.stickerPack === "string" && partial.stickerPack.trim()) {
    config.stickerPack = partial.stickerPack.trim();
  }
  if (
    typeof partial.stickerAuthor === "string" &&
    partial.stickerAuthor.trim()
  ) {
    config.stickerAuthor = partial.stickerAuthor.trim();
  }
  await saveConfig();
  return config;
}

export { config };

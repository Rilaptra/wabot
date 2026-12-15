import os from "node:os";
import path from "node:path";
import type { MessageCommands } from "../../../../lib/types";
import { sock } from "../../../core/bot";
import { config } from "../../../core/config";
import { Server } from "../../../core/server";
import { getDbStats } from "../../../services/database";
import { ErzyshAuth } from "../../../services/erzysh-auth";
import { getMcpConfig } from "../../../services/mcp-client";
import { Messages } from "../../../services/message-store";

let cachedVersion: string | null = null;

async function getPackageVersion(): Promise<string> {
  if (cachedVersion) return cachedVersion;
  try {
    const pkg = (await Bun.file(
      path.join(process.cwd(), "package.json"),
    ).json()) as { version?: string };
    cachedVersion = pkg.version || "2.x";
  } catch {
    cachedVersion = "2.x";
  }
  return cachedVersion;
}

function formatUptime(ms: number): string {
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return [d > 0 ? `${d}d` : "", h > 0 ? `${h}h` : "", `${m}m`, `${sec}s`]
    .filter(Boolean)
    .join(" ");
}

export default {
  name: "info",
  description:
    "Menampilkan informasi lengkap tentang Wabot (versi, host, runtime, fitur aktif, dan status akun Erzysh kamu).",
  aliases: ["botinfo", "about", "wabot"],
  category: ["chat", "group"],
  usage: "info",
  async execute(message, _args, chat) {
    const p = config.prefix[0] || ".";
    const [version, session] = await Promise.all([
      getPackageVersion(),
      ErzyshAuth.getSessionForMessage(message),
    ]);

    const mem = process.memoryUsage();
    const rssMb = (mem.rss / 1024 / 1024).toFixed(1);
    const db = getDbStats();
    const dbMb = (db.sizeBytes / 1024 / 1024).toFixed(2);
    const uptime = formatUptime(Date.now() - Server.startedAt);
    const mcp = getMcpConfig();
    const aiReady = Boolean(
      process.env.GEMINI_API_KEY?.trim() ||
      process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim(),
    );

    const uniqueCmds = new Set<string>();
    for (const cmd of sock.commands.values()) uniqueCmds.add(cmd.name);

    const accountStatus = session
      ? `✅ \`${session.username}\` (${session.isAdmin ? "👑 Admin" : "User"})`
      : `🔒 Belum login (\`${p}login\` di DM)`;

    const lines = [
      `╭─「 *🤖 Wabot v${version} — Erzy.sh* 」`,
      `├ Host: \`${os.hostname()}\` (${os.platform()} ${os.arch()})`,
      `├ Runtime: \`Bun v${Bun.version}\` • Uptime: \`${uptime}\``,
      `├ Memori: \`${rssMb} MB\` RSS • SQLite: \`${dbMb} MB\``,
      `├ Prefix: \`${config.prefix.join(" ")}\` • Total Command: \`${uniqueCmds.size}\``,
      `├ Integrasi: MCP ${mcp.configured ? "✅" : "❌"} • AI ${aiReady ? "✅" : "❌"}`,
      `├ Akun Kamu: ${accountStatus}`,
      `╰───「 \`${p}help\` • \`${p}profile\` • \`${p}ping\` 」`,
    ];

    await Messages.send(chat.id, { text: lines.join("\n") }, true, {
      quoted: message,
    });
  },
} as MessageCommands;

import type { MessageCommands } from "../../../../lib/types";
import { Server } from "../../../core/server";
import { getDbStats } from "../../../services/database";
import { Messages } from "../../../services/message-store";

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
  name: "ping",
  aliases: ["p", "status", "stats"],
  description:
    "Mengecek latensi, uptime, penggunaan RAM, dan status SQLite bot.",
  category: ["chat", "group"],
  usage: "ping",
  async execute(_message, _args, chat) {
    const startTime = Date.now();
    const msg = await Messages.send(chat.id, { text: "Pinging..." });
    const responseTime = Date.now() - startTime;

    const mem = process.memoryUsage();
    const rssMb = (mem.rss / 1024 / 1024).toFixed(1);
    const db = getDbStats();
    const dbKb = (db.sizeBytes / 1024).toFixed(1);
    const uptime = formatUptime(Date.now() - Server.startedAt);

    const text = [
      `⚡ *Pong!* \`${responseTime}ms\``,
      `├ Runtime: \`Bun v${Bun.version}\``,
      `├ Uptime: \`${uptime}\``,
      `├ RAM RSS: \`${rssMb} MB\``,
      `├ SQLite: \`${dbKb} KB\` (${db.authKeys} keys, ${db.messages} msgs)`,
      `└ Commands Run: \`${db.totalCommandsRun}\``,
    ].join("\n");

    await Messages.send(chat.id, {
      text,
      edit: msg?.key!,
    });
  },
} as MessageCommands;

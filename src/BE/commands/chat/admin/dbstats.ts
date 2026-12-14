import type { MessageCommands } from "../../../../lib/types";
import { getCommandStats, getDbStats } from "../../../services/database";
import { Messages } from "../../../services/message-store";

export default {
  name: "dbstats",
  description:
    "Menampilkan statistik database SQLite (auth keys, pesan, top command).",
  aliases: ["db", "sqlite"],
  isAdminCommand: true,
  category: ["chat", "group"],
  usage: "dbstats",
  async execute(_message, _args, chat) {
    const db = getDbStats();
    const top = getCommandStats().slice(0, 5);
    const topLines =
      top.length > 0
        ? top
            .map((t, i) => `  ${i + 1}. \`${t.command}\` — ${t.count}x`)
            .join("\n")
        : "  _Belum ada data._";

    await Messages.send(chat.id, {
      text: [
        "🗄️ *SQLite Database Stats*",
        `├ File: \`${db.path}\``,
        `├ Size: \`${(db.sizeBytes / 1024).toFixed(1)} KB\``,
        `├ Auth Keys: \`${db.authKeys}\``,
        `├ Messages Stored: \`${db.messages}\``,
        `├ Total Commands Run: \`${db.totalCommandsRun}\``,
        `└ Top Commands:\n${topLines}`,
      ].join("\n"),
    });
  },
} as MessageCommands;

import type { MessageCommands } from "../../../../lib/types";
import { sock } from "../../../core/bot";
import { config } from "../../../core/config";
import { Messages } from "../../../services/message-store";

export default {
  name: "help",
  description: "Menampilkan daftar command atau info detail dari sebuah command.",
  aliases: ["menu", "h"],
  category: ["chat", "group"],
  usage: "help [command_name]",

  async execute(_message, args, chat) {
    const p = config.prefix[0] || ".";
    const commands = sock.commands;

    if (args.length === 0) {
      const mediaNames = new Set(["sticker", "toimg", "tovid", "steal", "toaudio", "mix", "qr"]);
      const groups: Record<string, string[]> = {
        "🎨 Media & Stiker": [],
        "🧰 Utilitas & Grup": [],
        "🔑 Admin Only": [],
      };

      const seen = new Set<string>();
      for (const cmd of commands.values()) {
        if (seen.has(cmd.name)) continue;
        seen.add(cmd.name);

        if (cmd.isAdminCommand) {
          groups["🔑 Admin Only"].push(cmd.name);
        } else if (mediaNames.has(cmd.name)) {
          groups["🎨 Media & Stiker"].push(cmd.name);
        } else {
          groups["🧰 Utilitas & Grup"].push(cmd.name);
        }
      }

      let helpText = `*🤖 Wabot v2 — Bun v${Bun.version}*\n\n`;
      for (const [label, list] of Object.entries(groups)) {
        if (list.length === 0) continue;
        list.sort();
        helpText += `┌─「 *${label}* 」\n`;
        helpText += `│ \`${list.map((c) => `${p}${c}`).join("`  `")}\`\n`;
        helpText += `└─\n\n`;
      }

      helpText += `_Ketik \`${p}help <nama_command>\` untuk melihat detail & cara pakai._`;
      await Messages.send(chat.id, { text: helpText });
      return;
    }

    const commandName = args[0].toLowerCase();
    const command = commands.get(commandName);

    if (!command) {
      await Messages.send(chat.id, {
        text: `> _*Command tidak ditemukan:* \`${commandName}\`_`,
      });
      return;
    }

    let detailText = `╭─「 *Detail Command* 」\n`;
    detailText += `├ 🏷️ *Nama:* \`${command.name}\`\n`;
    detailText += `├ 📝 *Deskripsi:* ${command.description}\n`;

    if (command.aliases?.length) {
      detailText += `├ 🔄 *Alias:* \`${command.aliases.join(", ")}\`\n`;
    }
    if (command.usage) {
      detailText += `├ 💡 *Pakai:* \`${p}${command.usage}\`\n`;
    }
    if (command.category?.length) {
      detailText += `├ 📁 *Area:* \`${command.category.join(", ")}\`\n`;
    }
    if (command.isAdminCommand) {
      detailText += `├ 🔑 *Admin Only:* \`Ya\`\n`;
    }
    detailText += `╰───「 *Erzy.sh Wabot v2* 」`;

    await Messages.send(chat.id, { text: detailText });
  },
} as MessageCommands;

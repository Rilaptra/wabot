import { MessageCommands } from "../../../lib/interfaces";
import { sock } from "../../../lib/socket";
import { getConfig } from "../../../lib/config";
import { Messages } from "../../../lib/message-store";

export default {
  name: "help",
  description:
    "Menampilkan daftar command atau info detail dari sebuah command.",
  aliases: ["menu", "h"],
  category: ["chat", "group"],
  usage: "help <command_name>",

  async execute(message, args, chat) {
    const { prefix } = getConfig();
    const commands = sock.commands;
    const sisaUptime = (
      (new Date(2025, 5, 19).getTime() - Date.now()) /
      (1000 * 60 * 60 * 24)
    ).toFixed(0);

    if (args.length === 0) {
      // Menampilkan daftar semua command dengan desain yang rapi
      let helpText = `*🤖 Bot Command List 🤖*\n\n`;
      const categories: { [key: string]: string[] } = {
        "All User": [],
        "Admin Only": [],
      };

      const addedCommands = new Set();

      commands.forEach((cmd) => {
        if (addedCommands.has(cmd.name)) return; // Hindari duplikat dari alias

        const key = cmd.isAdminCommand ? "Admin Only" : "All User";
        categories[key].push(cmd.name);
        addedCommands.add(cmd.name);
      });

      for (const category in categories) {
        if (categories[category].length > 0) {
          helpText += `┌─「 *${category}* 」\n`;
          helpText += `│- \`${categories[category].join("` `")}\`\n`;
          helpText += `└─\n\n`;
        }
      }

      helpText += `_Ketik ${prefix[0]}help <command_name> untuk melihat detail._`;

      await Messages.send(chat.id, { text: helpText });
    } else {
      // Menampilkan detail command dengan desain baru yang lebih menarik
      const commandName = args[0].toLowerCase();
      const command =
        commands.get(commandName) ||
        Array.from(commands.values()).find((cmd) =>
          cmd.aliases?.includes(commandName)
        );

      if (!command) {
        return Messages.send(chat.id, {
          text: `> _*Command tidak ditemukan: ${commandName}*_`,
        });
      }

      let detailText = `╭─「 *Detail Command* 」\n`;
      detailText += `│\n`;
      detailText += `├ 🏷️ *Nama:*\n`;
      detailText += `│ \`${command.name}\`\n`;
      detailText += `├ 📝 *Deskripsi:*\n`;
      detailText += `│ \`${command.description}\`\n`;

      if (command.aliases && command.aliases.length > 0) {
        detailText += `├ 🔄 *Alias:*\n`;
        detailText += `│ \`${command.aliases.join(", ")}\`\n`;
      }
      if (command.usage) {
        detailText += `├ 💡 *Penggunaan:*\n`;
        detailText += `│ \`${prefix[0]}${command.usage}\`\n`;
      }
      if (command.category && command.category.length > 0) {
        detailText += `├ 📁 *Kategori:*\n`;
        detailText += `│ \`${command.category.join(", ")}\`\n`;
      }
      if (command.isAdminCommand) {
        detailText += `├ 🔑 *Admin Command:*\n`;
        detailText += `│ \`${command.isAdminCommand ? "Ya" : "Tidak"}\`\n`;
      }

      detailText += `│\n`;
      detailText += `╰───「 *Erzy.sh Bot (${sisaUptime} hari)* 」`;

      await Messages.send(chat.id, { text: detailText });
    }
  },
} as MessageCommands;

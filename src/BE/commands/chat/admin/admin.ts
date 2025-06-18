import { config } from "../../../core/config.js";
import { MessageCommands } from "../../../../lib/types";
import { Messages } from "../../../services/message-store.js";

export default {
  name: "admin",
  aliases: [
    "add",
    "addbot",
    "perms",
    "setperms",
    "permission",
    "setpermission",
  ],
  description: "Adds a user to the bot admin list.",
  isAdminCommand: true,
  category: ["chat", "group"],
  usage: "admin <...user_number>",
  execute: async (message, args, chat) => {
    if (args.length === 0) {
      await Messages.send(chat.id, { text: "Please provide a user number." });
      return;
    }

    for (const user of args) {
      if (!/^628[0-9]{7,11}/gm.test(user)) {
        await Messages.send(chat.id, {
          text: "User number must start with 628, number only and must be 10-13 digits, ex: 6281234567890",
        });
        return;
      }
    }

    config.admins.push(...args);

    await Messages.send(chat.id, { text: "Admin list updated." });
  },
} as MessageCommands;

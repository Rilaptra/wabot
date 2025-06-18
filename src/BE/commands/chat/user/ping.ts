import { delay } from "@whiskeysockets/baileys";
import { MessageCommands } from "../../../../lib/types";
import { Messages } from "../../../services/message-store.js";

export default {
  name: "ping",
  aliases: ["p"],
  description: "Mengecek kecepatan respon bot.",
  usage: "ping",
  async execute(message, args, chat, messages) {
    // Menghitung waktu respon
    const startTime = Date.now();
    const msg = await Messages.send(chat.id, { text: "loading.." });
    const endTime = Date.now();
    const responseTime = endTime - startTime;
    await delay(1000);

    await Messages.send(chat.id, {
      text: `pong! \`${responseTime}ms\``,
      edit: msg?.key!,
    });
  },
} as MessageCommands;

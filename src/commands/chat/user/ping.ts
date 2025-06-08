import { delay } from "@whiskeysockets/baileys";
import { MessageCommands } from "../../../lib/interfaces";
import { Messages } from "../../../lib/message-store";

export default {
  name: "ping",
  aliases: ["p"],
  description: "Mengecek kecepatan respon bot.",
  usage: "ping",
  async execute(message, args, chat, messages) {
    // Menghitung waktu respon
    const startTime = Date.now();
    const msg = await Messages.send(chat.id, { text: "> _loading.._" });
    const endTime = Date.now();
    const responseTime = endTime - startTime;
    await delay(1000);
    // Mengirim pesan dengan waktu respon
    await Messages.send(chat.id, {
      text: `> _pong! \`${responseTime}ms\`_`,
      edit: msg?.key!,
    });
  },
} as MessageCommands;

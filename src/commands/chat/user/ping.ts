import { delay, getChatId } from "@whiskeysockets/baileys";
import { MessageCommands } from "../../../lib/interfaces";
import { sock } from "../../../lib/socket";

export default {
  name: "ping",
  aliases: ["p"],
  description: "Mengecek kecepatan respon bot.",
  usage: "ping",
  async execute(message, args, chat, messages) {
    // Menghitung waktu respon
    const startTime = Date.now();
    const msg = await sock.sendMessage(chat.id, { text: "> _loading.._" });
    const endTime = Date.now();
    const responseTime = (endTime - startTime) / 1000;
    await delay(1000);
    // Mengirim pesan dengan waktu respon
    await sock.sendMessage(chat.id, {
      text: `> _pong! (${responseTime}s)_`,
      edit: msg?.key!,
    });
  },
} as MessageCommands;

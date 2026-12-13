import type { MessageCommands } from "../../../../lib/types";
import { Messages } from "../../../services/message-store";

export default {
  name: "ping",
  aliases: ["p"],
  description: "Mengecek kecepatan respon bot.",
  usage: "ping",
  async execute(_message, _args, chat) {
    const startTime = Date.now();
    const msg = await Messages.send(chat.id, { text: "loading.." });
    const responseTime = Date.now() - startTime;
    await Bun.sleep(1000);

    await Messages.send(chat.id, {
      text: `pong! \`${responseTime}ms\``,
      edit: msg?.key!,
    });
  },
} as MessageCommands;

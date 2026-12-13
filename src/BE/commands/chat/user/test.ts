import { sock } from "../../../core/bot";
import { Messages } from "../../../services/message-store";
import type { MessageCommands } from "../../../../lib/types";

export default {
  name: "test",
  description: "Test command.",
  usage: "test",
  async execute(_message, _args, chat) {
    await Messages.send(chat.id, { text: "test" });
    await Bun.sleep(1000);
    await sock.presenceSubscribe(chat.id);
  },
} as MessageCommands;

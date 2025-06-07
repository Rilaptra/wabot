import { MessageCommands } from "../../../lib/interfaces";
import { Messages } from "../../../lib/message-store";
import { sock } from "../../../lib/socket";
import { getQuotedMessage } from "../../../lib/utils";

export default {
  name: "test",
  description: "Test command.",
  usage: "test",
  async execute(message, args, chat) {
    const quotedMessage = await getQuotedMessage(message);
    if (!quotedMessage?.key.id)
      return await sock.sendMessage(chat.id, { text: "No message found." });

    const fetchedMessage = (await Messages.get(quotedMessage.key.id))?.message;
    if (!fetchedMessage)
      return await sock.sendMessage(chat.id, { text: "Message not found." });

    await sock.sendMessage(chat.id, {
      text:
        fetchedMessage.conversation ||
        fetchedMessage.extendedTextMessage?.text ||
        fetchedMessage.imageMessage?.caption ||
        fetchedMessage.videoMessage?.caption ||
        "No text found.",
    });
    console.log(fetchedMessage);
  },
} as MessageCommands;

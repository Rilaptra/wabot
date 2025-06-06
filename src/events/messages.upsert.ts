import {
  BaileysEventMap,
  extractMessageContent,
  getChatId,
  isJidBroadcast,
  isJidGroup,
  isJidStatusBroadcast,
  isJidUser,
} from "@whiskeysockets/baileys";
import { sock } from "../lib/socket";
import { generateLog } from "../lib/utils";
import { BOT_CONFIG } from "../lib/constants";

export default async function messageUpsert({
  messages,
  type,
  requestId,
}: BaileysEventMap["messages.upsert"]) {
  const [mainMessage, ...other] = messages;
  if (!mainMessage || !mainMessage.message) return;

  if (mainMessage.key.fromMe) {
    return;
  }

  const chatId = getChatId(mainMessage.key);
  const chat = {
    id: chatId,
    from: mainMessage.key.participant || chatId,
    isGroup: isJidGroup(chatId),
    isUser: isJidUser(chatId),
    isBroadcast: isJidBroadcast(chatId),
    isStatus: isJidStatusBroadcast(chatId),
  };
  const content = extractMessageContent(mainMessage.message);
  if (!content) {
    return;
  }

  const args = (
    content.conversation ||
    content.videoMessage?.caption ||
    content.imageMessage?.caption
  )?.split(" ");

  if (!args) return;

  const command = args.shift()!;
  if (!BOT_CONFIG.prefix.every((p) => command.startsWith(p))) return;

  const validCommand = sock.commands.get(
    command.slice(BOT_CONFIG.prefix.length)
  );
  if (!validCommand)
    return sock.sendMessage(chatId, { text: "> _*Command not found!*_" });
  if (validCommand.category) {
    if (validCommand.category.length === 1) {
      if (validCommand.category[0] === "group" && !chat.isGroup) {
        return sock.sendMessage(chatId, {
          text: `> _*Please use this command in group*_`,
        });
      } else if (validCommand.category[0] === "chat" && !chat.isUser) {
        return sock.sendMessage(chatId, {
          text: `> _*Please use this command in chat*_`,
        });
      }
    }
  }

  if (validCommand.role) {
    if (validCommand.role.length === 1) {
      if (
        validCommand.role[0] === "admin" &&
        !BOT_CONFIG.admins.includes(chat.from.split("@")[0])
      ) {
        return sock.sendMessage(chatId, {
          text: `> _*You don't have permission to use this command*_`,
        });
      }
    }
  }

  validCommand.execute(mainMessage, args, chat, messages);

  generateLog(
    { type: "info", eventName: "messages.upsert" },
    "Command executed:",
    validCommand.name
  );
}

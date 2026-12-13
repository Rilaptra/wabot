import {
  type BaileysEventMap,
  extractMessageContent,
  isJidBroadcast,
  isJidGroup,
  isJidStatusBroadcast,
  isLidUser,
  isPnUser,
} from "@whiskeysockets/baileys";
import { generateLog } from "../utils/logger";
import { config } from "../core/config";
import type { Chat } from "../../lib/types";
import { sock } from "../core/bot";
import { recordCommandUsage } from "../services/database";

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export default async function messageUpsert({
  messages,
}: BaileysEventMap["messages.upsert"]) {
  const m = messages[0];
  if (!m || !m.message || !m.key.remoteJid) return;

  const chat: Chat = {
    id: m.key.remoteJid,
    isGroup: isJidGroup(m.key.remoteJid),
    isUser: Boolean(isPnUser(m.key.remoteJid) || isLidUser(m.key.remoteJid)),
    isBroadcast: isJidBroadcast(m.key.remoteJid),
    isStatus: isJidStatusBroadcast(m.key.remoteJid),
  };

  if (chat.isStatus) return;

  const sender = m.key.fromMe
    ? process.env.PHONE_NUMBER ?? sock.user?.id ?? ""
    : m.key.participant || m.key.remoteJid;

  const content = extractMessageContent(m.message);
  if (!content) return;

  const body =
    content.conversation ||
    content.extendedTextMessage?.text ||
    content.imageMessage?.caption ||
    content.videoMessage?.caption ||
    "";
  if (!body) return;

  const { prefix, admins } = config;
  const usedPrefix = prefix.find((p) =>
    new RegExp(`^${escapeRegex(p)}\\s?\\w+`).test(body)
  );

  if (!usedPrefix) return;

  const args = body.slice(usedPrefix.length).trim().split(/ +/);
  const commandName = args.shift()?.toLowerCase();
  if (!commandName) return;

  const command = sock.commands.get(commandName);
  if (!command) return;

  await sock.presenceSubscribe(chat.id).catch(() => {});
  await sock.sendPresenceUpdate("composing", chat.id).catch(() => {});

  // 1. Validasi Kategori (Group/Chat)
  if (
    command.category?.length === 1 &&
    command.category?.[0] === "group" &&
    !chat.isGroup
  ) {
    await sock.sendMessage(chat.id, {
      text: "> _*Command ini hanya bisa digunakan di dalam grup.*_",
    });
    return;
  }
  if (
    command.category?.length === 1 &&
    command.category?.[0] === "chat" &&
    !chat.isUser
  ) {
    await sock.sendMessage(chat.id, {
      text: "> _*Command ini hanya bisa digunakan di personal chat.*_",
    });
    return;
  }

  // 2. Validasi Role (Admin/User)
  const senderId = sender.split("@")[0].split(":")[0];
  if (command.isAdminCommand && !m.key.fromMe && !admins.includes(senderId)) {
    await sock.sendMessage(chat.id, {
      text: "> _*Hanya admin bot yang bisa menggunakan command ini.*_",
    });
    return;
  }

  // 3. Eksekusi Command
  try {
    await command.execute(m, args, chat, messages);
    recordCommandUsage(command.name);
    generateLog(
      {
        type: "info",
        eventName: "messages.upsert",
        system: "CommandExecution",
      },
      `[${command.name}] executed by ${senderId} in ${chat.id}`
    );
    await sock.sendPresenceUpdate("paused", chat.id).catch(() => {});
  } catch (error) {
    generateLog(
      {
        type: "error",
        eventName: "messages.upsert",
        system: "CommandExecution",
      },
      `Error executing command [${command.name}]:`,
      error
    );
    await sock.sendMessage(chat.id, {
      text: "> _*Oops, terjadi error saat menjalankan command...*_",
    });
  }
}

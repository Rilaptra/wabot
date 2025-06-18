import {
  BaileysEventMap,
  extractMessageContent,
  isJidBroadcast,
  isJidGroup,
  isJidStatusBroadcast,
  isJidUser,
} from "@whiskeysockets/baileys";
import { generateLog } from "../utils/logger.js";
import { config } from "../core/config.js";
import { Chat } from "../../lib/types";
import { sock } from "../core/bot.js";
import * as dotenv from "dotenv";
dotenv.config();

export default async function messageUpsert({
  messages,
}: BaileysEventMap["messages.upsert"]) {
  const m = messages[0];
  // if (!m || !m.message || m.key.fromMe) return;

  // Ekstrak info penting dari pesan
  const chat: Chat = {
    id: m.key.remoteJid!,
    isGroup: isJidGroup(m.key.remoteJid!),
    isUser: isJidUser(m.key.remoteJid!),
    isBroadcast: isJidBroadcast(m.key.remoteJid!),
    isStatus: isJidStatusBroadcast(m.key.remoteJid!),
  };

  if (chat.isStatus) return;

  const sender = m.key.fromMe ? process.env.PHONE_NUMBER! : m.key.remoteJid!;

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
    new RegExp(`^\\${p}\\s?\\w+`).test(body)
  );

  // Jika pesan tidak diawali dengan prefix, abaikan
  if (!usedPrefix) return;

  // Parsing command dan argumen
  await sock.presenceSubscribe(chat.id);
  await sock.sendPresenceUpdate("composing", chat.id);
  const args = body.slice(usedPrefix.length).trim().split(/ +/);
  const commandName = args.shift()?.toLowerCase();
  if (!commandName) return;

  const command = sock.commands.get(commandName);

  // Handler jika command tidak ditemukan
  if (!command) {
    // Bisa ditambahkan feedback "Command not found" jika diinginkan
    await sock.sendMessage(chat.id, { text: `> _*Command not found!*_` });
    return;
  }

  // --- VALIDASI ---
  // 1. Validasi Kategori (Group/Chat)
  if (
    command.category?.length === 1 &&
    command.category?.[0] === "group" &&
    !chat.isGroup
  ) {
    return sock.sendMessage(chat.id, {
      text: `> _*Command ini hanya bisa digunakan di dalam grup.*_`,
    });
  }
  if (
    command.category?.length === 1 &&
    command.category?.[0] === "chat" &&
    !chat.isUser
  ) {
    return sock.sendMessage(chat.id, {
      text: `> _*Command ini hanya bisa digunakan di personal chat.*_`,
    });
  }

  // 2. Validasi Role (Admin/User)
  const senderId = sender.split("@")[0];
  if (command.isAdminCommand && !admins.includes(senderId)) {
    return sock.sendMessage(chat.id, {
      text: `> _*Hanya admin bot yang bisa menggunakan command ini.*_`,
    });
  }

  // --- EKSEKUSI COMMAND ---
  try {
    await command.execute(m, args, chat, messages);
    generateLog(
      {
        type: "info",
        eventName: "messages.upsert",
        system: "CommandExecution",
      },
      `[${command.name}] executed by ${senderId} in ${chat.id}`
    );
    await sock.sendPresenceUpdate("paused", chat.id);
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
      text: `> _*Oops, terjadi error saat menjalankan command...*_`,
    });
  }
}

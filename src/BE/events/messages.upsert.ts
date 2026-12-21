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
import { runDecision } from "../services/gemini-router";
import { ErzyshAuth } from "../services/erzysh-auth";
import { Messages } from "../services/message-store";

const MAX_MESSAGE_AGE_SEC = 120;
const USER_COOLDOWN_MS = 3_000;
const userCooldowns = new Map<string, number>();

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function normalizeId(jidOrNumber?: string | null): string | null {
  if (!jidOrNumber) return null;
  const digits = jidOrNumber.split("@")[0].split(":")[0].replace(/\D/g, "");
  return digits || null;
}

async function resolveSenderIds(
  m: NonNullable<BaileysEventMap["messages.upsert"]["messages"][number]>,
): Promise<{ displayId: string; candidates: Set<string>; rawPrimary: string }> {
  const candidates = new Set<string>();

  if (m.key.fromMe) {
    for (const id of [
      process.env.PHONE_NUMBER,
      sock.user?.id,
      sock.user?.lid,
    ]) {
      const norm = normalizeId(id);
      if (norm) candidates.add(norm);
    }
    const displayId =
      normalizeId(process.env.PHONE_NUMBER ?? sock.user?.id) || "me";
    return { displayId, candidates, rawPrimary: sock.user?.id ?? "" };
  }

  const rawPrimary = m.key.participant || m.key.remoteJid || "";
  const rawAlt = m.key.participantAlt || m.key.remoteJidAlt || "";

  let resolvedPn: string | null = null;
  if (rawAlt && isPnUser(rawAlt)) {
    resolvedPn = rawAlt;
  } else if (rawPrimary && isPnUser(rawPrimary)) {
    resolvedPn = rawPrimary;
  } else if (rawPrimary && isLidUser(rawPrimary)) {
    try {
      const pn =
        await sock.signalRepository?.lidMapping?.getPNForLID(rawPrimary);
      if (pn) resolvedPn = pn;
    } catch {
      // Fall back to raw LID if mapping is not yet cached
    }
  }

  for (const jid of [resolvedPn, rawAlt, rawPrimary]) {
    const norm = normalizeId(jid);
    if (norm) candidates.add(norm);
  }

  const displayId =
    normalizeId(resolvedPn) ||
    normalizeId(rawAlt) ||
    normalizeId(rawPrimary) ||
    "unknown";

  return { displayId, candidates, rawPrimary };
}

async function checkIsAdmin(
  m: NonNullable<BaileysEventMap["messages.upsert"]["messages"][number]>,
  senderCandidates: Set<string>,
  rawPrimary: string,
  admins: string[],
): Promise<boolean> {
  if (m.key.fromMe) return true;

  const normalizedAdmins = admins
    .map((a) => normalizeId(a))
    .filter((a): a is string => Boolean(a));

  if (normalizedAdmins.some((adminId) => senderCandidates.has(adminId))) {
    return true;
  }

  // Deteksi admin lewat akun Erzysh yang sedang login (berlaku meski nomor WA berbeda)
  const erzyshSession = ErzyshAuth.getSession(senderCandidates);
  if (erzyshSession?.isAdmin) {
    return true;
  }

  if (
    rawPrimary &&
    isLidUser(rawPrimary) &&
    sock.signalRepository?.lidMapping
  ) {
    for (const adminId of normalizedAdmins) {
      try {
        const lid = await sock.signalRepository.lidMapping.getLIDForPN(
          `${adminId}@s.whatsapp.net`,
        );
        const normLid = normalizeId(lid);
        if (normLid && senderCandidates.has(normLid)) {
          return true;
        }
      } catch {
        // Ignore lookup error
      }
    }
  }

  return false;
}

async function handleSingleMessage(
  m: NonNullable<BaileysEventMap["messages.upsert"]["messages"][number]>,
  messages: BaileysEventMap["messages.upsert"]["messages"],
) {
  if (!m || !m.message || !m.key.remoteJid) return;

  const chat: Chat = {
    id: m.key.remoteJid,
    isGroup: isJidGroup(m.key.remoteJid),
    isUser: Boolean(isPnUser(m.key.remoteJid) || isLidUser(m.key.remoteJid)),
    isBroadcast: isJidBroadcast(m.key.remoteJid),
    isStatus: isJidStatusBroadcast(m.key.remoteJid),
  };

  if (chat.isStatus) return;

  const rawTs =
    typeof m.messageTimestamp === "number"
      ? m.messageTimestamp
      : Number(m.messageTimestamp ?? 0);
  if (rawTs > 0) {
    const tsSec = rawTs > 1e12 ? Math.floor(rawTs / 1000) : rawTs;
    if (Math.floor(Date.now() / 1000) - tsSec > MAX_MESSAGE_AGE_SEC) {
      return;
    }
  }

  const content = extractMessageContent(m.message);
  if (!content) return;

  const body =
    content.conversation ||
    content.extendedTextMessage?.text ||
    content.imageMessage?.caption ||
    content.videoMessage?.caption ||
    content.documentMessage?.caption ||
    "";
  if (!body) return;

  // Opt-in Decision 2 group spam/scam guard
  if (
    chat.isGroup &&
    !m.key.fromMe &&
    Array.isArray(config.aiModerationGroups) &&
    config.aiModerationGroups.includes(chat.id)
  ) {
    runDecision({
      context: body,
      questions: [
        {
          id: "is_spam_or_scam",
          type: "noul",
          prompt:
            "Is this WhatsApp group message spam, phishing, crypto/investment scam, or malicious link?",
        },
      ],
    })
      .then(async (res) => {
        if (String(res.answers.is_spam_or_scam).toLowerCase() === "yes") {
          await sock.sendMessage(chat.id, { delete: m.key }).catch(() => {});
        }
      })
      .catch(() => {});
  }

  const { prefix, admins } = config;
  const usedPrefix = prefix.find((p) =>
    new RegExp(`^${escapeRegex(p)}\\s?\\w+`).test(body),
  );

  if (!usedPrefix) return;

  const args = body.slice(usedPrefix.length).trim().split(/ +/);
  const commandName = args.shift()?.toLowerCase();
  if (!commandName) return;

  const command = sock.commands.get(commandName);
  if (!command) return;

  // 1. Validasi Kategori (Group/Chat)
  if (
    command.category?.length === 1 &&
    command.category?.[0] === "group" &&
    !chat.isGroup
  ) {
    await Messages.send(chat.id, {
      text: "> _*Command ini hanya bisa digunakan di dalam grup.*_",
    });
    return;
  }
  if (
    command.category?.length === 1 &&
    command.category?.[0] === "chat" &&
    !chat.isUser
  ) {
    await Messages.send(chat.id, {
      text: "> _*Command ini hanya bisa digunakan di personal chat.*_",
    });
    return;
  }

  // 2. Validasi Role (Admin/User) — mendukung PN & LID (Baileys v7)
  const {
    displayId: senderId,
    candidates: senderCandidates,
    rawPrimary,
  } = await resolveSenderIds(m);

  const isAdmin = await checkIsAdmin(m, senderCandidates, rawPrimary, admins);
  chat.isAdmin = isAdmin;

  if (command.isAdminCommand && !isAdmin) {
    await Messages.send(chat.id, {
      text: "> _*Hanya admin bot yang bisa menggunakan command ini.*_",
    });
    return;
  }

  // 3. Cooldown per-user/chat untuk non-admin
  if (!isAdmin) {
    const now = Date.now();
    const cooldownKey = `${chat.id}:${senderId}`;
    const lastUsedAt = userCooldowns.get(cooldownKey) ?? 0;
    if (now - lastUsedAt < USER_COOLDOWN_MS) {
      return;
    }
    if (userCooldowns.size > 500) {
      for (const [k, ts] of userCooldowns) {
        if (now - ts >= USER_COOLDOWN_MS) {
          userCooldowns.delete(k);
        }
      }
    }
    userCooldowns.set(cooldownKey, now);
  }

  // 4. Eksekusi Command
  await sock.sendPresenceUpdate("composing", chat.id).catch(() => {});
  try {
    await command.execute(m, args, chat, messages);
    recordCommandUsage(command.name);
    generateLog(
      {
        type: "info",
        eventName: "messages.upsert",
        system: "CommandExecution",
      },
      `[${command.name}] executed by ${senderId} in ${chat.id}`,
    );
  } catch (error) {
    generateLog(
      {
        type: "error",
        eventName: "messages.upsert",
        system: "CommandExecution",
      },
      `Error executing command [${command.name}]:`,
      error,
    );
    await Messages.send(chat.id, {
      text: "> _*Oops, terjadi error saat menjalankan command...*_",
    }).catch(() => {});
  } finally {
    await sock.sendPresenceUpdate("paused", chat.id).catch(() => {});
  }
}

export default async function messageUpsert({
  messages,
  type,
}: BaileysEventMap["messages.upsert"]) {
  if (type !== "notify") return;

  for (const m of messages) {
    if (!m) continue;
    await handleSingleMessage(m, messages);
  }
}

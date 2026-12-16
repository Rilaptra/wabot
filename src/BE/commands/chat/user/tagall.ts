import type { MessageCommands } from "../../../../lib/types";
import { sock } from "../../../core/bot";
import { config } from "../../../core/config";
import {
  ErzyshAuth,
  normalizeWaId,
  resolveMessageSenderIds,
} from "../../../services/erzysh-auth";
import { Messages } from "../../../services/message-store";

const TAGALL_COOLDOWN_MS = 60_000;
const lastTagAllByGroup = new Map<string, number>();

export default {
  name: "tagall",
  description:
    "Mention semua anggota grup sekaligus (pakai alias hidetag untuk mention tersembunyi).",
  aliases: ["hidetag", "everyone", "mentionall"],
  category: ["group"],
  usage: "tagall [pesan]",
  async execute(message, args, chat) {
    const rawText =
      message.message?.conversation ||
      message.message?.extendedTextMessage?.text ||
      "";
    const isHidden = /^\S*hidetag\b/i.test(rawText.slice(1).trim());
    const customMsg = args.join(" ").trim() || "Halo semuanya! 👋";

    const metadata = await sock.groupMetadata(chat.id);

    if (!message.key.fromMe) {
      const { candidates, rawPrimary } = await resolveMessageSenderIds(message);
      const isBotAdmin =
        config.admins.some((a) => {
          const norm = normalizeWaId(a);
          return Boolean(norm && candidates.has(norm));
        }) || Boolean(ErzyshAuth.getSession(candidates)?.isAdmin);

      const isGroupAdmin = metadata.participants.some((p) => {
        if (!p.admin) return false;
        const norm = normalizeWaId(p.id);
        return (
          (norm ? candidates.has(norm) : false) ||
          (rawPrimary ? p.id === rawPrimary : false)
        );
      });

      if (!isBotAdmin && !isGroupAdmin) {
        await Messages.send(
          chat.id,
          {
            text: "> _*Hanya admin grup atau admin bot yang bisa menggunakan command ini.*_",
          },
          true,
          { quoted: message },
        );
        return;
      }
    }

    const now = Date.now();
    const lastUsedAt = lastTagAllByGroup.get(chat.id) ?? 0;
    const remainingMs = TAGALL_COOLDOWN_MS - (now - lastUsedAt);
    if (remainingMs > 0) {
      const waitSec = Math.ceil(remainingMs / 1000);
      await Messages.send(
        chat.id,
        {
          text: `> _Cooldown \`.tagall\` aktif. Coba lagi dalam ${waitSec} detik._`,
        },
        true,
        { quoted: message },
      );
      return;
    }
    lastTagAllByGroup.set(chat.id, now);

    const participants = metadata.participants.map((p) => p.id);

    if (isHidden) {
      await Messages.send(chat.id, {
        text: customMsg,
        mentions: participants,
      });
      return;
    }

    const mentionsList = participants
      .map((id) => `@${id.split("@")[0]}`)
      .join(" ");

    await Messages.send(chat.id, {
      text: `📢 *${customMsg}*\n\n${mentionsList}`,
      mentions: participants,
    });
  },
} as MessageCommands;

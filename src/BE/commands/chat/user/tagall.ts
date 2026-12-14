import type { MessageCommands } from "../../../../lib/types";
import { sock } from "../../../core/bot";
import { Messages } from "../../../services/message-store";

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

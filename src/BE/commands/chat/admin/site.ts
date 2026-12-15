import type { MessageCommands } from "../../../../lib/types";
import { ErzyshAuth } from "../../../services/erzysh-auth";
import {
  callMcpTool,
  getMcpConfig,
  truncateForWhatsApp,
} from "../../../services/mcp-client";
import { Messages } from "../../../services/message-store";

function getInvokedWord(rawText: string): string {
  const cleaned = rawText.trim().replace(/^[^\w]+/, "");
  return (cleaned.split(/\s+/)[0] || "site").toLowerCase();
}

export default {
  name: "site",
  description:
    "Shortcut MCP Website Erzysh (Smart Notebook notes, cek kuota XL, status deployment Vercel, & server health).",
  aliases: ["note", "notes", "kuota", "deploy"],
  category: ["chat", "group"],
  isAdminCommand: true,
  usage:
    "site <health|deploy|kuota [nomor]|note [query]|note add <judul> | <isi>>",

  async execute(message, args, chat) {
    const cfg = getMcpConfig();
    if (!cfg.configured) {
      await Messages.send(
        chat.id,
        {
          text: "⚠️ *Erzysh MCP belum dikonfigurasi.* Set `ERZYSH_MCP_TOKEN` atau `WABOT_BRIDGE_SECRET` di `.env`.",
        },
        true,
        { quoted: message },
      );
      return;
    }

    const rawText =
      message.message?.conversation ||
      message.message?.extendedTextMessage?.text ||
      "";
    const invoked = getInvokedWord(rawText);

    let sub: string;
    let rest: string[];

    if (invoked === "note" || invoked === "notes") {
      sub = "note";
      rest = args;
    } else if (invoked === "kuota") {
      sub = "kuota";
      rest = args;
    } else if (invoked === "deploy") {
      sub = "deploy";
      rest = args;
    } else {
      sub = (args[0] || "health").toLowerCase();
      rest = args.slice(1);
    }

    if (sub === "health" || sub === "status") {
      const res = await callMcpTool(
        "erzysh_utilities",
        { action: "health" },
        "website",
      );
      await Messages.send(
        chat.id,
        {
          text: truncateForWhatsApp(
            res.ok
              ? `🩺 *Erzysh Site Health*\n\n${res.text}`
              : `❌ ${res.text}`,
          ),
        },
        true,
        { quoted: message },
      );
      return;
    }

    if (sub === "deploy") {
      const res = await callMcpTool(
        "erzysh_utilities",
        { action: "deployment_status" },
        "website",
      );
      await Messages.send(
        chat.id,
        {
          text: truncateForWhatsApp(
            res.ok
              ? `🚀 *Vercel Deployment Status*\n\n${res.text}`
              : `❌ ${res.text}`,
          ),
        },
        true,
        { quoted: message },
      );
      return;
    }

    if (sub === "kuota") {
      const phone = rest[0]?.trim();
      const res = await callMcpTool(
        "erzysh_utilities",
        {
          action: "check_kuota",
          ...(phone ? { msisdn: phone } : {}),
        },
        "website",
      );
      await Messages.send(
        chat.id,
        {
          text: truncateForWhatsApp(
            res.ok ? `📶 *Info Kuota XL*\n\n${res.text}` : `❌ ${res.text}`,
          ),
        },
        true,
        { quoted: message },
      );
      return;
    }

    if (sub === "note" || sub === "notes") {
      const session = await ErzyshAuth.requireSession(message, chat);
      if (!session) return;

      if (
        rest[0]?.toLowerCase() === "add" ||
        rest[0]?.toLowerCase() === "new"
      ) {
        const joined = rest.slice(1).join(" ").trim();
        const [title, ...bodyParts] = joined.split("|").map((s) => s.trim());
        const content = bodyParts.join(" | ").trim();

        if (!title || !content) {
          await Messages.send(chat.id, {
            text: "Gunakan: `.note add <judul> | <isi catatan>`",
          });
          return;
        }

        const res = await callMcpTool(
          "erzysh_create_note",
          { title, content, userId: session.userId },
          "website",
        );
        await Messages.send(
          chat.id,
          {
            text: truncateForWhatsApp(
              res.ok
                ? `📝 *Catatan tersimpan di Smart Notebook (${session.username})!*\n${res.text}`
                : `❌ ${res.text}`,
            ),
          },
          true,
          { quoted: message },
        );
        return;
      }

      const query = rest.join(" ").trim();
      const res = await callMcpTool(
        "erzysh_list_notes",
        {
          userId: session.userId,
          ...(query ? { search: query } : {}),
        },
        "website",
      );
      await Messages.send(
        chat.id,
        {
          text: truncateForWhatsApp(
            res.ok ? `📒 *Smart Notebook*\n\n${res.text}` : `❌ ${res.text}`,
          ),
        },
        true,
        { quoted: message },
      );
      return;
    }

    await Messages.send(chat.id, {
      text: "Subcommand tidak dikenali. Gunakan: `.site health`, `.deploy`, `.kuota [nomor]`, `.note [cari]`, atau `.note add <judul> | <isi>`.",
    });
  },
} as MessageCommands;

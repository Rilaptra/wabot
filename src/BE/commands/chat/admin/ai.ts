import type { MessageCommands } from "../../../../lib/types";
import { runAiMcpAgent } from "../../../services/ai-agent";
import {
  normalizeMcpProfile,
  truncateForWhatsApp,
  type McpProfile,
} from "../../../services/mcp-client";
import { Messages } from "../../../services/message-store";

export default {
  name: "ai",
  description:
    "Asisten AI (Gemini) dengan tool calling langsung ke MCP Website Erzysh & Ghost Agent.",
  aliases: ["ask", "agent", "gemini"],
  category: ["chat", "group"],
  isAdminCommand: true,
  usage:
    "ai [--profile=all|website|desktop|mobile|academic] [--allow-write] <perintah>",

  async execute(message, args, chat) {
    if (args.length === 0) {
      await Messages.send(
        chat.id,
        {
          text: [
            "🤖 *AI Agent + Erzysh MCP*",
            "Gunakan: `.ai <perintah bebas>`",
            "",
            "*Contoh:*",
            "• `.ai cek device apa saja yang online sekarang`",
            "• `.ai lihat tugas minggu ini lalu ringkas`",
            "• `.ai ambil screenshot laptop`",
            "• `.ai --allow-write buat catatan judul Belanja isi Susu & Kopi`",
          ].join("\n"),
        },
        true,
        { quoted: message },
      );
      return;
    }

    let profile: McpProfile = "all";
    let allowWrite = false;
    const promptParts: string[] = [];

    for (const arg of args) {
      if (arg === "--allow-write" || arg === "--write") {
        allowWrite = true;
      } else if (arg.startsWith("--profile=")) {
        profile = normalizeMcpProfile(arg.slice("--profile=".length));
      } else {
        promptParts.push(arg);
      }
    }

    const prompt = promptParts.join(" ").trim();
    if (!prompt) {
      await Messages.send(chat.id, {
        text: "Prompt tidak boleh kosong. Contoh: `.ai cek status device online`",
      });
      return;
    }

    try {
      const result = await runAiMcpAgent(prompt, { profile, allowWrite });
      const footer =
        result.toolsUsed.length > 0
          ? `\n\n_🔧 Tools: ${[...new Set(result.toolsUsed)].map((t) => `\`${t}\``).join(", ")} | ${result.model}_`
          : `\n\n_🤖 ${result.model}_`;

      await Messages.send(
        chat.id,
        { text: truncateForWhatsApp(`${result.text}${footer}`) },
        true,
        { quoted: message },
      );

      for (const imgUrl of result.imageUrls.slice(0, 2)) {
        try {
          const imgRes = await fetch(imgUrl, {
            signal: AbortSignal.timeout(15_000),
          });
          if (imgRes.ok) {
            const buf = Buffer.from(await imgRes.arrayBuffer());
            await Messages.send(
              chat.id,
              { image: buf, caption: "📸 Lampiran dari MCP" },
              true,
              { quoted: message },
            );
          }
        } catch {
          // Ignore individual image download errors
        }
      }
    } catch (err) {
      await Messages.send(
        chat.id,
        {
          text: `❌ *AI Agent Error:*\n${err instanceof Error ? err.message : String(err)}`,
        },
        true,
        { quoted: message },
      );
    }
  },
} as MessageCommands;

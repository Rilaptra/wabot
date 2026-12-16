import type { MessageCommands } from "../../../../lib/types";
import {
  callMcpTool,
  getMcpConfig,
  listMcpTools,
  normalizeMcpProfile,
  truncateForWhatsApp,
  VALID_MCP_PROFILES,
} from "../../../services/mcp-client";
import { Messages } from "../../../services/message-store";

export default {
  name: "mcp",
  description:
    "Akses langsung Erzysh Ghost Hub MCP (daftar tool website & Ghost Agent, inspeksi schema, atau eksekusi tool).",
  aliases: ["tools", "hub"],
  category: ["chat", "group"],
  isAdminCommand: true,
  usage: "mcp <status|list [profile]|info <tool>|call <tool> [json_args]>",

  async execute(message, args, chat) {
    const cfg = getMcpConfig();
    if (!cfg.configured) {
      await Messages.send(
        chat.id,
        {
          text: "⚠️ *MCP belum aktif.*\nSet `ERZYSH_MCP_TOKEN` atau `WABOT_BRIDGE_SECRET` di `.env` (atau jalankan lewat Ghost Agent).",
        },
        true,
        { quoted: message },
      );
      return;
    }

    const sub = (args[0] || "status").toLowerCase();

    if (sub === "status") {
      try {
        const tools = await listMcpTools("all", true);
        const siteCount = tools.filter((t) =>
          t.name.startsWith("erzysh_"),
        ).length;
        const ghostCount = tools.length - siteCount;
        await Messages.send(
          chat.id,
          {
            text: [
              "╭─「 *🔌 Erzysh MCP Hub Status* 」",
              `├ 🌐 *Endpoint:* ${cfg.hubUrl}/api/mcp`,
              `├ 🧰 *Total Tools:* ${tools.length} aktif`,
              `├ 📘 *Website Tools:* ${siteCount}`,
              `├ 🖥️ *Ghost Agent Tools:* ${ghostCount}`,
              `├ 🏷️ *Profiles:* \`${VALID_MCP_PROFILES.join("`, `")}\``,
              "╰───「 *Erzy.sh Ghost Hub* 」",
            ].join("\n"),
          },
          true,
          { quoted: message },
        );
      } catch (err) {
        await Messages.send(
          chat.id,
          {
            text: `❌ Gagal terhubung ke MCP Hub:\n${err instanceof Error ? err.message : String(err)}`,
          },
          true,
          { quoted: message },
        );
      }
      return;
    }

    if (sub === "list" || sub === "ls") {
      const profile = normalizeMcpProfile(args[1]);
      try {
        const tools = await listMcpTools(profile);
        const siteTools = tools.filter((t) => t.name.startsWith("erzysh_"));
        const ghostTools = tools.filter((t) => !t.name.startsWith("erzysh_"));

        const lines: string[] = [
          `*🔌 MCP Tools* _(profile: \`${profile}\` — ${tools.length} tool)_`,
          "",
        ];

        if (siteTools.length > 0) {
          lines.push(`*🌐 Website Erzysh (${siteTools.length}):*`);
          lines.push(siteTools.map((t) => `• \`${t.name}\``).join("\n"));
          lines.push("");
        }

        if (ghostTools.length > 0) {
          lines.push(`*🖥️ Ghost Agent (${ghostTools.length}):*`);
          lines.push(ghostTools.map((t) => `• \`${t.name}\``).join("\n"));
          lines.push("");
        }

        lines.push(
          '💡 Detail: `.mcp info <tool>` | Jalankan: `.mcp call <tool> {"key":"val"}`',
        );

        await Messages.send(
          chat.id,
          { text: truncateForWhatsApp(lines.join("\n")) },
          true,
          { quoted: message },
        );
      } catch (err) {
        await Messages.send(
          chat.id,
          {
            text: `❌ Gagal memuat daftar tool MCP:\n${err instanceof Error ? err.message : String(err)}`,
          },
          true,
          { quoted: message },
        );
      }
      return;
    }

    if (sub === "info") {
      const targetName = args[1]?.trim();
      if (!targetName) {
        await Messages.send(chat.id, {
          text: "Gunakan: `.mcp info <nama_tool>`",
        });
        return;
      }
      try {
        const tools = await listMcpTools("all");
        const found = tools.find(
          (t) => t.name.toLowerCase() === targetName.toLowerCase(),
        );
        if (!found) {
          await Messages.send(chat.id, {
            text: `❌ Tool \`${targetName}\` tidak ditemukan. Cek dengan \`.mcp list\`.`,
          });
          return;
        }
        const schemaStr = found.inputSchema
          ? JSON.stringify(found.inputSchema, null, 2)
          : "{}";
        await Messages.send(
          chat.id,
          {
            text: truncateForWhatsApp(
              [
                `╭─「 *🧩 ${found.name}* 」`,
                `├ 📝 ${found.description || "-"}`,
                "╰─ *Input Schema:*",
                `\`\`\`json\n${schemaStr}\n\`\`\``,
              ].join("\n"),
            ),
          },
          true,
          { quoted: message },
        );
      } catch (err) {
        await Messages.send(chat.id, {
          text: `❌ Error: ${err instanceof Error ? err.message : String(err)}`,
        });
      }
      return;
    }

    if (sub === "call" || sub === "exec") {
      const toolName = args[1]?.trim();
      if (!toolName) {
        await Messages.send(chat.id, {
          text: "Gunakan: `.mcp call <nama_tool> [json_args]`",
        });
        return;
      }

      const rawJson = args.slice(2).join(" ").trim();
      let parsedArgs: Record<string, unknown> = {};
      if (rawJson) {
        try {
          const parsed = JSON.parse(rawJson);
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            parsedArgs = parsed as Record<string, unknown>;
          } else {
            throw new Error("Argumen harus berupa JSON object `{...}`");
          }
        } catch (err) {
          await Messages.send(chat.id, {
            text: `❌ JSON argumen tidak valid: ${err instanceof Error ? err.message : String(err)}`,
          });
          return;
        }
      }

      const result = await callMcpTool(toolName, parsedArgs, "all");
      const header = result.ok
        ? `✅ *MCP \`${toolName}\`*`
        : `❌ *MCP \`${toolName}\` Error*`;

      if (result.ok && result.imageUrls.length > 0) {
        try {
          const imgRes = await fetch(result.imageUrls[0]!, {
            signal: AbortSignal.timeout(15_000),
          });
          if (imgRes.ok) {
            const buf = Buffer.from(await imgRes.arrayBuffer());
            if (buf.length > 0) {
              await Messages.send(
                chat.id,
                {
                  image: buf,
                  caption: truncateForWhatsApp(
                    `${header}\n\n${result.text}`,
                    900,
                  ),
                },
                true,
                { quoted: message },
              );
              return;
            }
          }
        } catch {
          // Fall back to text response if image download fails
        }
      }

      await Messages.send(
        chat.id,
        { text: truncateForWhatsApp(`${header}\n\n${result.text}`) },
        true,
        { quoted: message },
      );
      return;
    }

    await Messages.send(chat.id, {
      text: "Subcommand tidak dikenali. Gunakan: `.mcp status`, `.mcp list [profile]`, `.mcp info <tool>`, atau `.mcp call <tool> [json]`.",
    });
  },
} as MessageCommands;

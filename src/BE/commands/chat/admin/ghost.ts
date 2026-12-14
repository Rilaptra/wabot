import type { MessageCommands } from "../../../../lib/types";
import {
  callMcpTool,
  getMcpConfig,
  truncateForWhatsApp,
} from "../../../services/mcp-client";
import { Messages } from "../../../services/message-store";

interface DeviceItem {
  name?: string;
  device_id?: string;
  kind?: string;
  platform?: string;
  is_online?: boolean;
  ram_free_mb?: number;
  ram_total_mb?: number;
  battery_percent?: number;
}

function getInvokedWord(rawText: string): string {
  const cleaned = rawText.trim().replace(/^[^\w]+/, "");
  return (cleaned.split(/\s+/)[0] || "ghost").toLowerCase();
}

export default {
  name: "ghost",
  description:
    "Kontrol cepat perangkat Ghost Agent (daftar device online, screenshot layar, jalankan perintah shell, info hardware, notifikasi).",
  aliases: ["devices", "dev", "pc", "screen", "run", "notify"],
  category: ["chat", "group"],
  isAdminCommand: true,
  usage:
    "ghost [list|info <device>|screen [device]|run <device> | <cmd>|notify <device> | <title> | <msg>]",

  async execute(message, args, chat) {
    const cfg = getMcpConfig();
    if (!cfg.configured) {
      await Messages.send(
        chat.id,
        {
          text: "⚠️ *Ghost Hub MCP belum dikonfigurasi.* Set `ERZYSH_MCP_TOKEN` atau `WABOT_BRIDGE_SECRET` di `.env`.",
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

    if (invoked === "devices" || invoked === "dev") {
      sub = "list";
      rest = args;
    } else if (invoked === "screen") {
      sub = "screen";
      rest = args;
    } else if (invoked === "run") {
      sub = "run";
      rest = args;
    } else if (invoked === "notify") {
      sub = "notify";
      rest = args;
    } else {
      sub = (args[0] || "list").toLowerCase();
      rest = args.slice(1);
    }

    if (sub === "list" || sub === "ls" || sub === "devices") {
      const onlyOnline = rest.includes("--online") || rest.includes("online");
      const res = await callMcpTool("list_devices", { onlyOnline }, "all");
      if (!res.ok) {
        await Messages.send(chat.id, { text: `❌ ${res.text}` }, true, {
          quoted: message,
        });
        return;
      }

      try {
        const parsed = JSON.parse(res.text) as {
          total?: number;
          online_count?: number;
          devices?: DeviceItem[];
        };
        const devices = parsed.devices || [];
        const lines = [
          `╭─「 *🖥️ Ghost Agent Devices (${parsed.online_count ?? 0}/${parsed.total ?? devices.length} Online)* 」`,
        ];

        for (const d of devices) {
          const icon = d.is_online ? "🟢" : "⚫";
          const ram =
            d.ram_free_mb != null && d.ram_total_mb != null
              ? ` | RAM ${Math.round(d.ram_free_mb)}/${Math.round(d.ram_total_mb)} MB`
              : "";
          const batt =
            d.battery_percent != null ? ` | 🔋 ${d.battery_percent}%` : "";
          lines.push(
            `├ ${icon} *${d.name || "Unknown"}* (${d.platform || d.kind || "-"})${ram}${batt}`,
          );
        }
        lines.push("╰───「 *Erzy.sh Ghost Hub* 」");
        await Messages.send(chat.id, { text: lines.join("\n") }, true, {
          quoted: message,
        });
      } catch {
        await Messages.send(
          chat.id,
          { text: truncateForWhatsApp(res.text) },
          true,
          { quoted: message },
        );
      }
      return;
    }

    if (sub === "info") {
      const device = rest.join(" ").trim();
      const res = await callMcpTool(
        "system_info",
        device ? { device_id: device } : {},
        "all",
      );
      await Messages.send(
        chat.id,
        {
          text: truncateForWhatsApp(
            res.ok ? `📊 *System Info*\n\n${res.text}` : `❌ ${res.text}`,
          ),
        },
        true,
        { quoted: message },
      );
      return;
    }

    if (sub === "screen" || sub === "ss" || sub === "screenshot") {
      const device = rest.join(" ").trim();
      const res = await callMcpTool(
        "capture_screen",
        device ? { device_id: device } : {},
        "all",
      );
      if (!res.ok) {
        await Messages.send(chat.id, { text: `❌ ${res.text}` }, true, {
          quoted: message,
        });
        return;
      }

      const imgUrl = res.imageUrls[0];
      if (imgUrl) {
        try {
          const imgRes = await fetch(imgUrl, {
            signal: AbortSignal.timeout(15_000),
          });
          if (imgRes.ok) {
            const buf = Buffer.from(await imgRes.arrayBuffer());
            await Messages.send(
              chat.id,
              {
                image: buf,
                caption: `📸 Screenshot ${device || "device aktif"}`,
              },
              true,
              { quoted: message },
            );
            return;
          }
        } catch {
          // Fall through to text URL response
        }
      }

      await Messages.send(
        chat.id,
        { text: truncateForWhatsApp(`📸 *Screenshot*\n${res.text}`) },
        true,
        { quoted: message },
      );
      return;
    }

    if (sub === "run" || sub === "cmd") {
      const joined = rest.join(" ").trim();
      if (!joined) {
        await Messages.send(chat.id, {
          text: "Gunakan: `.run <command>` (jika 1 device online) atau `.run <nama_device> | <command>`",
        });
        return;
      }

      let deviceId: string | undefined;
      let command = joined;
      if (joined.includes("|")) {
        const [left, ...right] = joined.split("|");
        deviceId = left.trim() || undefined;
        command = right.join("|").trim();
      }

      if (!command) {
        await Messages.send(chat.id, { text: "Command tidak boleh kosong." });
        return;
      }

      const res = await callMcpTool(
        "run_command",
        {
          ...(deviceId ? { device_id: deviceId } : {}),
          command,
        },
        "desktop",
      );

      await Messages.send(
        chat.id,
        {
          text: truncateForWhatsApp(
            res.ok
              ? `💻 *Output \`${command}\`*\n\`\`\`\n${res.text}\n\`\`\``
              : `❌ *Command gagal:*\n${res.text}`,
          ),
        },
        true,
        { quoted: message },
      );
      return;
    }

    if (sub === "notify") {
      const parts = rest
        .join(" ")
        .split("|")
        .map((s) => s.trim());
      if (parts.length < 2) {
        await Messages.send(chat.id, {
          text: "Gunakan: `.notify <device> | <judul> | <pesan>` atau `.notify <judul> | <pesan>`",
        });
        return;
      }

      const [a, b, c] = parts;
      const toolArgs =
        parts.length >= 3
          ? { device_id: a, title: b, message: c }
          : { title: a, message: b };

      const res = await callMcpTool(
        "send_device_notification",
        toolArgs,
        "all",
      );
      await Messages.send(
        chat.id,
        {
          text: res.ok
            ? `🔔 *Notifikasi terkirim!*\n${res.text}`
            : `❌ ${res.text}`,
        },
        true,
        { quoted: message },
      );
      return;
    }

    await Messages.send(chat.id, {
      text: "Subcommand tidak dikenali. Gunakan: `.devices`, `.screen [device]`, `.run [device |] <cmd>`, `.notify [device |] <judul> | <pesan>`, atau `.ghost info [device]`.",
    });
  },
} as MessageCommands;

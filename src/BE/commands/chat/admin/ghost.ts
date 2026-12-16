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

function parseDeviceAndTarget(input: string): {
  deviceId?: string;
  target: string;
} {
  const trimmed = input.trim();
  if (trimmed.includes("|")) {
    const [left, ...right] = trimmed.split("|");
    return {
      deviceId: left.trim() || undefined,
      target: right.join("|").trim(),
    };
  }
  return { target: trimmed };
}

function extractFirstUrl(text: string): string | null {
  const m = text.match(/https?:\/\/[^\s"'<>)\]]+/i);
  return m ? m[0].replace(/[.,;]+$/, "") : null;
}

export default {
  name: "ghost",
  description:
    "Kontrol cepat perangkat Ghost Agent tanpa token AI (daftar device, screenshot, shell, browsing folder, baca file, ambil/kirim file ke WA, notifikasi).",
  aliases: [
    "devices",
    "dev",
    "pc",
    "screen",
    "ss",
    "screenshot",
    "run",
    "notify",
    "ls",
    "read",
    "getfile",
    "findfile",
  ],
  category: ["chat", "group"],
  isAdminCommand: true,
  usage:
    "ghost [list|info|screen|ls|find|read|getfile|run|notify] [device |] <arg>",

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
    } else if (
      invoked === "screen" ||
      invoked === "ss" ||
      invoked === "screenshot"
    ) {
      sub = "screen";
      rest = args;
    } else if (invoked === "run") {
      sub = "run";
      rest = args;
    } else if (invoked === "notify") {
      sub = "notify";
      rest = args;
    } else if (invoked === "ls") {
      sub = "dir";
      rest = args;
    } else if (invoked === "read") {
      sub = "read";
      rest = args;
    } else if (invoked === "getfile") {
      sub = "getfile";
      rest = args;
    } else if (invoked === "findfile") {
      sub = "find";
      rest = args;
    } else {
      sub = (args[0] || "list").toLowerCase();
      rest = args.slice(1);
      if (sub === "ls") sub = "dir";
    }

    if (sub === "list" || sub === "devices") {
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
      const rawInput = rest.join(" ").trim();
      if (!rawInput) {
        await Messages.send(chat.id, {
          text: "Gunakan: `.notify <pesan>`, `.notify <judul> | <pesan>`, atau `.notify <device> | <judul> | <pesan>`",
        });
        return;
      }

      const parts = rawInput
        .split("|")
        .map((s) => s.trim())
        .filter(Boolean);
      const toolArgs =
        parts.length >= 3
          ? {
              device_id: parts[0],
              title: parts[1],
              body: parts.slice(2).join(" | "),
            }
          : parts.length === 2
            ? { title: parts[0], body: parts[1] }
            : { title: "Wabot Notification", body: parts[0] };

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

    if (sub === "dir" || sub === "files") {
      const { deviceId, target } = parseDeviceAndTarget(rest.join(" "));
      const res = await callMcpTool(
        "list_dir",
        {
          ...(deviceId ? { device_id: deviceId } : {}),
          path: target || ".",
        },
        "desktop",
      );
      await Messages.send(
        chat.id,
        {
          text: truncateForWhatsApp(
            res.ok
              ? `📂 *Isi Folder \`${target || "."}\`*\n\`\`\`\n${res.text}\n\`\`\``
              : `❌ ${res.text}`,
          ),
        },
        true,
        { quoted: message },
      );
      return;
    }

    if (sub === "find" || sub === "search") {
      const { deviceId, target } = parseDeviceAndTarget(rest.join(" "));
      if (!target) {
        await Messages.send(chat.id, {
          text: "Gunakan: `.findfile [device |] <pola_glob>` (contoh: `.findfile **/*.pdf`)",
        });
        return;
      }
      const res = await callMcpTool(
        "search_files",
        {
          ...(deviceId ? { device_id: deviceId } : {}),
          pattern: target,
        },
        "desktop",
      );
      await Messages.send(
        chat.id,
        {
          text: truncateForWhatsApp(
            res.ok
              ? `🔎 *Hasil Pencarian \`${target}\`*\n\`\`\`\n${res.text}\n\`\`\``
              : `❌ ${res.text}`,
          ),
        },
        true,
        { quoted: message },
      );
      return;
    }

    if (sub === "read" || sub === "cat") {
      const { deviceId, target } = parseDeviceAndTarget(rest.join(" "));
      if (!target) {
        await Messages.send(chat.id, {
          text: "Gunakan: `.read [device |] <path_file> [start-end]`",
        });
        return;
      }

      const tokens = target.split(/\s+/);
      let startLine = 1;
      let endLine = 80;
      let filePath = target;
      const lastToken = tokens[tokens.length - 1] || "";
      const rangeMatch = lastToken.match(/^(\d+)-(\d+)$/);
      if (rangeMatch && tokens.length >= 2) {
        startLine = Math.max(1, parseInt(rangeMatch[1]!, 10));
        endLine = Math.max(startLine, parseInt(rangeMatch[2]!, 10));
        filePath = tokens.slice(0, -1).join(" ");
      }

      const res = await callMcpTool(
        "read_file",
        {
          ...(deviceId ? { device_id: deviceId } : {}),
          path: filePath,
          startLine,
          endLine,
        },
        "desktop",
      );
      await Messages.send(
        chat.id,
        {
          text: truncateForWhatsApp(
            res.ok
              ? `📄 *${filePath}* (L${startLine}-${endLine})\n\`\`\`\n${res.text}\n\`\`\``
              : `❌ ${res.text}`,
          ),
        },
        true,
        { quoted: message },
      );
      return;
    }

    if (sub === "getfile" || sub === "get" || sub === "file") {
      const { deviceId, target } = parseDeviceAndTarget(rest.join(" "));
      if (!target) {
        await Messages.send(chat.id, {
          text: "Gunakan: `.getfile [device |] <path_file_atau_folder>`",
        });
        return;
      }

      await Messages.send(chat.id, {
        text: `> _Mengemas & mengambil \`${target}\` dari Ghost Agent..._ 📦`,
      });

      const res = await callMcpTool(
        "compress_and_share",
        {
          ...(deviceId ? { device_id: deviceId } : {}),
          paths: [target],
          relay: "pixeldrain",
        },
        "desktop",
        60_000,
      );

      if (!res.ok) {
        await Messages.send(
          chat.id,
          { text: `❌ *Gagal mengambil file:*\n${res.text}` },
          true,
          { quoted: message },
        );
        return;
      }

      // Jika pixeldrain mengembalikan direct download URL & ukuran <= 20MB, kirim langsung sebagai dokumen WA
      const url = extractFirstUrl(res.text);
      if (url && /pixeldrain\.com\/u\/([a-zA-Z0-9]+)/i.test(url)) {
        const pdId = url.match(/pixeldrain\.com\/u\/([a-zA-Z0-9]+)/i)?.[1];
        if (pdId) {
          try {
            const directRes = await fetch(
              `https://pixeldrain.com/api/file/${pdId}?download`,
              { signal: AbortSignal.timeout(25_000) },
            );
            const len = Number(directRes.headers.get("content-length") || "0");
            if (directRes.ok && (len === 0 || len <= 20 * 1024 * 1024)) {
              const buf = Buffer.from(await directRes.arrayBuffer());
              if (buf.length > 0 && buf.length <= 20 * 1024 * 1024) {
                const baseName =
                  target.split(/[\\/]/).filter(Boolean).pop() || "archive";
                await Messages.send(
                  chat.id,
                  {
                    document: buf,
                    mimetype: "application/zip",
                    fileName: `${baseName}.zip`,
                    caption: `📦 *File diambil dari PC*\n\`${target}\`\n🔗 ${url}`,
                  },
                  true,
                  { quoted: message },
                );
                return;
              }
            }
          } catch {
            // Fallback ke pengiriman link teks
          }
        }
      }

      await Messages.send(
        chat.id,
        {
          text: truncateForWhatsApp(`📦 *File Siap Diunduh*\n\n${res.text}`),
        },
        true,
        { quoted: message },
      );
      return;
    }

    await Messages.send(chat.id, {
      text: "Subcommand tidak dikenali. Gunakan: `.devices`, `.screen`, `.ls`, `.findfile`, `.read`, `.getfile`, `.run`, `.notify`, atau `.ghost info`.",
    });
  },
} as MessageCommands;

import os from "node:os";
import path from "node:path";
import type { MessageCommands } from "../../../../lib/types";
import {
  flushRemoteAuthState,
  getAuthSyncStatus,
} from "../../../core/auth-sync";
import { checkAndApplyAutoUpdate } from "../../../core/auto-updater";
import { callMcpTool, getMcpConfig } from "../../../services/mcp-client";
import { Messages } from "../../../services/message-store";
import { RestartNotifier } from "../../../services/restart-notifier";

const GHOST_DOWNLOAD_URL = "https://erzysh.netlify.app/api/ghost/download";

function buildGhostUpdatePsScript(): string {
  return [
    "$ErrorActionPreference = 'Stop'",
    "Start-Sleep -Seconds 2",
    "$proc = Get-Process -Name 'erzysh_ghost' -ErrorAction SilentlyContinue | Select-Object -First 1",
    "$exe = if ($proc -and $proc.Path) { $proc.Path } else { Join-Path $env:APPDATA 'Erzysh\\erzysh_ghost.exe' }",
    "$dir = Split-Path $exe",
    "if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }",
    '$tmp = "$exe.new"',
    '$bak = "$exe.bak"',
    `Invoke-WebRequest -Uri '${GHOST_DOWNLOAD_URL}' -OutFile $tmp -UseBasicParsing`,
    "if ((Get-Item $tmp).Length -lt 1048576) { Remove-Item $tmp -Force; exit 1 }",
    "Stop-Process -Name 'erzysh_ghost' -Force -ErrorAction SilentlyContinue",
    "Start-Sleep -Seconds 2",
    "if (Test-Path $exe) { Copy-Item $exe $bak -Force -ErrorAction SilentlyContinue }",
    "Move-Item $tmp $exe -Force",
    "Start-Process -FilePath $exe -WorkingDirectory $dir -WindowStyle Hidden",
  ].join("; ");
}

async function spawnLocalGhostUpdate(): Promise<void> {
  if (process.platform !== "win32") {
    throw new Error(
      "Update Ghost Agent lokal saat ini hanya mendukung Windows.",
    );
  }

  const scriptPath = path.join(
    os.tmpdir(),
    `wabot-update-ghost-${crypto.randomUUID().slice(0, 8)}.ps1`,
  );
  await Bun.write(scriptPath, buildGhostUpdatePsScript());

  const launcher = `Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = 'powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "${scriptPath}"' } | Out-Null`;
  const proc = Bun.spawn(
    [
      "powershell",
      "-NoProfile",
      "-WindowStyle",
      "Hidden",
      "-ExecutionPolicy",
      "Bypass",
      "-Command",
      launcher,
    ],
    { stdout: "pipe", stderr: "pipe" },
  );
  const code = await proc.exited;
  if (code !== 0) {
    throw new Error(`Gagal menjadwalkan update Ghost Agent (exit ${code}).`);
  }
}

export default {
  name: "update",
  description:
    "Cek & terapkan pembaruan terbaru untuk Wabot (git pull + restart) atau Ghost Agent.",
  aliases: ["upgrade"],
  category: ["chat", "group"],
  isAdminCommand: true,
  usage: "update [wabot [device] | ghost [device] | all]",

  async execute(message, args, chat) {
    const target = (args[0] || "wabot").toLowerCase();
    const deviceArg = args.slice(1).join(" ").trim();

    // 1. Update Wabot
    if (target === "wabot" || target === "bot") {
      if (deviceArg && getMcpConfig().configured) {
        await Messages.send(
          chat.id,
          { text: `⬇️ Menjalankan update Wabot pada *${deviceArg}*...` },
          true,
          { quoted: message },
        );
        const res = await callMcpTool(
          "erzysh_wabot_control",
          { action: "update", device_id: deviceArg },
          "all",
        );
        await Messages.send(
          chat.id,
          {
            text: res.ok
              ? `✅ Perintah update Wabot terkirim ke *${deviceArg}*.`
              : `❌ Gagal update Wabot di *${deviceArg}*: ${res.text}`,
          },
          true,
          { quoted: message },
        );
        return;
      }

      await Messages.send(
        chat.id,
        { text: "🔍 Memeriksa pembaruan Wabot dari `origin/main`..." },
        true,
        { quoted: message },
      );
      const res = await checkAndApplyAutoUpdate("manual");
      const statusMsg = await Messages.send(
        chat.id,
        {
          text: res.updated
            ? `✅ *Wabot diperbarui:* ${res.message}\n🔄 Merestart Wabot agar kode baru aktif...`
            : `ℹ️ *Status Wabot:* ${res.message}`,
        },
        true,
        { quoted: message },
      );
      if (res.updated) {
        RestartNotifier.schedule(chat.id, statusMsg, "update");
      }
      return;
    }

    // 2. Update Ghost Agent
    if (target === "ghost" || target === "agent") {
      if (deviceArg) {
        if (!getMcpConfig().configured) {
          await Messages.send(
            chat.id,
            { text: "⚠️ MCP belum dikonfigurasi untuk update device remote." },
            true,
            { quoted: message },
          );
          return;
        }
        await Messages.send(
          chat.id,
          {
            text: `⬇️ Menjadwalkan update *Ghost Agent* pada device *${deviceArg}*...`,
          },
          true,
          { quoted: message },
        );
        const psEncoded = Buffer.from(
          buildGhostUpdatePsScript(),
          "utf16le",
        ).toString("base64");
        const cmd = `powershell -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -Command "Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = 'powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -EncodedCommand ${psEncoded}' } | Out-Null"`;
        const res = await callMcpTool(
          "run_command",
          { device_id: deviceArg, command: cmd },
          "desktop",
        );
        await Messages.send(
          chat.id,
          {
            text: res.ok
              ? `✅ Ghost Agent di *${deviceArg}* sedang diunduh & di-restart ke versi terbaru.`
              : `❌ Gagal update Ghost Agent di *${deviceArg}*: ${res.text}`,
          },
          true,
          { quoted: message },
        );
        return;
      }

      if (getAuthSyncStatus().enabled) {
        await flushRemoteAuthState("manual");
      }
      await Messages.send(
        chat.id,
        {
          text: "⬇️ *Mengunduh & memperbarui Ghost Agent terbaru...*\nSesi auth sudah disimpan. Ghost Agent & Wabot akan otomatis menyala kembali dalam ~15–20 detik.",
        },
        true,
        { quoted: message },
      );
      try {
        await spawnLocalGhostUpdate();
      } catch (err) {
        await Messages.send(
          chat.id,
          {
            text: `❌ Gagal memperbarui Ghost Agent: ${
              err instanceof Error ? err.message : String(err)
            }`,
          },
          true,
          { quoted: message },
        );
      }
      return;
    }

    // 3. Update All (Wabot + Ghost Agent)
    if (target === "all") {
      await Messages.send(
        chat.id,
        {
          text: "🔍 Memeriksa update Wabot & menyiapkan update Ghost Agent...",
        },
        true,
        { quoted: message },
      );
      const wabotRes = await checkAndApplyAutoUpdate("manual");
      if (getAuthSyncStatus().enabled) {
        await flushRemoteAuthState("manual");
      }
      await Messages.send(
        chat.id,
        {
          text: `📦 *Wabot:* ${wabotRes.message}\n⬇️ *Ghost Agent:* Mengunduh versi terbaru & merestart layanan...`,
        },
        true,
        { quoted: message },
      );
      try {
        await spawnLocalGhostUpdate();
      } catch (err) {
        await Messages.send(
          chat.id,
          {
            text: `⚠️ Update Ghost Agent gagal: ${
              err instanceof Error ? err.message : String(err)
            }`,
          },
          true,
          { quoted: message },
        );
      }
      return;
    }

    await Messages.send(
      chat.id,
      {
        text: "Gunakan:\n• `.update` / `.update wabot [device]` — git pull & restart Wabot\n• `.update ghost [device]` — unduh & restart Ghost Agent terbaru\n• `.update all` — update Wabot + Ghost Agent",
      },
      true,
      { quoted: message },
    );
  },
} as MessageCommands;

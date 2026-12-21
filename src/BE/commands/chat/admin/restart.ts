import os from "node:os";
import path from "node:path";
import type { MessageCommands } from "../../../../lib/types";
import {
  flushRemoteAuthState,
  getAuthSyncStatus,
} from "../../../core/auth-sync";
import { triggerGracefulRestart } from "../../../core/auto-updater";
import { restartBot } from "../../../core/bot";
import { callMcpTool, getMcpConfig } from "../../../services/mcp-client";
import { Messages } from "../../../services/message-store";
import { RestartNotifier } from "../../../services/restart-notifier";

function buildGhostRestartPsScript(): string {
  return [
    "$ErrorActionPreference = 'SilentlyContinue'",
    "Start-Sleep -Seconds 2",
    "$proc = Get-Process -Name 'erzysh_ghost' | Select-Object -First 1",
    "$exe = if ($proc -and $proc.Path) { $proc.Path } else { Join-Path $env:APPDATA 'Erzysh\\erzysh_ghost.exe' }",
    "if (-not (Test-Path $exe)) { exit 1 }",
    "Stop-Process -Name 'erzysh_ghost' -Force",
    "Start-Sleep -Seconds 2",
    "Start-Process -FilePath $exe -WorkingDirectory (Split-Path $exe) -WindowStyle Hidden",
  ].join("; ");
}

async function spawnLocalGhostRestart(): Promise<void> {
  if (process.platform !== "win32") {
    throw new Error(
      "Restart Ghost Agent lokal saat ini hanya mendukung Windows.",
    );
  }

  const scriptPath = path.join(
    os.tmpdir(),
    `wabot-restart-ghost-${crypto.randomUUID().slice(0, 8)}.ps1`,
  );
  await Bun.write(scriptPath, buildGhostRestartPsScript());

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
    throw new Error(`Gagal menjadwalkan restart Ghost Agent (exit ${code}).`);
  }
}

export default {
  name: "restart",
  description:
    "Restart layanan Wabot atau Ghost Agent (bukan restart komputer/device).",
  aliases: ["reboot", "reload"],
  category: ["chat", "group"],
  isAdminCommand: true,
  usage: "restart [wabot [device] | ghost [device] | all]",

  async execute(message, args, chat) {
    const target = (args[0] || "wabot").toLowerCase();
    const deviceArg = args.slice(1).join(" ").trim();

    // 1. Restart Wabot
    if (target === "wabot" || target === "bot") {
      if (deviceArg && getMcpConfig().configured) {
        await Messages.send(
          chat.id,
          { text: `🔄 Mengirim perintah restart Wabot ke *${deviceArg}*...` },
          true,
          { quoted: message },
        );
        const res = await callMcpTool(
          "erzysh_wabot_control",
          { action: "restart", device_id: deviceArg },
          "all",
        );
        await Messages.send(
          chat.id,
          {
            text: res.ok
              ? `✅ Wabot di *${deviceArg}* sedang di-restart.`
              : `❌ Gagal restart Wabot di *${deviceArg}*: ${res.text}`,
          },
          true,
          { quoted: message },
        );
        return;
      }

      const sync = getAuthSyncStatus();
      if (sync.enabled) {
        await flushRemoteAuthState("manual");
        const statusMsg = await Messages.send(
          chat.id,
          {
            text: "🔄 *Merestart Wabot...*\nAuth state sudah di-flush. Ghost Agent akan otomatis menghidupkan ulang Wabot dalam beberapa detik.",
          },
          true,
          { quoted: message },
        );
        RestartNotifier.schedule(chat.id, statusMsg, "wabot");
        const triggered = triggerGracefulRestart("MANUAL_RESTART", 1200);
        if (!triggered) {
          setTimeout(() => process.exit(0), 1200);
        }
        return;
      }

      const statusMsg = await Messages.send(
        chat.id,
        { text: "🔄 *Menghubungkan ulang sesi WhatsApp Wabot...*" },
        true,
        { quoted: message },
      );
      RestartNotifier.schedule(chat.id, statusMsg, "wabot");
      await restartBot();
      return;
    }

    // 2. Restart Ghost Agent (bukan komputer)
    if (target === "ghost" || target === "agent" || target === "all") {
      if (deviceArg) {
        if (!getMcpConfig().configured) {
          await Messages.send(
            chat.id,
            {
              text: "⚠️ MCP belum dikonfigurasi untuk merestart device remote.",
            },
            true,
            { quoted: message },
          );
          return;
        }
        await Messages.send(
          chat.id,
          {
            text: `🔄 Menjadwalkan restart *Ghost Agent* pada device *${deviceArg}*...`,
          },
          true,
          { quoted: message },
        );
        const psEncoded = Buffer.from(
          buildGhostRestartPsScript(),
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
              ? `✅ Ghost Agent di *${deviceArg}* sedang di-restart (komputer tidak ikut restart).`
              : `❌ Gagal merestart Ghost Agent di *${deviceArg}*: ${res.text}`,
          },
          true,
          { quoted: message },
        );
        return;
      }

      // Restart Ghost Agent lokal (otomatis ikut me-restart Wabot sidecar)
      if (getAuthSyncStatus().enabled) {
        await flushRemoteAuthState("manual");
      }
      const statusMsg = await Messages.send(
        chat.id,
        {
          text:
            target === "all"
              ? "🔄 *Merestart Ghost Agent & Wabot...*\nSesi auth sudah disimpan. Bot akan online kembali dalam ~10–15 detik."
              : "🔄 *Merestart Ghost Agent (aplikasi saja, bukan komputer)...*\nSesi auth sudah disimpan. Bot akan online kembali dalam ~10–15 detik.",
        },
        true,
        { quoted: message },
      );
      const noticeId = RestartNotifier.schedule(
        chat.id,
        statusMsg,
        target === "all" ? "all" : "ghost",
      );
      try {
        await spawnLocalGhostRestart();
      } catch (err) {
        RestartNotifier.cancel(noticeId);
        await Messages.send(
          chat.id,
          {
            text: `❌ Gagal merestart Ghost Agent: ${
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
        text: "Gunakan:\n• `.restart` / `.restart wabot [device]` — restart Wabot\n• `.restart ghost [device]` — restart Ghost Agent\n• `.restart all` — restart Ghost Agent + Wabot",
      },
      true,
      { quoted: message },
    );
  },
} as MessageCommands;

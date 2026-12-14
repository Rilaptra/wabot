import pkg from "../../../../../package.json";
import type { MessageCommands } from "../../../../lib/types";
import {
  flushRemoteAuthState,
  getAuthSyncStatus,
  pullRemoteBotConfig,
} from "../../../core/auth-sync";
import { getAutoUpdaterStatus } from "../../../core/auto-updater";
import { config } from "../../../core/config";
import { Messages } from "../../../services/message-store";

function formatRelative(ts: number | null): string {
  if (!ts) return "belum pernah";
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return `${diffSec} dtk lalu`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} mnt lalu`;
  return `${Math.floor(diffMin / 60)} jam lalu`;
}

export default {
  name: "cluster",
  description:
    "Kelola integrasi multi-device failover Erzysh Hub (cek status leader/epoch, flush auth, pull config, atau handoff).",
  aliases: ["wabot", "hoster", "sync"],
  category: ["chat", "group"],
  isAdminCommand: true,
  usage: "cluster [status|flush|pull|handoff]",

  async execute(_message, args, chat) {
    const sub = (args[0] || "status").toLowerCase();
    const sync = getAuthSyncStatus();
    const hubUrl = process.env.ERZYSH_HUB_URL?.trim().replace(/\/+$/, "") || "";
    const secret = process.env.WABOT_BRIDGE_SECRET?.trim() || "";

    if (!sync.enabled || !hubUrl || !secret) {
      await Messages.send(chat.id, {
        text: "⚠️ Mode integrasi Erzysh Hub belum aktif pada instance Wabot ini (dijalankan tanpa Ghost Agent).",
      });
      return;
    }

    if (sub === "flush") {
      const ok = await flushRemoteAuthState("manual");
      await Messages.send(chat.id, {
        text: ok
          ? `✅ *Auth Sync berhasil di-flush!* (Epoch #${sync.epoch})`
          : "❌ Gagal flush auth ke Erzysh Hub. Cek log server.",
      });
      return;
    }

    if (sub === "pull") {
      const ok = await pullRemoteBotConfig();
      await Messages.send(chat.id, {
        text: ok
          ? `✅ *Config Wabot berhasil ditarik dari Erzysh Hub!*\n• Prefix: \`${config.prefix.join(", ")}\`\n• Sticker: ${config.stickerPack} | ${config.stickerAuthor}`
          : "⚠️ Gagal menarik config dari Erzysh Hub (atau belum ada config tersimpan).",
      });
      return;
    }

    if (sub === "handoff") {
      await Messages.send(chat.id, {
        text: `🔄 Melakukan *flush auth* & menyerahkan sesi ke device standby (Epoch #${sync.epoch})...`,
      });
      await flushRemoteAuthState("manual");
      try {
        const res = await fetch(`${hubUrl}/api/wabot/handoff`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-ghost-secret": secret,
          },
          body: JSON.stringify({
            deviceId: sync.deviceId,
            epoch: sync.epoch,
          }),
          signal: AbortSignal.timeout(10_000),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          wokeDevice?: { name: string } | null;
        };
        const target = data.wokeDevice?.name || "belum ada standby online";
        await Messages.send(chat.id, {
          text: `✅ *Handoff selesai.* Target standby: *${target}*. Instance ini akan berhenti.`,
        });
        setTimeout(() => process.exit(0), 1000);
      } catch (err) {
        await Messages.send(chat.id, {
          text: `❌ Handoff gagal: ${err instanceof Error ? err.message : String(err)}`,
        });
      }
      return;
    }

    // Default: status
    try {
      const res = await fetch(`${hubUrl}/api/wabot/status`, {
        headers: { "x-ghost-secret": secret },
        signal: AbortSignal.timeout(8_000),
      });
      const data = (await res.json()) as {
        leader?: { deviceName: string; priority: number; epoch: number } | null;
        epoch?: number;
        standbyDevices?: Array<{ deviceName: string; priority: number }>;
        authMeta?: { entryCount: number; updatedAt: number } | null;
        outboxCount?: number;
      };

      const standbyList =
        data.standbyDevices && data.standbyDevices.length > 0
          ? data.standbyDevices
              .map((d) => `${d.deviceName} (P${d.priority})`)
              .join(", ")
          : "Tidak ada";

      const updater = getAutoUpdaterStatus();
      const versionTag = `v${pkg.version}${updater.currentCommit ? ` (${updater.currentCommit})` : ""}`;
      const updateBadge = updater.updating
        ? "🔄 Updating..."
        : updater.upToDate === true
          ? "✅ Terbaru"
          : updater.upToDate === false
            ? `⬆️ +${updater.behindCount} commit baru`
            : `⏱️ Auto-Update ${updater.intervalMins}m`;

      const lines = [
        `╭─「 *🌐 Erzysh Wabot Cluster* 」`,
        `├ 🏷️ *Versi:* \`${versionTag}\` • ${updateBadge}`,
        `├ 🖥️ *Leader:* ${data.leader ? `${data.leader.deviceName} (P${data.leader.priority})` : "Tidak ada"}`,
        `├ 🛡️ *Epoch:* #${data.epoch ?? sync.epoch}`,
        `├ 💤 *Standby:* ${standbyList}`,
        `├ 🔐 *Auth Keys:* ${data.authMeta ? `${data.authMeta.entryCount} keys` : "Kosong"}`,
        `├ ⏱️ *Sync Terakhir:* ${formatRelative(sync.lastSyncAt ?? data.authMeta?.updatedAt ?? null)}`,
        `├ 📬 *Antrean Outbox:* ${data.outboxCount ?? 0} pesan`,
        `├ 🌐 *Dashboard:* ${hubUrl}/wabot`,
        `╰───「 *Erzy.sh Ghost Hub* 」`,
      ];
      await Messages.send(chat.id, { text: lines.join("\n") });
    } catch (err) {
      await Messages.send(chat.id, {
        text: `❌ Gagal mengambil status cluster: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  },
} as MessageCommands;

import type { MessageCommands } from "../../../../lib/types";
import { config } from "../../../core/config";
import {
  ErzyshAuth,
  resolveMessageSenderIds,
} from "../../../services/erzysh-auth";
import { callMcpTool, getMcpConfig } from "../../../services/mcp-client";
import { Messages } from "../../../services/message-store";

interface WaNotifPrefs {
  enabled: boolean;
  digest: boolean;
  tugas: boolean;
  jadwal: boolean;
  notebook: boolean;
}

interface RemoteProfileInfo {
  whatsappNumber?: string;
  whatsappNotifications?: WaNotifPrefs;
}

async function fetchRemoteWaPrefs(
  userId: string,
): Promise<RemoteProfileInfo | null> {
  if (!getMcpConfig().configured) return null;
  const res = await callMcpTool(
    "erzysh_users_profile",
    { action: "get", userId },
    "website",
    15_000,
  );
  if (!res.ok) return null;
  try {
    const parsed = JSON.parse(res.text) as {
      user?: RemoteProfileInfo;
    } & RemoteProfileInfo;
    return parsed.user || parsed;
  } catch {
    return null;
  }
}

function flagIcon(val: boolean): string {
  return val ? "✅ Aktif" : "⭕ Nonaktif";
}

export default {
  name: "notif",
  description:
    "Atur & tes notifikasi/pengingat Erzysh (Daily Digest, Tugas, Jadwal, Smart Notebook) langsung ke nomor WhatsApp akunmu.",
  aliases: ["reminder", "pengingat", "notifwa"],
  category: ["chat", "group"],
  usage:
    "notif [link [nomor] | unlink | on | off | <digest|tugas|jadwal|notebook> <on|off> | test | now]",

  async execute(message, args, chat) {
    const p = config.prefix[0] || ".";
    const session = await ErzyshAuth.requireSession(message, chat);
    if (!session) return;

    const { displayId, candidates } = await resolveMessageSenderIds(message);
    const idList = Array.from(candidates);
    const sub = (args[0] || "").toLowerCase();

    if (sub === "link" || sub === "bind" || sub === "hubungkan") {
      const targetNumber = (args[1] || displayId).trim();
      if (
        !targetNumber ||
        targetNumber === "unknown" ||
        targetNumber === "me"
      ) {
        await Messages.send(
          chat.id,
          {
            text: `❌ Gagal mendeteksi nomor WA otomatis. Masukkan manual: \`${p}notif link 6281234567890\``,
          },
          true,
          { quoted: message },
        );
        return;
      }

      const res = await ErzyshAuth.updateProfile(idList, {
        whatsappNumber: targetNumber,
        whatsappNotifications: { enabled: true },
      });
      if (!res.ok) {
        await Messages.send(
          chat.id,
          { text: `❌ *Gagal menghubungkan WA:* ${res.error}` },
          true,
          { quoted: message },
        );
        return;
      }

      await Messages.send(
        chat.id,
        {
          text: [
            `✅ *Nomor WhatsApp terhubung ke akun \`${session.username}\`!*`,
            `📱 Nomor: \`${targetNumber}\``,
            `🔔 Notifikasi aktif: Daily Digest (07:00 WIB), Deadline Tugas (H-1 jam), Jadwal, & Smart Notebook pribadi.`,
            "",
            `Coba ketik \`${p}notif test\` untuk tes pengiriman atau \`${p}notif now\` untuk lihat digest hari ini.`,
          ].join("\n"),
        },
        true,
        { quoted: message },
      );
      return;
    }

    if (sub === "unlink" || sub === "putus") {
      const res = await ErzyshAuth.updateProfile(idList, {
        whatsappNumber: "",
        whatsappNotifications: { enabled: false },
      });
      if (!res.ok) {
        await Messages.send(
          chat.id,
          { text: `❌ *Gagal memutus nomor WA:* ${res.error}` },
          true,
          { quoted: message },
        );
        return;
      }
      await Messages.send(
        chat.id,
        {
          text: `✅ Nomor WhatsApp dilepas dari akun \`${session.username}\` dan notifikasi WA dinonaktifkan.`,
        },
        true,
        { quoted: message },
      );
      return;
    }

    if (sub === "on" || sub === "off") {
      const enabled = sub === "on";
      const res = await ErzyshAuth.updateProfile(idList, {
        whatsappNotifications: { enabled },
      });
      if (!res.ok) {
        await Messages.send(
          chat.id,
          { text: `❌ *Gagal mengubah status:* ${res.error}` },
          true,
          { quoted: message },
        );
        return;
      }
      await Messages.send(
        chat.id,
        {
          text: `🔔 Notifikasi WhatsApp untuk \`${session.username}\` sekarang *${enabled ? "AKTIF" : "NONAKTIF"}*.`,
        },
        true,
        { quoted: message },
      );
      return;
    }

    if (
      sub === "digest" ||
      sub === "tugas" ||
      sub === "jadwal" ||
      sub === "notebook"
    ) {
      const val = (args[1] || "").toLowerCase();
      if (val !== "on" && val !== "off") {
        await Messages.send(
          chat.id,
          {
            text: `> _Gunakan: \`${p}notif ${sub} on\` atau \`${p}notif ${sub} off\`._`,
          },
          true,
          { quoted: message },
        );
        return;
      }
      const res = await ErzyshAuth.updateProfile(idList, {
        whatsappNotifications: { [sub]: val === "on" },
      });
      if (!res.ok) {
        await Messages.send(
          chat.id,
          { text: `❌ *Gagal mengubah kanal \`${sub}\`:* ${res.error}` },
          true,
          { quoted: message },
        );
        return;
      }
      await Messages.send(
        chat.id,
        {
          text: `✅ Kanal notifikasi *${sub}* sekarang *${val === "on" ? "AKTIF" : "NONAKTIF"}*.`,
        },
        true,
        { quoted: message },
      );
      return;
    }

    if (sub === "test" || sub === "tes") {
      const res = await callMcpTool(
        "erzysh_notifications",
        { action: "send_whatsapp_test", userId: session.userId },
        "website",
        15_000,
      );
      if (!res.ok) {
        await Messages.send(
          chat.id,
          {
            text: `❌ *Tes notifikasi gagal:*\n${res.text}\n\nPastikan nomor sudah terhubung via \`${p}notif link\`.`,
          },
          true,
          { quoted: message },
        );
        return;
      }
      await Messages.send(
        chat.id,
        {
          text: "📨 *Pesan tes masuk antrean Wabot Outbox!* Sebentar lagi akan masuk langsung ke nomor WA yang terhubung di profilmu.",
        },
        true,
        { quoted: message },
      );
      return;
    }

    if (sub === "now" || sub === "digestnow" || sub === "kirim") {
      const res = await callMcpTool(
        "erzysh_notifications",
        { action: "send_whatsapp_digest", userId: session.userId },
        "website",
        20_000,
      );
      if (!res.ok) {
        await Messages.send(
          chat.id,
          { text: `❌ *Gagal mengirim digest:*\n${res.text}` },
          true,
          { quoted: message },
        );
        return;
      }
      let summaryMsg =
        "📬 *Digest pribadi diproses!* Jika ada agenda hari ini, pesan akan langsung masuk ke WA-mu.";
      try {
        const parsed = JSON.parse(res.text) as {
          eligibleUsers?: number;
          queued?: number;
          skippedEmpty?: number;
        };
        if (parsed.eligibleUsers === 0) {
          summaryMsg = `⚠️ Nomor WA belum terhubung atau notifikasi digest sedang nonaktif. Hubungkan dulu lewat \`${p}notif link\`.`;
        } else if (parsed.skippedEmpty && !parsed.queued) {
          summaryMsg =
            "✨ Tidak ada tugas mendesak, jadwal, atau pengingat notebook yang jatuh hari ini.";
        } else if (parsed.queued) {
          summaryMsg =
            "📬 *Digest pribadimu sudah masuk antrean Wabot!* Tunggu beberapa detik hingga masuk ke chat WA-mu.";
        }
      } catch {
        // keep default message
      }
      await Messages.send(chat.id, { text: summaryMsg }, true, {
        quoted: message,
      });
      return;
    }

    // Default: tampilkan status notifikasi WA akun ini
    const remote = await fetchRemoteWaPrefs(session.userId);
    const waNumber = remote?.whatsappNumber?.trim() || "";
    const prefs: WaNotifPrefs = {
      enabled: remote?.whatsappNotifications?.enabled ?? Boolean(waNumber),
      digest: remote?.whatsappNotifications?.digest ?? true,
      tugas: remote?.whatsappNotifications?.tugas ?? true,
      jadwal: remote?.whatsappNotifications?.jadwal ?? true,
      notebook: remote?.whatsappNotifications?.notebook ?? true,
    };

    await Messages.send(
      chat.id,
      {
        text: [
          `╭─「 *🔔 Notifikasi WhatsApp Erzysh* 」`,
          `├ Akun: \`${session.username}\``,
          `├ Nomor WA: ${waNumber ? `\`${waNumber}\`` : "_Belum dihubungkan_"}`,
          `├ Status Utama: ${flagIcon(prefs.enabled)}`,
          `├ Daily Digest (07:00 WIB): ${flagIcon(prefs.digest)}`,
          `├ Tugas & Deadline (H-1j): ${flagIcon(prefs.tugas)}`,
          `├ Jadwal Kuliah/Tambahan: ${flagIcon(prefs.jadwal)}`,
          `├ Smart Notebook Pribadi: ${flagIcon(prefs.notebook)}`,
          `╰────────────────────────`,
          "",
          "*Perintah cepat:*",
          `• \`${p}notif link\` — hubungkan nomor WA ini otomatis`,
          `• \`${p}notif on\` / \`${p}notif off\` — aktif/nonaktifkan semua`,
          `• \`${p}notif <digest|tugas|jadwal|notebook> <on|off>\``,
          `• \`${p}notif test\` — kirim pesan tes lewat Erzysh Hub`,
          `• \`${p}notif now\` — kirim digest pribadimu sekarang juga`,
          `• Atur juga di Web: https://erzysh.netlify.app/dashboard/profile`,
        ].join("\n"),
      },
      true,
      { quoted: message },
    );
  },
} as MessageCommands;

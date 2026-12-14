import type { MessageCommands } from "../../../../lib/types";
import { Messages } from "../../../services/message-store";

export default {
  name: "erzysh",
  description:
    "Akses ringkasan akademik Erzysh langsung dari WhatsApp (jadwal kuliah hari ini & daftar tugas aktif).",
  aliases: ["jadwal", "tugas", "kuliah"],
  category: ["chat", "group"],
  usage: "erzysh [overview|jadwal|tugas]",

  async execute(message, args, chat) {
    const hubUrl = process.env.ERZYSH_HUB_URL?.trim().replace(/\/+$/, "") || "";
    const secret = process.env.WABOT_BRIDGE_SECRET?.trim() || "";

    if (!hubUrl || !secret) {
      await Messages.send(chat.id, {
        text: "⚠️ Integrasi Erzysh Hub belum aktif pada instance Wabot ini.",
      });
      return;
    }

    const rawText = (
      message.message?.conversation ||
      message.message?.extendedTextMessage?.text ||
      ""
    ).toLowerCase();

    let mode = (args[0] || "").toLowerCase();
    if (!mode) {
      if (rawText.includes("jadwal") || rawText.includes("kuliah"))
        mode = "jadwal";
      else if (rawText.includes("tugas")) mode = "tugas";
      else mode = "overview";
    }

    try {
      const res = await fetch(
        `${hubUrl}/api/wabot/academic?mode=${encodeURIComponent(mode)}`,
        {
          headers: { "x-ghost-secret": secret },
          signal: AbortSignal.timeout(10_000),
        },
      );
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = (await res.json()) as {
        ok?: boolean;
        text?: string;
        error?: string;
      };
      if (!data.ok || !data.text) {
        throw new Error(data.error || "Respons kosong dari Erzysh");
      }
      await Messages.send(chat.id, { text: data.text });
    } catch (err) {
      await Messages.send(chat.id, {
        text: `❌ Gagal mengambil data Erzysh: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  },
} as MessageCommands;

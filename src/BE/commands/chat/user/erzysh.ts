import type { MessageCommands } from "../../../../lib/types";
import { ErzyshAuth } from "../../../services/erzysh-auth";
import { Messages } from "../../../services/message-store";

export default {
  name: "erzysh",
  description:
    "Akses ringkasan akademik Erzysh langsung dari WhatsApp (wajib login akun Erzysh).",
  aliases: ["jadwal", "tugas", "kuliah"],
  category: ["chat", "group"],
  usage: "erzysh [overview|jadwal|tugas]",

  async execute(message, args, chat) {
    const session = await ErzyshAuth.requireSession(message, chat);
    if (!session) return;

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
        `${hubUrl}/api/wabot/academic?mode=${encodeURIComponent(mode)}&userId=${encodeURIComponent(session.userId)}`,
        {
          headers: {
            "x-ghost-secret": secret,
            "x-erzysh-user-id": session.userId,
            ...(session.sessionCookie ? { Cookie: session.sessionCookie } : {}),
          },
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

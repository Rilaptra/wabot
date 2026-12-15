import type { MessageCommands } from "../../../../lib/types";
import {
  ErzyshAuth,
  resolveMessageSenderIds,
} from "../../../services/erzysh-auth";
import { Messages } from "../../../services/message-store";

export default {
  name: "logout",
  description: "Keluar dari sesi akun Erzysh yang terhubung di WhatsApp ini.",
  aliases: ["signout", "keluar"],
  category: ["chat", "group"],
  usage: "logout",
  async execute(message, _args, chat) {
    const { candidates } = await resolveMessageSenderIds(message);
    const removed = await ErzyshAuth.logout(Array.from(candidates));

    await Messages.send(
      chat.id,
      {
        text: removed
          ? "👋 *Logout berhasil.* Sesi akun Erzysh kamu sudah dihapus dari Wabot."
          : "> _Kamu sedang tidak login ke akun Erzysh._",
      },
      true,
      { quoted: message },
    );
  },
} as MessageCommands;

import { BaileysEventMap } from "@whiskeysockets/baileys";
import { sock } from "../core/bot";
import { generateLog } from "../utils/logger";

export default async function credsUpdate(
  _params: BaileysEventMap["creds.update"],
) {
  sock.saveCreds();
  generateLog(
    { type: "info", eventName: "creds.update" },
    "Credentials updated.",
  );
}

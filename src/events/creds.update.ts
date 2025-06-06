import { BaileysEventMap } from "@whiskeysockets/baileys";
import { generateLog } from "../lib/utils";
import { sock } from "../lib/socket";

export default async function credsUpdate(
  _params: BaileysEventMap["creds.update"]
) {
  sock.saveCreds();
  generateLog(
    { type: "info", eventName: "creds.update" },
    "Credentials updated."
  );
}

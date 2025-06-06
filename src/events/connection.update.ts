import { Boom } from "@hapi/boom";
import { BaileysEventMap, DisconnectReason } from "@whiskeysockets/baileys";
import QRCode from "qrcode";
import { generateLog, sendDiscordWebhook } from "../lib/utils";
import { connectToWhatsApp, sock } from "../lib/socket";

export default async function connectionUpdate({
  connection,
  lastDisconnect,
  qr,
}: BaileysEventMap["connection.update"]) {
  if (qr) {
    const qrCode = await QRCode.toString(qr, {
      type: "terminal",
      small: true,
    });
    generateLog(
      { type: "info", eventName: "connection.update" },
      "QR Code:\n\n",
      qrCode,
      "\n\n"
    );
    if (
      process.env.PHONE_NUMBER &&
      !sock.user &&
      !sock.authState.creds.registered
    ) {
      const phoneNumber = process.env.PHONE_NUMBER;
      const code = await sock.requestPairingCode(phoneNumber);
      generateLog(
        { type: "info", eventName: "connection.update" },
        "Pairing code:",
        code
      );
      await sendDiscordWebhook({
        embeds: [
          {
            fields: [
              {
                name: "Pairing Code",
                value: `\`\`\`${code}\`\`\``,
              },
            ],
            color: 0xffff00,
            timestamp: new Date().toISOString(),
            footer: {
              text: "Erzy.sh WhatsApp Bot",
            },
          },
        ],
      });
    }
  }

  if (connection === "close") {
    const shouldReconnect =
      (lastDisconnect?.error as Boom)?.output?.statusCode !==
      DisconnectReason.loggedOut;
    if (shouldReconnect) {
      console.log("Reconnecting...");
      connectToWhatsApp().catch(console.error);
    } else {
      console.log("Connection closed. You are logged out.");
    }
  }
}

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
      "Scan this QR Code:\n",
      qrCode
    );
    if (
      process.env.PHONE_NUMBER &&
      !sock.user &&
      !sock.authState.creds.registered
    ) {
      try {
        const phoneNumber = process.env.PHONE_NUMBER;
        generateLog(
          { type: "info", eventName: "connection.update" },
          `Requesting pairing code for ${phoneNumber}...`
        );
        const code = await sock.requestPairingCode(phoneNumber);
        generateLog(
          { type: "info", eventName: "connection.update" },
          `Your Pairing code: ${code}`
        );
        await sendDiscordWebhook({
          embeds: [
            {
              fields: [{ name: "Pairing Code", value: code }],
              color: 0xffff00,
              timestamp: new Date().toISOString(),
              footer: { text: "WhatsApp Bot" },
            },
          ],
        });
      } catch (error) {
        generateLog(
          { type: "error", eventName: "connection.update" },
          "Failed to request pairing code:",
          error
        );
      }
    }
  }

  if (connection === "close") {
    const shouldReconnect =
      (lastDisconnect?.error as Boom)?.output?.statusCode !==
      DisconnectReason.loggedOut;

    generateLog(
      { type: "warn", eventName: "connection.update" },
      `Connection closed due to: ${lastDisconnect?.error}, reconnecting: ${shouldReconnect}`
    );

    if (shouldReconnect) {
      // Koneksi ulang akan di-handle oleh loop di index.ts jika koneksi awal gagal.
      // Jika koneksi terputus saat berjalan, kita coba sambungkan lagi dari sini.
      connectToWhatsApp();
    } else {
      generateLog(
        { type: "error", eventName: "connection.update" },
        "Connection closed. You are logged out and will not be reconnected."
      );
    }
  }

  if (connection === "open") {
    generateLog(
      { type: "success", eventName: "connection.update" },
      "Connection opened successfully."
    );
  }
}

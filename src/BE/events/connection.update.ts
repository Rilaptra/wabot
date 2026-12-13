import type { Boom } from "@hapi/boom";
import { type BaileysEventMap, DisconnectReason } from "@whiskeysockets/baileys";
import QRCode from "qrcode";
import { Server } from "../core/server";
import {
  sock,
  connectToWhatsApp,
  clearActiveAuthState,
  requestBotPairingCode,
} from "../core/bot";
import { Messages } from "../services/message-store";
import { generateLog } from "../utils/logger";

export default async function connectionUpdate({
  connection,
  lastDisconnect,
  qr,
}: BaileysEventMap["connection.update"]) {
  if (qr) {
    const [qrTerminal, qrDataUrl] = await Promise.all([
      QRCode.toString(qr, { type: "terminal", small: true }),
      QRCode.toDataURL(qr, { margin: 2, width: 320 }),
    ]);

    Server.updateBotState({ qr, qrDataUrl, connection: "connecting" });

    generateLog(
      { type: "info", eventName: "connection.update" },
      "Scan this QR Code (atau buka Dashboard Web):\n",
      qrTerminal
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
        const code = await requestBotPairingCode(phoneNumber, "SIPILDEV");
        generateLog(
          { type: "success", eventName: "connection.update" },
          `Your Pairing Code: ${code}`
        );
      } catch (error) {
        generateLog(
          { type: "error", eventName: "connection.update" },
          "Failed to request pairing code:",
          error
        );
      }
    }
  }

  if (connection) {
    Server.updateBotState({
      connection,
      ...(lastDisconnect ? { lastDisconnect } : {}),
    });
  }

  if (connection === "close") {
    sock.ready = false;
    const reason = (lastDisconnect?.error as Boom)?.output?.statusCode;
    const isReplaced = reason === DisconnectReason.connectionReplaced;
    const isLoggedOut = reason === DisconnectReason.loggedOut;
    const shouldReconnect = !isLoggedOut && !isReplaced;

    generateLog(
      { type: "warn", eventName: "connection.update" },
      `Connection closed (reason: ${reason ?? "unknown"}), reconnecting: ${shouldReconnect}`
    );

    if (isReplaced) {
      generateLog(
        { type: "warn", eventName: "connection.update" },
        "Session replaced by another device (440 connectionReplaced). Stopping without reconnect to prevent conflict."
      );
      Server.updateBotState({
        connection: "close",
        qr: undefined,
        qrDataUrl: undefined,
        pairingCode: undefined,
      });
      if (process.env.ERZYSH_HUB_URL) {
        process.exit(0);
      }
      return;
    }

    if (reason === 405) {
      generateLog(
        { type: "warn", eventName: "connection.update" },
        "Connection failure 405: clearing SQLite auth state..."
      );
      clearActiveAuthState();
    }

    if (shouldReconnect) {
      await Bun.sleep(2000);
      connectToWhatsApp().catch((err) =>
        generateLog(
          { type: "error", eventName: "connection.update" },
          "Reconnect failed:",
          err
        )
      );
    } else {
      generateLog(
        { type: "error", eventName: "connection.update" },
        "Logged out from WhatsApp. Clearing SQLite auth state & messages..."
      );
      clearActiveAuthState();
      Messages.clearAll();
      Server.updateBotState({
        connection: "close",
        qr: undefined,
        qrDataUrl: undefined,
        pairingCode: undefined,
        user: undefined,
      });
    }
  }

  if (connection === "open") {
    sock.ready = true;
    Server.updateBotState({
      connection: "open",
      qr: undefined,
      qrDataUrl: undefined,
      pairingCode: undefined,
      user: sock.user
        ? { id: sock.user.id, name: sock.user.name }
        : undefined,
    });
    generateLog(
      { type: "success", eventName: "connection.update" },
      `Connection opened successfully as ${sock.user?.name || sock.user?.id || "WhatsApp Bot"}.`
    );
  }
}

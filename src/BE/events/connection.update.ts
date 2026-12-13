import type { Boom } from "@hapi/boom";
import {
  type BaileysEventMap,
  DisconnectReason,
} from "@whiskeysockets/baileys";
import QRCode from "qrcode";
import { rmSync } from "node:fs";
import { Server } from "../core/server";
import { sock, connectToWhatsApp } from "../core/bot";
import { generateLog, progressBar } from "../utils/logger";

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
      qrCode,
    );
    if (
      process.env.PHONE_NUMBER &&
      !sock.user &&
      !sock.authState.creds.registered
    ) {
      generateLog(
        { type: "info", eventName: "connection.update" },
        "New session detected. clearing messages data...",
      );
      progressBar(0, 1, Date.now(), { title: "Clearing messages data..." });
      await Bun.write("./messages.json", "[]");
      progressBar(1, 1, Date.now(), { title: "Clearing messages data..." });
      generateLog(
        { type: "info", eventName: "connection.update" },
        "Messages data cleared.",
      );
      try {
        const phoneNumber = process.env.PHONE_NUMBER;
        generateLog(
          { type: "info", eventName: "connection.update" },
          `Requesting pairing code for ${phoneNumber}...`,
        );
        const code = await sock.requestPairingCode(phoneNumber, "SIPILDEV");
        generateLog(
          { type: "info", eventName: "connection.update" },
          `Your Pairing code: ${code}`,
        );
      } catch (error) {
        generateLog(
          { type: "error", eventName: "connection.update" },
          "Failed to request pairing code:",
          error,
        );
      }
    }
  }

  if (connection) {
    Server.botState = { ...Server.botState, connection };
  }
  if (lastDisconnect) {
    Server.botState = { ...Server.botState, lastDisconnect };
  }

  if (connection === "close") {
    const reason = (lastDisconnect?.error as Boom)?.output?.statusCode;
    const shouldReconnect = reason !== DisconnectReason.loggedOut;
    generateLog(
      { type: "warn", eventName: "connection.update" },
      "Connection closed. Reason:",
      reason,
    );

    generateLog(
      { type: "warn", eventName: "connection.update" },
      `Connection closed due to: ${lastDisconnect?.error}, reconnecting: ${shouldReconnect}`,
    );

    if (reason === 405) {
      generateLog(
        { type: "warn", eventName: "connection.update" },
        "Deleting baileys_auth_session...",
      );
      rmSync("./baileys_auth_session", { recursive: true, force: true });
    }

    if (shouldReconnect) {
      connectToWhatsApp();
    } else {
      generateLog(
        { type: "error", eventName: "connection.update" },
        "Connection closed. You are logged out and will not be reconnected.",
        "Clearing credentials and messages...",
      );
      progressBar(0, 2, Date.now(), { title: "Clearing credentials..." });
      rmSync("./baileys_auth_session", { recursive: true, force: true });
      progressBar(1, 2, Date.now(), { title: "Clearing messages..." });
      await Bun.write("./messages.json", "[]");
      progressBar(2, 2, Date.now(), { title: "Clearing messages..." });
      generateLog({ type: "success", eventName: "connection.update" }, "Done.");
    }
  }

  if (connection === "open") {
    generateLog(
      { type: "success", eventName: "connection.update" },
      "Connection opened successfully.",
    );
    sock.ready = true;
  }
}

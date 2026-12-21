import type { Boom } from "@hapi/boom";
import {
  type BaileysEventMap,
  DisconnectReason,
} from "@whiskeysockets/baileys";
import QRCode from "qrcode";
import { Server } from "../core/server";
import {
  sock,
  connectToWhatsApp,
  clearActiveAuthState,
  requestBotPairingCode,
} from "../core/bot";
import { Messages } from "../services/message-store";
import { RestartNotifier } from "../services/restart-notifier";
import { generateLog } from "../utils/logger";

const MAX_RECONNECT_ATTEMPTS = 10;
const MAX_CONSECUTIVE_405 = 3;
const BASE_BACKOFF_MS = 3_000;
const MAX_BACKOFF_MS = 120_000;

let reconnectAttempts = 0;
let consecutive405 = 0;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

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
      qrTerminal,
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
          `Requesting pairing code for ${phoneNumber}...`,
        );
        const code = await requestBotPairingCode(phoneNumber, "SIPILDEV");
        generateLog(
          { type: "success", eventName: "connection.update" },
          `Your Pairing Code: ${code}`,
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
    const isForbidden = reason === DisconnectReason.forbidden;
    const shouldReconnect = !isLoggedOut && !isReplaced && !isForbidden;

    generateLog(
      { type: "warn", eventName: "connection.update" },
      `Connection closed (reason: ${reason ?? "unknown"}), reconnecting: ${shouldReconnect}`,
    );

    if (isReplaced) {
      generateLog(
        { type: "warn", eventName: "connection.update" },
        "Session replaced by another device (440 connectionReplaced). Stopping without reconnect to prevent conflict.",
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

    if (isForbidden) {
      generateLog(
        { type: "error", eventName: "connection.update" },
        "Connection rejected with 403 Forbidden (potential account restriction/ban). Stopping auto-reconnect.",
      );
      Server.updateBotState({ connection: "close" });
      return;
    }

    if (reason === 405) {
      consecutive405++;
      if (consecutive405 >= MAX_CONSECUTIVE_405) {
        generateLog(
          { type: "error", eventName: "connection.update" },
          `Connection failure 405 occurred ${consecutive405}x consecutively. Clearing SQLite auth state and stopping auto-reconnect (manual re-login/QR required).`,
        );
        clearActiveAuthState();
        Server.updateBotState({
          connection: "close",
          qr: undefined,
          qrDataUrl: undefined,
          pairingCode: undefined,
          user: undefined,
        });
        return;
      }
      generateLog(
        { type: "warn", eventName: "connection.update" },
        `Connection failure 405 (${consecutive405}/${MAX_CONSECUTIVE_405}); backing off before retry...`,
      );
    } else {
      consecutive405 = 0;
    }

    if (shouldReconnect) {
      if (reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) {
        generateLog(
          { type: "error", eventName: "connection.update" },
          `Reached max reconnect attempts (${MAX_RECONNECT_ATTEMPTS}). Stopping auto-reconnect to protect account.`,
        );
        Server.updateBotState({ connection: "close" });
        return;
      }

      const delayMs =
        Math.min(BASE_BACKOFF_MS * 2 ** reconnectAttempts, MAX_BACKOFF_MS) +
        Math.floor(Math.random() * 1500);
      reconnectAttempts++;

      generateLog(
        { type: "info", eventName: "connection.update" },
        `Scheduling reconnect attempt ${reconnectAttempts}/${MAX_RECONNECT_ATTEMPTS} in ${Math.round(delayMs / 1000)}s...`,
      );

      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
      }
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        connectToWhatsApp().catch((err) =>
          generateLog(
            { type: "error", eventName: "connection.update" },
            "Reconnect failed:",
            err,
          ),
        );
      }, delayMs);
    } else {
      generateLog(
        { type: "error", eventName: "connection.update" },
        "Logged out from WhatsApp. Clearing SQLite auth state & messages...",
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
    reconnectAttempts = 0;
    consecutive405 = 0;
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    sock.ready = true;
    Server.updateBotState({
      connection: "open",
      qr: undefined,
      qrDataUrl: undefined,
      pairingCode: undefined,
      user: sock.user ? { id: sock.user.id, name: sock.user.name } : undefined,
    });
    generateLog(
      { type: "success", eventName: "connection.update" },
      `Connection opened successfully as ${sock.user?.name || sock.user?.id || "WhatsApp Bot"}.`,
    );
    void RestartNotifier.flushOnOpen();
  }
}

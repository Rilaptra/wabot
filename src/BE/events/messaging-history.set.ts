import { BaileysEventMap } from "@whiskeysockets/baileys";
import { generateLog, progressBar } from "../utils/logger.js";

const syncState = {
  startTime: 0,
};

export default async function messagingHistorySet({
  progress,
  messages,
}: BaileysEventMap["messaging-history.set"]) {
  const currentProgress = progress || 0;

  if (
    (currentProgress > 0 || messages.length > 0) &&
    syncState.startTime === 0
  ) {
    syncState.startTime = Date.now();
  }

  if (syncState.startTime > 0) {
    progressBar(currentProgress, 100, syncState.startTime, {
      title: "Synchronizing",
    });
  }

  if (currentProgress >= 100) {
    setTimeout(() => {
      generateLog({ type: "success" }, "Synchronization completed!");
    }, 100);
    syncState.startTime = 0;
  }
}

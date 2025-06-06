import { BaileysEventMap } from "@whiskeysockets/baileys";
type BaileysEventMapKeys = keyof BaileysEventMap;

export const baileysEvents: BaileysEventMapKeys[] = [
  "connection.update",
  "creds.update",
  "messaging-history.set",
  "chats.upsert",
  "chats.update",
  "chats.phoneNumberShare",
  "chats.delete",
  "presence.update",
  "contacts.upsert",
  "contacts.update",
  "messages.delete",
  "messages.update",
  "messages.media-update",
  "messages.upsert",
  "messages.reaction",
  "message-receipt.update",
  "groups.upsert",
  "groups.update",
  "group-participants.update",
  "group.join-request",
  "blocklist.set",
  "blocklist.update",
  "call",
  "labels.edit",
  "labels.association",
];

export const BOT_CONFIG = {
  prefix: ["."],
  admins: ["6289683094141", "628895907538"],
};

export const MESSAGE_QUEUE = [];

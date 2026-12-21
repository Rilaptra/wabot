import type {
  ConnectionState,
  WAMessage,
  WASocket,
} from "@whiskeysockets/baileys";
import type { ChalkInstance } from "chalk";

export type BaileysSocket = WASocket & {
  saveCreds: () => Promise<void>;
  commands: Map<string, MessageCommands>;
  ready: boolean;
  requestPairingCode: (
    phoneNumber: string,
    custom_pairing_code?: string,
  ) => Promise<string>;
};

export type CallableWithSingleStringArg = {
  [K in keyof ChalkInstance]: ChalkInstance[K] extends (
    text: string,
    ...rest: string[]
  ) => unknown
    ? K
    : never;
}[keyof ChalkInstance];

export interface BotState extends Partial<ConnectionState> {
  connection: "open" | "close" | "connecting";
  lastDisconnect?: {
    error: Error | undefined;
    date: Date;
  };
  qr?: string;
  qrDataUrl?: string;
  pairingCode?: string;
  user?: {
    id: string;
    name?: string;
  };
}

export interface LogEntry {
  id: number;
  timestamp: string;
  type: "info" | "error" | "warn" | "success" | "debug";
  source: string;
  message: string;
}

export interface DiscordEmbed {
  title?: string;
  description?: string;
  url?: string;
  timestamp?: string;
  color?: number;
  footer?: {
    text: string;
    icon_url?: string;
  };
  image?: {
    url: string;
  };
  thumbnail?: {
    url: string;
  };
  author?: {
    name: string;
    url?: string;
    icon_url?: string;
  };
  fields?: Array<{
    name: string;
    value: string;
    inline?: boolean;
  }>;
}

export interface Chat {
  id: string;
  isGroup?: boolean;
  isUser?: boolean;
  isBroadcast?: boolean;
  isStatus: boolean;
  isAdmin?: boolean;
}

export interface CommandOptionHelp {
  flag: string;
  desc: string;
}

export interface MessageCommands {
  name: string;
  description: string;
  usage?: string;
  options?: CommandOptionHelp[];
  examples?: string[];
  notes?: string[];
  isAdminCommand?: boolean;
  category?: ["group" | "chat", ("group" | "chat")?];
  aliases?: string[];
  execute: (
    message: WAMessage,
    args: string[],
    chat: Chat,
    messages: WAMessage[],
  ) => Promise<void>;
}

export interface Quote {
  quote: string;
  author: string;
}

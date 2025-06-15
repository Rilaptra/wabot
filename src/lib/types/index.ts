import type { Request, Response } from "express";
import type { ConnectionState } from "@whiskeysockets/baileys";
import { ChalkInstance } from "chalk";
import { proto, WASocket } from "@whiskeysockets/baileys"; // Added from interfaces.ts

export type BaileysSocket = WASocket & {
  saveCreds: () => Promise<void>;
  commands: Map<string, MessageCommands>;
  ready: boolean;
  requestPairingCode: (
    phoneNumber: string,
    custom_pairing_code?: string
  ) => Promise<string>;
};

export type CallableWithSingleStringArg = {
  [K in keyof ChalkInstance]: ChalkInstance[K] extends (
    text: string,
    ...rest: string[]
  ) => any
    ? K
    : never;
}[keyof ChalkInstance];

// Tipe untuk state koneksi bot yang akan kita track
export interface BotState extends ConnectionState {
  connection: "open" | "close" | "connecting";
  lastDisconnect?: {
    error: Error | undefined;
    date: Date;
  };
  qr?: string;
}

// Konteks yang akan di-pass ke setiap handler API
export interface ApiContext {
  params: Record<string, string>;
  query: Record<string, any>;
}

// Tipe untuk fungsi handler di setiap file route.ts
export type ApiHandler = (
  req: Request,
  res: Response,
  context: ApiContext
) => Promise<void | Response<any, Record<string, any>>> | void;

// Tipe untuk modul route yang diekspor dari file route.ts
export interface RouteModule {
  GET?: ApiHandler;
  POST?: ApiHandler;
  PUT?: ApiHandler;
  DELETE?: ApiHandler;
  PATCH?: ApiHandler;
}

// Tipe untuk payload response JSON standar kita
export interface JsonResponsePayload {
  success: boolean;
  data?: any;
  message?: string;
  error?: any;
}

// From interfaces.ts
export interface DiscordEmbed {
  title?: string;
  description?: string;
  url?: string;
  timestamp?: string; // ISO 8601 timestamp string
  color?: number; // Decimal color code (e.g., 0xRRGGBB)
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
}

export interface MessageCommands {
  name: string;
  description: string;
  usage?: string;
  isAdminCommand?: boolean;
  category?: ["group" | "chat", ("group" | "chat")?];
  aliases?: string[];
  execute: (
    message: proto.IWebMessageInfo,
    args: string[],
    chat: Chat,
    messages: proto.IWebMessageInfo[]
  ) => Promise<void>;
}

export interface QuoteResponse {
  content: string;
  author: string;
}

export interface Quote {
  quote: string;
  author: string;
}

/**
 * Interface untuk "remote control" stream.
 */
export interface Streamer {
  /**
   * Mengirim data ke client melalui stream.
   * @param eventName - Nama event kustom (e.g., 'qr', 'status', 'error').
   * @param data - Data yang akan dikirim, bisa berupa objek atau string.
   */
  send: (eventName: string, data: object | string) => void;
  /**
   * Menutup koneksi stream.
   * @param message - Pesan terakhir sebelum stream ditutup (opsional).
   */
  close: (message?: string) => void;
}

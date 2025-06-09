import { proto } from "@whiskeysockets/baileys";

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

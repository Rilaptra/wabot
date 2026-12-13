import type { Request, Response } from "express";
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
  ) => any
    ? K
    : never;
}[keyof ChalkInstance];

export interface BotState extends ConnectionState {
  connection: "open" | "close" | "connecting";
  lastDisconnect?: {
    error: Error | undefined;
    date: Date;
  };
  qr?: string;
}

export interface ApiContext {
  params: Record<string, string>;
  query: Record<string, any>;
}

export type ApiHandler = (
  req: Request,
  res: Response,
  context: ApiContext,
) => Promise<void | Response<any, Record<string, any>>> | void;

export interface RouteModule {
  GET?: ApiHandler;
  POST?: ApiHandler;
  PUT?: ApiHandler;
  DELETE?: ApiHandler;
  PATCH?: ApiHandler;
}

export interface JsonResponsePayload {
  success: boolean;
  data?: any;
  message?: string;
  error?: any;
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
}

export interface MessageCommands {
  name: string;
  description: string;
  usage?: string;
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

export interface QuoteResponse {
  content: string;
  author: string;
}

export interface Quote {
  quote: string;
  author: string;
}

export interface Streamer {
  send: (eventName: string, data: object | string) => void;
  close: (message?: string) => void;
}

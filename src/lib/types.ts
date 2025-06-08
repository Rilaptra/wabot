import type { Request, Response } from "express";
import type { ConnectionState } from "@whiskeysockets/baileys";
import { ChalkInstance } from "chalk";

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

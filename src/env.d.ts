import type { BaileysSocket } from "./lib/types";

declare global {
  namespace Express {
    export interface Request {
      bot?: BaileysSocket;
    }
  }
  namespace NodeJS {
    export interface ProcessEnv {
      PHONE_NUMBER?: string;
      DISCORD_WEBHOOK_URL?: string;
    }
  }
}

export {};

import { Server } from "./lib/server";
import { BaileysSocket } from "./socket";

declare global {
  namespace Express {
    // Menambahkan properti 'bot' ke dalam interface Request Express
    export interface Request {
      bot?: BaileysSocket;
      // Kamu bisa tambahkan properti lain di sini jika dibutuhkan di masa depan,
      // misalnya koneksi database: db?: MyDbConnection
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

// src/lib/server.ts (Versi Perbaikan Final)

import express, { Express, Request, Response, NextFunction } from "express";
import http from "http";
import helmet from "helmet";
import { BotState } from "./types";
import { registerApiRoutes } from "./api-handler";
import { JsonResponse } from "./api-utils";
import { config } from "./config";
import { BaileysSocket } from "../socket";
import { generateLog } from "./utils";
import chalk from "chalk";
import pageRouter from "./page-router"; // <-- 1. IMPORT ROUTER HALAMAN

export class Server {
  public readonly app: Express;
  private httpServer: http.Server;
  public static botInstance?: BaileysSocket;
  public static botState: BotState;
  static isReady: boolean = false;

  constructor(botState?: BotState) {
    this.app = express();
    this.httpServer = http.createServer(this.app);
    Server.botState = botState || { connection: "close" };
    this.initializeMiddlewares();
  }

  private initializeMiddlewares(): void {
    this.app.use(helmet());
    this.app.use(express.json());
    this.app.use(express.urlencoded({ extended: true }));

    this.app.use((req: Request, res: Response, next: NextFunction) => {
      req.bot = Server.botInstance;
      next();
    });
  }

  public async start(): Promise<void> {
    generateLog({ type: "info", system: "Server" }, "Memulai server...");

    // --- URUTAN REGISTRASI ROUTE YANG BENAR ---

    // 2. Daftarkan folder 'public' untuk file statis (CSS, JS, gambar)
    this.app.use("/public", express.static("public"));

    // 3. Daftarkan rute untuk status
    this.app.get("/status", (req, res) => {
      JsonResponse(res, 200, {
        success: true,
        data: Server.getStatus(),
      });
    });

    // 4. Daftarkan rute halaman React kita
    this.app.use("/", pageRouter);

    // 5. Daftarkan rute API
    await registerApiRoutes(this.app);

    // 6. Handler 404 (Not Found) HARUS MENJADI YANG TERAKHIR
    this.app.use((req, res, next) => {
      JsonResponse(res, 404, {
        success: false,
        message: `Endpoint tidak ditemukan: ${req.method} ${req.path}`,
      });
    });

    const port = process.env.PORT || config.port || 3000;
    this.httpServer.listen(port, () => {
      Server.isReady = true;
      generateLog(
        { type: "info", system: "Server" },
        `Siap dan berjalan di ${chalk.yellow.bold(`http://localhost:${port}`)}`
      );
      generateLog(
        { type: "info", system: "Server" },
        `Bot instance ${Server.botInstance ? "telah" : "belum"} terhubung.`
      );
    });
  }

  // ... sisa method di class Server tidak perlu diubah
  public updateBotState(newState: Partial<BotState>): void {
    Server.botState = { ...Server.botState, ...newState };
    generateLog(
      { type: "info", system: "Server" },
      `Status bot diupdate -> connection: ${Server.botState.connection}, qr: ${
        Server.botState.qr ? "tersedia" : "tidak"
      }`
    );
  }

  public static getStatus() {
    return {
      serverReady: Server.isReady,
      botState: Server.botState,
    };
  }

  public stop(): Promise<void> {
    return new Promise((resolve, reject) => {
      if (this.httpServer.listening) {
        generateLog(
          { type: "info", system: "Server" },
          "Menghentikan server..."
        );
        this.httpServer.close((err) => {
          if (err) {
            console.error("❌ Error saat menghentikan server:", err);
            return reject(err);
          }
          Server.isReady = false;
          generateLog(
            { type: "info", system: "Server" },
            "Berhasil dihentikan."
          );
          resolve();
        });
      } else {
        resolve();
      }
    });
  }
}

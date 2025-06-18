import express, { Express, Request, Response, NextFunction } from "express";
import http from "http";
import helmet from "helmet";
import { BotState, BaileysSocket } from "../../lib/types";
import { registerApiRoutes } from "./routes.js";
import { JsonResponse } from "../../lib/api-helpers.js";
import { config } from "./config.js";
import { generateLog } from "../utils/logger.js";
import chalk from "chalk";

export class Server {
  public readonly app: Express;
  private httpServer: http.Server;
  public static botInstance?: BaileysSocket;
  public static botState: BotState;
  static isReady: boolean = false;

  constructor(botState?: BotState) {
    this.app = express();
    this.httpServer = http.createServer(this.app);
    Server.botState = botState || { connection: "close" }; // Default state

    this.initializeMiddlewares();
  }

  private initializeMiddlewares(): void {
    this.app.use(helmet()); // Middleware keamanan dasar
    this.app.use(express.json());
    this.app.use(express.urlencoded({ extended: true }));

    // Middleware custom untuk menyisipkan instance bot ke setiap request
    this.app.use((req: Request, res: Response, next: NextFunction) => {
      req.bot = Server.botInstance;
      next();
    });
  }

  public async start(): Promise<void> {
    generateLog({ type: "info", system: "Server" }, "Memulai server...");
    await registerApiRoutes(this.app);

    // Endpoint khusus untuk status server dan bot
    this.app.get("/status", (req, res) => {
      JsonResponse(res, 200, {
        success: true,
        data: Server.getStatus(),
      });
    });

    // Middleware untuk menangani route yang tidak ditemukan (404)
    this.app.use((req, res, next) => {
      JsonResponse(res, 404, {
        success: false,
        message: `Endpoint tidak ditemukan: ${req.method} ${req.path}`,
      });
    });

    const port = config.port || 3000;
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

  // Method untuk mengupdate state bot dari luar class
  public updateBotState(newState: Partial<BotState>): void {
    Server.botState = { ...Server.botState, ...newState };
    generateLog(
      { type: "info", system: "Server" },
      `Status bot diupdate -> connection: ${Server.botState.connection}, qr: ${
        Server.botState.qr ? "tersedia" : "tidak"
      }`
    );
  }

  // Fungsi getter untuk mendapatkan status terkini
  public static getStatus() {
    return {
      serverReady: Server.isReady,
      botState: Server.botState,
    };
  }

  // Method untuk graceful shutdown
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

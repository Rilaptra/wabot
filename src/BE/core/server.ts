import type { ServerWebSocket } from "bun";
import crypto from "node:crypto";
import path from "node:path";
import chalk from "chalk";
import pkg from "../../../package.json";
import type { BaileysSocket, BotState, LogEntry } from "../../lib/types";
import { config, updateConfig } from "./config";
import {
  connectToWhatsApp,
  logoutBot,
  requestBotPairingCode,
  restartBot,
} from "./bot";
import { generateLog, getRecentLogs, onLog } from "../utils/logger";
import { getCommandStats, getDbStats } from "../services/database";
import { getPoolStatus } from "../services/gemini-router";
import {
  getMessageMedia,
  listChats,
  readChatMessages,
  searchMessages,
} from "../services/chat-query";
import { Messages } from "../services/message-store";
import { flushRemoteAuthState, getAuthSyncStatus } from "./auth-sync";
import { getAutoUpdaterStatus } from "./auto-updater";
import { applyEnvChanges, getEnvOverview } from "./env-store";

const DASHBOARD_HTML_PATH = path.resolve(
  import.meta.dir,
  "../../FE/dashboard.html",
);

const SECURITY_HEADERS: Record<string, string> = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "SAMEORIGIN",
  "Referrer-Policy": "no-referrer",
  "X-XSS-Protection": "0",
};

function safeSecretEqual(provided: string, expected: string): boolean {
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function isAllowedWsOrigin(originHeader: string | null): boolean {
  if (!originHeader) return true; // Non-browser clients (Ghost Agent, CLI) omit Origin
  try {
    const parsed = new URL(originHeader);
    const host = parsed.hostname.toLowerCase();
    return (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "::1" ||
      host === "[::1]"
    );
  } catch {
    return false;
  }
}

function json(data: unknown, status = 200): Response {
  return Response.json(data, {
    status,
    headers: SECURITY_HEADERS,
  });
}

export class Server {
  private bunServer: ReturnType<typeof Bun.serve> | null = null;
  private unsubscribeLog: (() => void) | null = null;
  private metricsTimer: ReturnType<typeof setInterval> | null = null;

  public static readonly startedAt = Date.now();
  public static botInstance?: BaileysSocket;
  public static botState: BotState = { connection: "close" };
  public static isReady = false;
  private static wsClients = new Set<ServerWebSocket<unknown>>();

  constructor(botState?: BotState) {
    if (botState) {
      Server.botState = botState;
    }
  }

  public static broadcast(event: string, data: unknown): void {
    const payload = JSON.stringify({ event, data });
    for (const ws of Server.wsClients) {
      try {
        ws.send(payload);
      } catch {
        Server.wsClients.delete(ws);
      }
    }
  }

  public static updateBotState(newState: Partial<BotState>): void {
    Server.botState = { ...Server.botState, ...newState };
    Server.broadcast("status", Server.getStatus());
  }

  public static getCommandList() {
    const commands = Server.botInstance?.commands;
    if (!commands) return [];

    const statsMap = new Map(
      getCommandStats().map((s) => [
        s.command,
        { count: s.count, lastUsed: s.last_used },
      ]),
    );
    const seen = new Set<string>();
    const list: Array<{
      name: string;
      description: string;
      usage: string;
      aliases: string[];
      category: string[];
      isAdmin: boolean;
      count: number;
      lastUsed: number | null;
    }> = [];

    for (const cmd of commands.values()) {
      if (seen.has(cmd.name)) continue;
      seen.add(cmd.name);
      const st = statsMap.get(cmd.name);
      list.push({
        name: cmd.name,
        description: cmd.description,
        usage: cmd.usage || cmd.name,
        aliases: cmd.aliases || [],
        category: (cmd.category || ["chat"]).filter(Boolean) as string[],
        isAdmin: Boolean(cmd.isAdminCommand),
        count: st?.count ?? 0,
        lastUsed: st?.lastUsed ?? null,
      });
    }

    return list.sort((a, b) => a.name.localeCompare(b.name));
  }

  public static getStatus() {
    const mem = process.memoryUsage();
    const db = getDbStats();
    const uniqueCommands = new Set(
      Array.from(Server.botInstance?.commands?.values() || []).map(
        (c) => c.name,
      ),
    ).size;

    return {
      serverReady: Server.isReady,
      appVersion: pkg.version,
      uptimeMs: Date.now() - Server.startedAt,
      bunVersion: Bun.version,
      platform: `${process.platform} ${process.arch}`,
      memory: {
        rssMb: Number((mem.rss / 1024 / 1024).toFixed(1)),
        heapUsedMb: Number((mem.heapUsed / 1024 / 1024).toFixed(1)),
      },
      db,
      commandsLoaded: uniqueCommands,
      authSync: getAuthSyncStatus(),
      autoUpdater: getAutoUpdaterStatus(),
      botState: {
        connection: Server.botState.connection,
        qrDataUrl: Server.botState.qrDataUrl,
        pairingCode: Server.botState.pairingCode,
        user: Server.botState.user,
        lastDisconnectReason: Server.botState.lastDisconnect?.error?.message,
      },
    };
  }

  public async start(): Promise<void> {
    const port = Number(process.env.PORT) || config.port || 3000;

    this.unsubscribeLog = onLog((entry: LogEntry) => {
      Server.broadcast("log", entry);
    });

    const hostname = process.env.HOST?.trim() || "127.0.0.1";

    this.bunServer = Bun.serve({
      hostname,
      port,
      fetch: async (req, server) => {
        const url = new URL(req.url);
        const { pathname } = url;
        const apiSecret = process.env.WABOT_API_SECRET?.trim();

        if (pathname === "/ws") {
          if (!isAllowedWsOrigin(req.headers.get("origin"))) {
            return new Response("Forbidden origin", { status: 403 });
          }
          if (apiSecret) {
            const authHeader = req.headers.get("authorization") || "";
            const altHeader = req.headers.get("x-wabot-secret") || "";
            const queryToken = url.searchParams.get("token") || "";
            const provided = authHeader.startsWith("Bearer ")
              ? authHeader.slice(7).trim()
              : (altHeader || queryToken).trim();
            if (!safeSecretEqual(provided, apiSecret)) {
              return new Response("Unauthorized", { status: 401 });
            }
          }
          if (server.upgrade(req, { data: undefined })) return undefined;
          return new Response("WebSocket upgrade failed", { status: 400 });
        }

        // Dashboard UI
        if (pathname === "/" && req.method === "GET") {
          const htmlFile = Bun.file(DASHBOARD_HTML_PATH);
          if (await htmlFile.exists()) {
            return new Response(htmlFile, {
              headers: {
                "Content-Type": "text/html; charset=utf-8",
                ...SECURITY_HEADERS,
              },
            });
          }
          return new Response("Dashboard file not found", { status: 404 });
        }

        // Lightweight healthcheck for Ghost Agent watchdog (always unauthenticated)
        if (pathname === "/api/health" && req.method === "GET") {
          const sync = getAuthSyncStatus();
          return json({
            ok: true,
            appVersion: pkg.version,
            serverReady: Server.isReady,
            connection: Server.botState.connection,
            ready: Server.botState.connection === "open",
            epoch: sync.epoch,
            fencedOut: sync.fencedOut,
            uptimeMs: Date.now() - Server.startedAt,
          });
        }

        // Optional Bearer auth when WABOT_API_SECRET is configured (covers /api/* and /status)
        if (
          apiSecret &&
          (pathname.startsWith("/api/") || pathname === "/status")
        ) {
          const authHeader = req.headers.get("authorization") || "";
          const altHeader = req.headers.get("x-wabot-secret") || "";
          const provided = authHeader.startsWith("Bearer ")
            ? authHeader.slice(7).trim()
            : altHeader.trim();
          if (!safeSecretEqual(provided, apiSecret)) {
            return json({ success: false, message: "Unauthorized" }, 401);
          }
        }

        // Force flush encrypted auth state to Erzysh Hub (used before graceful handoff)
        if (pathname === "/api/auth/flush" && req.method === "POST") {
          const ok = await flushRemoteAuthState("manual");
          return json({
            success: ok,
            data: getAuthSyncStatus(),
          });
        }

        // Status endpoints
        if (
          (pathname === "/status" || pathname === "/api/status") &&
          req.method === "GET"
        ) {
          return json({
            success: true,
            data: { ...Server.getStatus(), aiPool: getPoolStatus() },
          });
        }

        if (pathname === "/api/commands" && req.method === "GET") {
          return json({ success: true, data: Server.getCommandList() });
        }

        if (pathname === "/api/logs" && req.method === "GET") {
          return json({ success: true, data: getRecentLogs() });
        }

        if (pathname === "/api/env" && req.method === "GET") {
          return json({ success: true, data: getEnvOverview() });
        }

        if (pathname === "/api/env" && req.method === "PUT") {
          try {
            const body = (await req.json()) as {
              set?: Record<string, string>;
              unset?: string[];
            };
            const result = await applyEnvChanges({
              set: body.set,
              unset: body.unset,
            });
            return json({
              success: true,
              data: {
                ...result,
                entries: getEnvOverview(),
              },
            });
          } catch (error) {
            return json(
              {
                success: false,
                message:
                  error instanceof Error
                    ? error.message
                    : "Invalid env payload",
              },
              400,
            );
          }
        }

        if (pathname === "/api/config" && req.method === "GET") {
          return json({ success: true, data: config });
        }

        if (pathname === "/api/config" && req.method === "PUT") {
          try {
            const body = (await req.json()) as Record<string, unknown>;
            const updated = await updateConfig({
              prefix: Array.isArray(body.prefix)
                ? (body.prefix as string[])
                : undefined,
              admins: Array.isArray(body.admins)
                ? (body.admins as string[])
                : undefined,
              stickerPack:
                typeof body.stickerPack === "string"
                  ? body.stickerPack
                  : undefined,
              stickerAuthor:
                typeof body.stickerAuthor === "string"
                  ? body.stickerAuthor
                  : undefined,
            });
            return json({ success: true, data: updated });
          } catch (error) {
            return json(
              {
                success: false,
                message:
                  error instanceof Error ? error.message : "Invalid payload",
              },
              400,
            );
          }
        }

        if (pathname === "/api/bot/login" && req.method === "POST") {
          if (Server.botState.connection === "open") {
            return json({
              success: true,
              message: "Bot sudah terhubung.",
              data: Server.getStatus(),
            });
          }
          connectToWhatsApp().catch((err) =>
            generateLog(
              { type: "error", system: "Server" },
              "Login error:",
              err,
            ),
          );
          return json(
            {
              success: true,
              message: "Proses koneksi bot dimulai.",
            },
            202,
          );
        }

        if (pathname === "/api/bot/pairing" && req.method === "POST") {
          try {
            const body = (await req.json()) as { phoneNumber?: string };
            if (!body.phoneNumber) {
              return json(
                { success: false, message: "phoneNumber wajib diisi." },
                400,
              );
            }
            const code = await requestBotPairingCode(body.phoneNumber);
            return json({ success: true, data: { pairingCode: code } });
          } catch (error) {
            return json(
              {
                success: false,
                message:
                  error instanceof Error
                    ? error.message
                    : "Gagal meminta pairing code.",
              },
              500,
            );
          }
        }

        if (pathname === "/api/bot/restart" && req.method === "POST") {
          restartBot().catch((err) =>
            generateLog(
              { type: "error", system: "Server" },
              "Restart error:",
              err,
            ),
          );
          return json(
            { success: true, message: "Bot sedang direstart..." },
            202,
          );
        }

        if (pathname === "/api/bot/logout" && req.method === "POST") {
          await logoutBot();
          return json({
            success: true,
            message: "Berhasil logout dan menghapus sesi SQLite.",
          });
        }

        if (pathname === "/api/bot/send" && req.method === "POST") {
          try {
            const body = (await req.json()) as { to?: string; text?: string };
            if (!body.to || !body.text) {
              return json(
                {
                  success: false,
                  message: "Field 'to' dan 'text' wajib diisi.",
                },
                400,
              );
            }
            if (Server.botState.connection !== "open") {
              return json(
                { success: false, message: "Bot belum terhubung ke WhatsApp." },
                503,
              );
            }
            const rawTo = body.to.trim();
            const jid = rawTo.includes("@")
              ? rawTo
              : `${rawTo.replace(/\D/g, "")}@s.whatsapp.net`;

            await Messages.send(jid, { text: body.text });
            return json({
              success: true,
              message: `Pesan terkirim ke ${jid}`,
            });
          } catch (error) {
            return json(
              {
                success: false,
                message:
                  error instanceof Error
                    ? error.message
                    : "Gagal mengirim pesan",
              },
              500,
            );
          }
        }

        if (pathname === "/api/bot/chats" && req.method === "POST") {
          try {
            const body = (await req.json().catch(() => ({}))) as {
              query?: string;
              limit?: number;
            };
            const data = await listChats(body);
            return json({ success: true, data });
          } catch (error) {
            return json(
              {
                success: false,
                message:
                  error instanceof Error
                    ? error.message
                    : "Gagal mengambil daftar chat",
              },
              500,
            );
          }
        }

        if (pathname === "/api/bot/chats/messages" && req.method === "POST") {
          try {
            const body = (await req.json()) as {
              chat?: string;
              limit?: number;
              beforeTimestamp?: number;
            };
            if (!body.chat || !body.chat.trim()) {
              return json(
                { success: false, message: "Field 'chat' wajib diisi." },
                400,
              );
            }
            const data = await readChatMessages({
              chat: body.chat,
              limit: body.limit,
              beforeTimestamp: body.beforeTimestamp,
            });
            return json({ success: true, data });
          } catch (error) {
            return json(
              {
                success: false,
                message:
                  error instanceof Error
                    ? error.message
                    : "Gagal membaca riwayat chat",
              },
              500,
            );
          }
        }

        if (pathname === "/api/bot/messages/search" && req.method === "POST") {
          try {
            const body = (await req.json()) as {
              query?: string;
              chat?: string;
              limit?: number;
            };
            if (!body.query || !body.query.trim()) {
              return json(
                { success: false, message: "Field 'query' wajib diisi." },
                400,
              );
            }
            const data = await searchMessages({
              query: body.query,
              chat: body.chat,
              limit: body.limit,
            });
            return json({ success: true, data });
          } catch (error) {
            return json(
              {
                success: false,
                message:
                  error instanceof Error
                    ? error.message
                    : "Gagal mencari pesan",
              },
              500,
            );
          }
        }

        if (pathname === "/api/bot/messages/media" && req.method === "POST") {
          try {
            const body = (await req.json()) as { messageId?: string };
            if (!body.messageId || !body.messageId.trim()) {
              return json(
                { success: false, message: "Field 'messageId' wajib diisi." },
                400,
              );
            }
            const data = await getMessageMedia(body.messageId);
            return json({ success: true, data });
          } catch (error) {
            return json(
              {
                success: false,
                message:
                  error instanceof Error
                    ? error.message
                    : "Gagal mengambil media pesan",
              },
              500,
            );
          }
        }

        return json(
          {
            success: false,
            message: `Endpoint tidak ditemukan: ${req.method} ${pathname}`,
          },
          404,
        );
      },
      websocket: {
        open(ws) {
          Server.wsClients.add(ws);
          ws.send(
            JSON.stringify({ event: "status", data: Server.getStatus() }),
          );
          ws.send(
            JSON.stringify({ event: "logs_init", data: getRecentLogs() }),
          );
        },
        message() {
          // Read-only telemetry socket; actions go via REST API
        },
        close(ws) {
          Server.wsClients.delete(ws);
        },
      },
    });

    this.metricsTimer = setInterval(() => {
      if (Server.wsClients.size > 0) {
        Server.broadcast("status", Server.getStatus());
      }
    }, 5000);

    Server.isReady = true;
    generateLog(
      { type: "info", system: "Server" },
      `Dashboard & API aktif di ${chalk.yellow.bold(`http://localhost:${port}`)} (Bun.serve + WebSocket)`,
    );
  }

  public async stop(): Promise<void> {
    if (this.metricsTimer) {
      clearInterval(this.metricsTimer);
      this.metricsTimer = null;
    }
    this.unsubscribeLog?.();
    this.unsubscribeLog = null;

    if (this.bunServer) {
      generateLog({ type: "info", system: "Server" }, "Menghentikan server...");
      this.bunServer.stop(true);
      this.bunServer = null;
      Server.isReady = false;
      generateLog({ type: "info", system: "Server" }, "Server dihentikan.");
    }
  }
}

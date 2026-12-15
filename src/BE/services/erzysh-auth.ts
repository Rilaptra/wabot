import { isLidUser, isPnUser, type WAMessage } from "@whiskeysockets/baileys";
import type { Chat } from "../../lib/types";
import { sock } from "../core/bot";
import { config } from "../core/config";
import { generateLog } from "../utils/logger";
import { getDb } from "./database";
import { callMcpTool, getMcpConfig } from "./mcp-client";
import { Messages } from "./message-store";

export interface ErzyshSession {
  waId: string;
  userId: string;
  username: string;
  isAdmin: boolean;
  email: string;
  title: string;
  description: string;
  sessionCookie: string;
  loggedInAt: number;
  updatedAt: number;
}

interface ErzyshSessionRow {
  wa_id: string;
  user_id: string;
  username: string;
  is_admin: number;
  email: string | null;
  title: string | null;
  description: string | null;
  session_cookie: string | null;
  logged_in_at: number;
  updated_at: number;
}

export function normalizeWaId(jidOrNumber?: string | null): string | null {
  if (!jidOrNumber) return null;
  const digits = jidOrNumber.split("@")[0].split(":")[0].replace(/\D/g, "");
  return digits || null;
}

export async function resolveMessageSenderIds(m: WAMessage): Promise<{
  displayId: string;
  candidates: Set<string>;
  rawPrimary: string;
}> {
  const candidates = new Set<string>();

  if (m.key.fromMe) {
    for (const id of [
      process.env.PHONE_NUMBER,
      sock.user?.id,
      sock.user?.lid,
    ]) {
      const norm = normalizeWaId(id);
      if (norm) candidates.add(norm);
    }
    const displayId =
      normalizeWaId(process.env.PHONE_NUMBER ?? sock.user?.id) || "me";
    return { displayId, candidates, rawPrimary: sock.user?.id ?? "" };
  }

  const rawPrimary = m.key.participant || m.key.remoteJid || "";
  const rawAlt =
    (m.key as { participantAlt?: string; remoteJidAlt?: string })
      .participantAlt ||
    (m.key as { remoteJidAlt?: string }).remoteJidAlt ||
    "";

  let resolvedPn: string | null = null;
  if (rawAlt && isPnUser(rawAlt)) {
    resolvedPn = rawAlt;
  } else if (rawPrimary && isPnUser(rawPrimary)) {
    resolvedPn = rawPrimary;
  } else if (rawPrimary && isLidUser(rawPrimary)) {
    try {
      const pn =
        await sock.signalRepository?.lidMapping?.getPNForLID(rawPrimary);
      if (pn) resolvedPn = pn;
    } catch {
      // Fall back to raw LID if mapping is not yet cached
    }
  }

  for (const jid of [resolvedPn, rawAlt, rawPrimary]) {
    const norm = normalizeWaId(jid);
    if (norm) candidates.add(norm);
  }

  const displayId =
    normalizeWaId(resolvedPn) ||
    normalizeWaId(rawAlt) ||
    normalizeWaId(rawPrimary) ||
    "unknown";

  return { displayId, candidates, rawPrimary };
}

function mapRow(row: ErzyshSessionRow): ErzyshSession {
  return {
    waId: row.wa_id,
    userId: row.user_id,
    username: row.username,
    isAdmin: Boolean(row.is_admin),
    email: row.email || "",
    title: row.title || "",
    description: row.description || "",
    sessionCookie: row.session_cookie || "",
    loggedInAt: row.logged_in_at,
    updatedAt: row.updated_at,
  };
}

function extractCookies(res: Response): string {
  const getSetCookie = (
    res.headers as Headers & { getSetCookie?: () => string[] }
  ).getSetCookie;
  const rawCookies: string[] =
    typeof getSetCookie === "function"
      ? getSetCookie.call(res.headers)
      : res.headers.get("set-cookie")
        ? [res.headers.get("set-cookie")!]
        : [];

  return rawCookies
    .map((c) => c.split(";")[0]?.trim())
    .filter(Boolean)
    .join("; ");
}

function getHubUrl(): string {
  return getMcpConfig().hubUrl;
}

async function fetchProfileViaMcp(identifier: {
  userId?: string;
  username?: string;
}): Promise<{
  userID?: string;
  username?: string;
  is_admin?: boolean;
  email?: string;
  title?: string;
  description?: string;
} | null> {
  if (!getMcpConfig().configured) return null;
  const res = await callMcpTool(
    "erzysh_users_profile",
    {
      action: "get",
      ...(identifier.userId ? { userId: identifier.userId } : {}),
      ...(identifier.username ? { username: identifier.username } : {}),
    },
    "website",
    15_000,
  );
  if (!res.ok) return null;
  try {
    const parsed = JSON.parse(res.text) as {
      user?: {
        userID?: string;
        username?: string;
        is_admin?: boolean;
        email?: string;
        title?: string;
        description?: string;
      };
      userID?: string;
      username?: string;
      is_admin?: boolean;
      email?: string;
      title?: string;
      description?: string;
    };
    return parsed.user || parsed;
  } catch {
    return null;
  }
}

async function fetchSessionFromCookie(cookie: string): Promise<{
  userId?: string;
  username?: string;
  isAdmin?: boolean;
  email?: string;
  title?: string;
  description?: string;
} | null> {
  if (!cookie) return null;
  try {
    const res = await fetch(`${getHubUrl()}/api/auth/session`, {
      headers: { Cookie: cookie },
      signal: AbortSignal.timeout(12_000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      authenticated?: boolean;
      user?: {
        userID?: string;
        userId?: string;
        id?: string;
        username?: string;
        is_admin?: boolean;
        isAdmin?: boolean;
        email?: string;
        title?: string;
        description?: string;
      };
    };
    const u = data.user;
    if (!u) return null;
    return {
      userId: u.userID || u.userId || u.id,
      username: u.username,
      isAdmin: Boolean(u.is_admin ?? u.isAdmin),
      email: u.email || "",
      title: u.title || "",
      description: u.description || "",
    };
  } catch {
    return null;
  }
}

export class ErzyshAuth {
  public static getSession(candidates: Iterable<string>): ErzyshSession | null {
    const ids = Array.from(candidates).filter(Boolean);
    if (ids.length === 0) return null;

    try {
      const db = getDb();
      const placeholders = ids.map((_, i) => `?${i + 1}`).join(", ");
      const row = db
        .query<ErzyshSessionRow, string[]>(
          `SELECT * FROM erzysh_sessions
           WHERE wa_id IN (${placeholders})
           ORDER BY updated_at DESC
           LIMIT 1`,
        )
        .get(...ids);
      return row ? mapRow(row) : null;
    } catch (err) {
      generateLog(
        { type: "warn", system: "ErzyshAuth" },
        "Failed reading erzysh_sessions:",
        err,
      );
      return null;
    }
  }

  public static async getSessionForMessage(
    m: WAMessage,
  ): Promise<ErzyshSession | null> {
    const { candidates } = await resolveMessageSenderIds(m);
    return this.getSession(candidates);
  }

  public static async requireSession(
    m: WAMessage,
    chat: Chat,
  ): Promise<ErzyshSession | null> {
    const session = await this.getSessionForMessage(m);
    if (session) return session;

    const p = config.prefix[0] || ".";
    await Messages.send(
      chat.id,
      {
        text: [
          "🔒 *Fitur Erzysh membutuhkan akun (tidak bisa guest).*",
          `Silakan login dulu di *chat pribadi (DM)* dengan:`,
          `• \`${p}login <username> <password>\``,
          `• atau daftar baru: \`${p}register <username> <password>\``,
        ].join("\n"),
      },
      true,
      { quoted: m },
    );
    return null;
  }

  public static listAdminSessions(): ErzyshSession[] {
    try {
      const db = getDb();
      const rows = db
        .query<ErzyshSessionRow, []>(
          `SELECT * FROM erzysh_sessions
           WHERE is_admin = 1
           ORDER BY updated_at DESC`,
        )
        .all();

      // Deduplikasi berdasarkan userId agar 1 akun yang punya PN+LID tampil sekali
      const seen = new Set<string>();
      const out: ErzyshSession[] = [];
      for (const row of rows) {
        if (seen.has(row.user_id)) continue;
        seen.add(row.user_id);
        out.push(mapRow(row));
      }
      return out;
    } catch {
      return [];
    }
  }

  private static saveSessionForIds(
    waIds: string[],
    session: Omit<ErzyshSession, "waId">,
  ): ErzyshSession {
    const db = getDb();
    const cleanIds = Array.from(new Set(waIds.filter(Boolean)));
    const stmt = db.query(
      `INSERT OR REPLACE INTO erzysh_sessions (
         wa_id, user_id, username, is_admin, email, title, description,
         session_cookie, logged_in_at, updated_at
       ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`,
    );

    const tx = db.transaction(() => {
      for (const waId of cleanIds) {
        stmt.run(
          waId,
          session.userId,
          session.username,
          session.isAdmin ? 1 : 0,
          session.email,
          session.title,
          session.description,
          session.sessionCookie,
          session.loggedInAt,
          session.updatedAt,
        );
      }
    });
    tx();

    return { waId: cleanIds[0] || "unknown", ...session };
  }

  public static async login(
    waIds: string[],
    username: string,
    password: string,
  ): Promise<
    { ok: true; session: ErzyshSession } | { ok: false; error: string }
  > {
    const hubUrl = getHubUrl();
    try {
      const res = await fetch(`${hubUrl}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
        signal: AbortSignal.timeout(15_000),
      });

      const data = (await res.json().catch(() => ({}))) as {
        message?: string;
        error?: string;
        user?: {
          userID?: string;
          userId?: string;
          id?: string;
          username?: string;
          is_admin?: boolean;
          isAdmin?: boolean;
          email?: string;
          title?: string;
          description?: string;
        };
      };

      if (!res.ok) {
        return {
          ok: false,
          error:
            data.message ||
            data.error ||
            `Login gagal (HTTP ${res.status}). Periksa username & password.`,
        };
      }

      const cookie = extractCookies(res);
      const fromCookie = await fetchSessionFromCookie(cookie);
      const fromMcp = await fetchProfileViaMcp({
        userId: data.user?.userID || data.user?.userId || fromCookie?.userId,
        username: data.user?.username || fromCookie?.username || username,
      });

      const resolvedUserId =
        data.user?.userID ||
        data.user?.userId ||
        data.user?.id ||
        fromCookie?.userId ||
        fromMcp?.userID ||
        "";

      if (!resolvedUserId) {
        return {
          ok: false,
          error:
            "Login berhasil di server, tetapi userID akun tidak dapat ditemukan.",
        };
      }

      const now = Date.now();
      const session = this.saveSessionForIds(waIds, {
        userId: resolvedUserId,
        username:
          data.user?.username ||
          fromCookie?.username ||
          fromMcp?.username ||
          username,
        isAdmin: Boolean(
          data.user?.is_admin ??
          data.user?.isAdmin ??
          fromCookie?.isAdmin ??
          fromMcp?.is_admin ??
          false,
        ),
        email: data.user?.email || fromCookie?.email || fromMcp?.email || "",
        title: data.user?.title || fromCookie?.title || fromMcp?.title || "",
        description:
          data.user?.description ||
          fromCookie?.description ||
          fromMcp?.description ||
          "",
        sessionCookie: cookie,
        loggedInAt: now,
        updatedAt: now,
      });

      return { ok: true, session };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  public static async register(
    waIds: string[],
    username: string,
    password: string,
  ): Promise<
    { ok: true; session: ErzyshSession } | { ok: false; error: string }
  > {
    const hubUrl = getHubUrl();
    try {
      const res = await fetch(`${hubUrl}/api/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
        signal: AbortSignal.timeout(15_000),
      });

      const data = (await res.json().catch(() => ({}))) as {
        message?: string;
        error?: string;
        errors?: Record<string, string[]>;
      };

      if (!res.ok) {
        const fieldErrors = data.errors
          ? Object.entries(data.errors)
              .map(
                ([k, v]) =>
                  `${k}: ${Array.isArray(v) ? v.join(", ") : String(v)}`,
              )
              .join("; ")
          : "";
        return {
          ok: false,
          error:
            [data.message || data.error, fieldErrors]
              .filter(Boolean)
              .join(" — ") || `Registrasi gagal (HTTP ${res.status}).`,
        };
      }

      // Setelah register berhasil, langsung login otomatis
      return await this.login(waIds, username, password);
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  public static async logout(waIds: string[]): Promise<boolean> {
    const existing = this.getSession(waIds);
    if (!existing) return false;

    if (existing.sessionCookie) {
      try {
        await fetch(`${getHubUrl()}/api/auth/logout`, {
          method: "POST",
          headers: { Cookie: existing.sessionCookie },
          signal: AbortSignal.timeout(8_000),
        });
      } catch {
        // Best-effort remote logout
      }
    }

    const db = getDb();
    const cleanIds = Array.from(new Set(waIds.filter(Boolean)));
    if (cleanIds.length > 0) {
      const placeholders = cleanIds.map((_, i) => `?${i + 1}`).join(", ");
      db.query(
        `DELETE FROM erzysh_sessions WHERE wa_id IN (${placeholders})`,
      ).run(...cleanIds);
    }
    return true;
  }

  public static async refreshProfile(
    waIds: string[],
  ): Promise<ErzyshSession | null> {
    const existing = this.getSession(waIds);
    if (!existing) return null;

    const fromMcp = await fetchProfileViaMcp({
      userId: existing.userId,
      username: existing.username,
    });
    const fromCookie = existing.sessionCookie
      ? await fetchSessionFromCookie(existing.sessionCookie)
      : null;

    const updated = this.saveSessionForIds([...waIds, existing.waId], {
      userId: existing.userId,
      username: fromMcp?.username || fromCookie?.username || existing.username,
      isAdmin: Boolean(
        fromMcp?.is_admin ?? fromCookie?.isAdmin ?? existing.isAdmin,
      ),
      email: fromMcp?.email ?? fromCookie?.email ?? existing.email,
      title: fromMcp?.title ?? fromCookie?.title ?? existing.title,
      description:
        fromMcp?.description ?? fromCookie?.description ?? existing.description,
      sessionCookie: existing.sessionCookie,
      loggedInAt: existing.loggedInAt,
      updatedAt: Date.now(),
    });
    return updated;
  }

  public static async updateProfile(
    waIds: string[],
    patch: {
      email?: string;
      title?: string;
      description?: string;
      whatsappNumber?: string;
      whatsappNotifications?: {
        enabled?: boolean;
        digest?: boolean;
        tugas?: boolean;
        jadwal?: boolean;
        notebook?: boolean;
      };
    },
  ): Promise<
    { ok: true; session: ErzyshSession } | { ok: false; error: string }
  > {
    const existing = this.getSession(waIds);
    if (!existing) {
      return { ok: false, error: "Kamu belum login ke akun Erzysh." };
    }

    // Coba update via API /api/auth/profile dengan cookie sesi, fallback ke MCP
    let updatedRemote = false;
    if (existing.sessionCookie) {
      try {
        const res = await fetch(`${getHubUrl()}/api/auth/profile`, {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
            Cookie: existing.sessionCookie,
          },
          body: JSON.stringify(patch),
          signal: AbortSignal.timeout(12_000),
        });
        if (res.ok) updatedRemote = true;
      } catch {
        // Fallback to MCP below
      }
    }

    if (!updatedRemote && getMcpConfig().configured) {
      const res = await callMcpTool(
        "erzysh_users_profile",
        {
          action: "update",
          userId: existing.userId,
          ...patch,
        },
        "website",
        15_000,
      );
      if (!res.ok) {
        return { ok: false, error: res.text };
      }
      updatedRemote = true;
    }

    if (!updatedRemote) {
      return {
        ok: false,
        error: "Gagal memperbarui profil di server Erzysh.",
      };
    }

    const refreshed = await this.refreshProfile(waIds);
    return { ok: true, session: refreshed || existing };
  }
}

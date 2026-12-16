import type { MessageCommands } from "../../../../lib/types";
import { Messages } from "../../../services/message-store";

const VALID_METHODS = ["get", "post", "put", "patch", "delete"] as const;
type ValidMethod = (typeof VALID_METHODS)[number];

const MAX_REDIRECT_HOPS = 5;

function isBlockedUrl(rawUrl: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return "URL tidak valid.";
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return "Hanya protokol http:// dan https:// yang diizinkan.";
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    host === "localhost" ||
    host === "::1" ||
    host === "0.0.0.0" ||
    host.startsWith("::ffff:") ||
    host.startsWith("fc") ||
    host.startsWith("fd") ||
    host.startsWith("fe80:") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host)
  ) {
    return "Akses ke alamat lokal / jaringan privat diblokir demi keamanan.";
  }

  return null;
}

async function fetchSafe(
  initialUrl: string,
  method: ValidMethod,
  body?: string,
): Promise<Response> {
  let currentUrl = initialUrl;

  for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop++) {
    const blocked = isBlockedUrl(currentUrl);
    if (blocked) {
      throw new Error(blocked);
    }

    const res = await fetch(currentUrl, {
      method: hop === 0 ? method.toUpperCase() : "GET",
      ...(hop === 0 && body && method !== "get" ? { body } : {}),
      redirect: "manual",
      signal: AbortSignal.timeout(10_000),
    });

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      if (!location) return res;
      currentUrl = new URL(location, currentUrl).toString();
      continue;
    }

    return res;
  }

  throw new Error("Terlalu banyak redirect.");
}

export default {
  name: "fetch",
  description: "fetch to url",
  usage: "fetch <url> [method] [body]",
  aliases: ["fetchurl", "get", "geturl"],
  category: ["chat", "group"],
  execute: async (_message, args, chat) => {
    if (args.length < 1) {
      await Messages.send(chat.id, { text: "No URL provided" });
      return;
    }

    const url = args[0];
    const method = (args[1]?.toLowerCase() || "get") as ValidMethod;
    const body = args.slice(2).join(" ") || undefined;

    if (!VALID_METHODS.includes(method)) {
      await Messages.send(chat.id, { text: "Invalid method" });
      return;
    }

    const blockedReason = isBlockedUrl(url);
    if (blockedReason) {
      await Messages.send(chat.id, { text: `⛔ ${blockedReason}` });
      return;
    }

    try {
      const response = await fetchSafe(url, method, body);

      const contentType = response.headers.get("content-type") || "";
      const rawText = await response.text();
      const text =
        rawText.length > 3500
          ? `${rawText.slice(0, 3500)}\n...(dipotong, total ${rawText.length} karakter)`
          : rawText;

      if (text) {
        let formatted = `\`${text}\``;
        if (contentType.includes("application/json")) {
          try {
            const pretty = JSON.stringify(JSON.parse(rawText), null, 2);
            const clipped =
              pretty.length > 3500
                ? `${pretty.slice(0, 3500)}\n...(dipotong)`
                : pretty;
            formatted = `\`\`\`${clipped}\`\`\``;
          } catch {
            formatted = `\`${text}\``;
          }
        }
        await Messages.send(chat.id, { text: formatted }, false);
        return;
      }

      await Messages.send(chat.id, {
        text: `${response.status} ${response.statusText}`,
      });
    } catch (error) {
      await Messages.send(chat.id, { text: `Error: ${error}` });
    }
  },
} as MessageCommands;

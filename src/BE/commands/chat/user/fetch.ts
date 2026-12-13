import type { MessageCommands } from "../../../../lib/types";
import { Messages } from "../../../services/message-store";

const VALID_METHODS = ["get", "post", "put", "patch", "delete"] as const;
type ValidMethod = (typeof VALID_METHODS)[number];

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

    try {
      const response = await fetch(url, {
        method: method.toUpperCase(),
        ...(body && method !== "get" ? { body } : {}),
      });

      const contentType = response.headers.get("content-type") || "";
      const text = await response.text();

      if (text) {
        let formatted = `\`${text}\``;
        if (contentType.includes("application/json")) {
          try {
            formatted = `\`\`\`${JSON.stringify(JSON.parse(text), null, 2)}\`\`\``;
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

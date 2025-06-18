import axios from "axios";
import { MessageCommands } from "../../../../lib/types";
import { Messages } from "../../../services/message-store.js";

const validMethod = ["get", "post", "put", "patch", "delete"];
type validMethod = "get" | "post" | "put" | "patch" | "delete";

export default {
  name: "fetch",
  description: "fetch to url",
  usage: "fetch <url> [method] [body]",
  aliases: ["fetchurl", "get", "geturl"],
  category: ["chat", "group"],
  execute: async (message, args, chat, messages) => {
    if (args.length < 1)
      return await Messages.send(chat.id, { text: "No URL provided" });
    const [url, method, body] = args as [string, validMethod?, string?];
    if (method && !validMethod.includes(method))
      return await Messages.send(chat.id, { text: "Invalid method" });

    try {
      const response = await axios[method || "get"](url, body);
      if (response.data) {
        return await Messages.send(
          chat.id,
          {
            text:
              typeof response.data === "object"
                ? `\`\`\`${JSON.stringify(response.data, null, 2)}\`\`\``
                : `\`${String(response.data)}\``,
          },
          false
        );
      }
      return await Messages.send(chat.id, { text: response.statusText });
    } catch (error) {
      return await Messages.send(chat.id, { text: `Error: ${error}` });
    }
  },
} as MessageCommands;

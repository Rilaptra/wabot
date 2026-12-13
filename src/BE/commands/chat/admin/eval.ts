import type { MessageCommands } from "../../../../lib/types";
import { Messages } from "../../../services/message-store";

function formatEvalResult(result: unknown): string {
  const value = result ?? "undefined";
  if (typeof value === "object") {
    return `\`\`\`\n${JSON.stringify(value, null, 2)}\`\`\`\n`;
  }
  return `\`\`\`${String(value)}\`\`\``;
}

export default {
  name: "eval",
  description: "to eval external javascript code (DANGEROUS!!!)",
  isAdminCommand: true,
  usage: `eval \`\`\`<javascript code>\`\`\` or eval <github raw url>`,
  aliases: ["ev", "run", "execute", "exec", "js", "node", "nodejs", "bun"],
  category: ["chat", "group"],

  async execute(_message, args, chat) {
    if (args.length === 0) {
      await Messages.send(chat.id, { text: "No code provided." });
      return;
    }

    const source = args.join(" ").trim();

    try {
      let code: string | undefined;

      if (source.includes("`")) {
        code = source.match(/```(?:\w+)?\n?([\s\S]*?)\n?```/)?.[1];
      } else if (source.includes("raw.githubusercontent.com")) {
        const res = await fetch(source);
        if (!res.ok) {
          throw new Error(`HTTP ${res.status} ${res.statusText}`);
        }
        code = await res.text();
      } else {
        code = source;
      }

      if (!code) {
        await Messages.send(chat.id, { text: "No code provided." });
        return;
      }

      const result = await eval(code);
      await Messages.send(chat.id, { text: formatEvalResult(result) });
    } catch (error) {
      await Messages.send(chat.id, { text: `Error: ${error}` });
    }
  },
} as MessageCommands;

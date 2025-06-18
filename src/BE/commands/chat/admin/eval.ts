import axios from "axios";
import { MessageCommands } from "../../../../lib/types";
import { Messages } from "../../../services/message-store.js";

// jirr tiba tiba udah ada
export default {
  name: "eval",
  description: "to eval external javascript code (DANGEROUS!!!)",
  isAdminCommand: true,
  usage: `eval \`\`\`<javascript code>\`\`\` or eval <github raw url>`,
  aliases: ["ev", "run", "execute", "exec", "js", "node", "nodejs"],
  category: ["chat", "group"],

  async execute(message, args, chat, messages) {
    if (args.length === 0)
      return await Messages.send(chat.id, { text: "No code provided." });

    const source = args.join(" ").trim();

    if (source.includes("`")) {
      // SCENARIO 1: Code is provided directly
      const code = source.match(/```\n?(.*)\n?```/)?.[1];

      if (!code)
        return await Messages.send(chat.id, { text: "No code provided." });
      try {
        const result = (await eval(code)) || "undefined";
        if (typeof result === "object") {
          await Messages.send(chat.id, {
            text: `\`\`\`\n${JSON.stringify(result, null, 2)}\`\`\`\n`,
          });
        } else {
          await Messages.send(chat.id, {
            text: `\`\`\`${String(result)}\`\`\``,
          });
        }
      } catch (error) {
        await Messages.send(chat.id, { text: `Error: ${error}` });
      }
    } else if (source.includes("raw.githubusercontent.com")) {
      // SCENARIO 2: Code is provided as a GitHub raw link
      const url = source;
      try {
        const response = (await axios.get(url)).data as string;
        if (!response)
          return await Messages.send(chat.id, { text: "No code provided." });
        const result = (await eval(response)) || "undefined";
        if (typeof result === "object") {
          await Messages.send(chat.id, {
            text: `\`\`\`\n${JSON.stringify(result, null, 2)}\`\`\`\n`,
          });
        } else {
          await Messages.send(chat.id, {
            text: `\`\`\`${String(result)}\`\`\``,
          });
        }
      } catch (error) {
        await Messages.send(chat.id, { text: `Error: ${error}` });
      }
    } else {
      // SCENARIO 3: Code is provided as a string
      try {
        const result = eval(source) || "undefined";
        if (typeof result === "object") {
          await Messages.send(chat.id, {
            text: `\`\`\`\n${JSON.stringify(result, null, 2)}\`\`\`\n`,
          });
        } else {
          await Messages.send(chat.id, {
            text: `\`\`\`${String(result)}\`\`\``,
          });
        }
      } catch (error) {
        await Messages.send(chat.id, { text: `Error: ${error}` });
      }
    }
  },
} as MessageCommands;

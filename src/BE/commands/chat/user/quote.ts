import { MessageCommands } from "../../../../lib/types";
import { Messages } from "../../../services/message-store.js";
import { getRandomQuote } from "../../../services/quotable.js";

export default {
  name: "quote",
  aliases: ["q"],
  description: "Fetches a random quote.",
  usage: "quote",
  async execute(message, args, chat, messages) {
    try {
      const { quote, author } = await getRandomQuote();
      await Messages.send(chat.id, {
        text: `"${quote}" - ${author}`,
      });
    } catch (error: any) {
      console.error("Error in quote command:", error.message);
      // The error message from getRandomQuote is already quite descriptive.
      // We can choose to use it directly or provide a more generic one for the chat.
      let chatErrorMessage =
        "Sorry, I couldn't fetch a quote at the moment. Please try again later.";
      if (error instanceof Error) {
        // You might want to log error.message to the console
        // but display a simpler message to the user.
        // For now, we'll use a slightly more specific one if available.
        chatErrorMessage = error.message.startsWith("Failed to fetch quote")
          ? error.message
          : "Sorry, an unexpected error occurred while fetching the quote.";
      }
      // Ensure we don't send overly technical Axios messages to chat.
      if (chatErrorMessage.includes("API responded with status")) {
        chatErrorMessage =
          "Could not retrieve a quote due to a server error. Please try again later.";
      }

      await Messages.send(chat.id, {
        text: chatErrorMessage,
      });
    }
  },
} as MessageCommands;

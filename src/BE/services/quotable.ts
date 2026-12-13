import type { Quote, QuoteResponse } from "../../lib/types";

export async function getRandomQuote(): Promise<Quote> {
  try {
    const response = await fetch("https://api.quotable.io/random");

    if (!response.ok) {
      throw new Error(
        `Failed to fetch quote. API responded with status ${response.status} - ${response.statusText}`,
      );
    }

    const data = (await response.json()) as QuoteResponse;
    if (data && data.content && data.author) {
      return {
        quote: data.content,
        author: data.author,
      };
    }

    throw new Error("Invalid quote data received from API.");
  } catch (error: unknown) {
    const message =
      error instanceof Error ? error.message : "An unknown error occurred.";
    console.error("Error fetching quote:", message);
    if (message.startsWith("Failed to fetch quote")) {
      throw error;
    }
    throw new Error(`Failed to fetch quote: ${message}`);
  }
}

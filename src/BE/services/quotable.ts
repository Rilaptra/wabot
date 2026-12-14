import type { Quote } from "../../lib/types";

export async function getRandomQuote(): Promise<Quote> {
  try {
    const res = await fetch("https://dummyjson.com/quotes/random", {
      signal: AbortSignal.timeout(8000),
    });
    if (res.ok) {
      const data = (await res.json()) as { quote?: string; author?: string };
      if (data.quote && data.author) {
        return { quote: data.quote, author: data.author };
      }
    }
  } catch {
    // Fall through to secondary provider
  }

  const fallback = await fetch("https://zenquotes.io/api/random", {
    signal: AbortSignal.timeout(8000),
  });
  if (!fallback.ok) {
    throw new Error(
      `Failed to fetch quote. API responded with status ${fallback.status}`,
    );
  }
  const arr = (await fallback.json()) as Array<{ q?: string; a?: string }>;
  const item = arr[0];
  if (item?.q && item?.a) {
    return { quote: item.q, author: item.a };
  }
  throw new Error("Invalid quote data received from API.");
}

import axios from 'axios';

interface QuoteResponse {
  content: string;
  author: string;
}

export interface Quote {
  quote: string;
  author: string;
}

export async function getRandomQuote(): Promise<Quote> {
  try {
    const response = await axios.get<QuoteResponse>("https://api.quotable.io/random");
    if (response.data && response.data.content && response.data.author) {
      return {
        quote: response.data.content,
        author: response.data.author,
      };
    } else {
      throw new Error("Invalid quote data received from API.");
    }
  } catch (error: any) {
    if (axios.isAxiosError(error)) {
      console.error("Axios error fetching quote:", error.message);
      if (error.response) {
        throw new Error(`Failed to fetch quote. API responded with status ${error.response.status} - ${error.response.statusText}`);
      } else if (error.request) {
        throw new Error("Failed to fetch quote. No response received from API.");
      } else {
        throw new Error(`Failed to fetch quote: ${error.message}`);
      }
    } else {
      console.error("Unexpected error fetching quote:", error.message);
      throw new Error(`Failed to fetch quote: ${error.message || "An unknown error occurred."}`);
    }
  }
}

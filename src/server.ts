import express, { Express, Request, Response } from 'express';
import * as dotenv from 'dotenv';
import { getRandomQuote, Quote } from './lib/quoteFetcher'; // Import the function and interface

// Load environment variables from .env file
dotenv.config();

export const app: Express = express(); // Export app for testing purposes
const port: number = parseInt(process.env.PORT || '3000', 10);

// Simple GET route
app.get('/', (req: Request, res: Response) => {
  res.send('Server is running');
});

// API route to get a random quote
app.get('/api/quote', async (req: Request, res: Response) => {
  try {
    const quoteData: Quote = await getRandomQuote();
    res.json(quoteData);
  } catch (error: any) {
    // Log the actual error on the server for debugging
    console.error("[server]: Error fetching quote for /api/quote:", error.message);
    // Send a generic error response to the client
    res.status(500).json({ error: "Failed to fetch quote. Please try again later." });
  }
});

// Function to start the server
export function startExpressServer(): Promise<void> {
  return new Promise((resolve, reject) => {
    app.listen(port, () => {
      console.log(`[server]: Express server is running at http://localhost:${port}`);
      resolve();
    }).on('error', (error: any) => {
      if (error.code === 'EADDRINUSE') {
        console.error(`[server]: Error: Port ${port} is already in use.`);
        reject(new Error(`Port ${port} is already in use.`));
      } else {
        console.error(`[server]: Error starting Express server: ${error.message}`);
        reject(new Error(`Failed to start Express server: ${error.message}`));
      }
      // process.exit(1); // We should not exit here, let the caller decide.
    });
  });
}

// If this file is run directly (e.g. `node src/server.js` after tsc), start the server.
// This allows standalone server testing/running.
if (require.main === module) {
  startExpressServer().catch(error => {
    console.error("[server]: Failed to start standalone server:", error);
    process.exit(1);
  });
}

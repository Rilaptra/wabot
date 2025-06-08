import request from 'supertest';
import { app } from './server'; // Import the Express app
import { getRandomQuote } from './lib/quoteFetcher';
// import http from 'http'; // Removed unused import

// Mock the quote fetcher
jest.mock('./lib/quoteFetcher');

const mockGetRandomQuote = getRandomQuote as jest.MockedFunction<typeof getRandomQuote>;

describe('GET /api/quote', () => {
  // let server: http.Server; // Removed unused variable

  // Start the server before running tests for this suite if needed,
  // though supertest can often work without manually starting for an imported app.
  // For this example, we'll ensure it's explicit if we were testing port listening.
  // However, supertest(app) directly uses the app without needing a live server for many cases.
  // If startExpressServer() had more complex setup needed by `app`, we might call it.

  beforeEach(() => {
    // Reset mocks before each test
    mockGetRandomQuote.mockClear();
  });

  it('should return a quote and author with status 200 when successful', async () => {
    const fakeQuote = { quote: 'Live long and prosper.', author: 'Spock' };
    mockGetRandomQuote.mockResolvedValue(fakeQuote);

    const response = await request(app).get('/api/quote');

    expect(response.status).toBe(200);
    expect(response.body).toEqual(fakeQuote);
    expect(mockGetRandomQuote).toHaveBeenCalledTimes(1);
  });

  it('should return status 500 and an error message when getRandomQuote fails', async () => {
    const errorMessage = 'Failed to fetch quote: API is down';
    mockGetRandomQuote.mockRejectedValue(new Error(errorMessage));

    const response = await request(app).get('/api/quote');

    expect(response.status).toBe(500);
    expect(response.body).toEqual({
      error: 'Failed to fetch quote. Please try again later.',
    });
    expect(mockGetRandomQuote).toHaveBeenCalledTimes(1);
  });

  it('should return specific error structure even if getRandomQuote throws non-Error', async () => {
    // Test scenario where something other than an Error instance is thrown
    // Although getRandomQuote is typed to throw Error, this covers edge cases.
    mockGetRandomQuote.mockRejectedValue("Unexpected string error");

    const response = await request(app).get('/api/quote');

    expect(response.status).toBe(500);
    expect(response.body).toEqual({
      error: 'Failed to fetch quote. Please try again later.',
    });
    expect(mockGetRandomQuote).toHaveBeenCalledTimes(1);
  });
});

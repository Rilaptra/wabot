import quoteCommand from './quote'; // Adjust path as necessary
import { getRandomQuote } from '../../../lib/quoteFetcher';
import { Messages } from '../../../lib/message-store';
import { proto } from '@whiskeysockets/baileys'; // For message structure if needed for mocks

// Mock dependencies
jest.mock('../../../lib/quoteFetcher');
jest.mock('../../../lib/message-store');

const mockGetRandomQuote = getRandomQuote as jest.MockedFunction<typeof getRandomQuote>;
const mockMessagesSend = Messages.send as jest.MockedFunction<typeof Messages.send>;

describe('Quote Command', () => {
  const mockMessage = {} as proto.IWebMessageInfo; // A basic mock, add properties if needed by the command
  const mockArgs: string[] = [];
  const mockChat = { id: 'test-chat-id', isGroup: false, isUser: true, isBroadcast: false, isStatus: false };
  const mockMessages = [] as proto.IWebMessageInfo[]; // Assuming this is an array of messages

  beforeEach(() => {
    // Clear mocks before each test
    mockGetRandomQuote.mockClear();
    mockMessagesSend.mockClear();
  });

  it('should send a quote when getRandomQuote is successful', async () => {
    const fakeQuote = { quote: 'This is a test quote.', author: 'Test Author' };
    mockGetRandomQuote.mockResolvedValue(fakeQuote);
    mockMessagesSend.mockResolvedValue(undefined); // Mock implementation of Messages.send

    await quoteCommand.execute(mockMessage, mockArgs, mockChat, mockMessages);

    expect(mockGetRandomQuote).toHaveBeenCalledTimes(1);
    expect(mockMessagesSend).toHaveBeenCalledTimes(1);
    expect(mockMessagesSend).toHaveBeenCalledWith(mockChat.id, {
      text: `"${fakeQuote.quote}" - ${fakeQuote.author}`,
    });
  });

  it('should send an error message when getRandomQuote fails', async () => {
    const errorMessage = 'Failed to fetch quote: Network error';
    mockGetRandomQuote.mockRejectedValue(new Error(errorMessage));
    mockMessagesSend.mockResolvedValue(undefined);

    await quoteCommand.execute(mockMessage, mockArgs, mockChat, mockMessages);

    expect(mockGetRandomQuote).toHaveBeenCalledTimes(1);
    expect(mockMessagesSend).toHaveBeenCalledTimes(1);
    // Check if the error message sent is one of the expected ones by the command's error handling
    expect(mockMessagesSend).toHaveBeenCalledWith(mockChat.id, {
      text: expect.stringContaining('Failed to fetch quote')
            || expect.stringContaining('Could not retrieve a quote')
            || expect.stringContaining('Sorry, an unexpected error occurred'),
    });
  });

  it('should send a user-friendly server error message when API error occurs', async () => {
    // Simulate an error message that includes "API responded with status"
    const apiErrorMessage = 'Failed to fetch quote. API responded with status 500';
    mockGetRandomQuote.mockRejectedValue(new Error(apiErrorMessage));
    mockMessagesSend.mockResolvedValue(undefined);

    await quoteCommand.execute(mockMessage, mockArgs, mockChat, mockMessages);

    expect(mockGetRandomQuote).toHaveBeenCalledTimes(1);
    expect(mockMessagesSend).toHaveBeenCalledTimes(1);
    expect(mockMessagesSend).toHaveBeenCalledWith(mockChat.id, {
      text: 'Could not retrieve a quote due to a server error. Please try again later.',
    });
  });

  it('should send a generic error message for other types of errors', async () => {
    const genericErrorMessage = 'Some other unexpected error';
    mockGetRandomQuote.mockRejectedValue(new Error(genericErrorMessage));
    mockMessagesSend.mockResolvedValue(undefined);

    await quoteCommand.execute(mockMessage, mockArgs, mockChat, mockMessages);

    expect(mockGetRandomQuote).toHaveBeenCalledTimes(1);
    expect(mockMessagesSend).toHaveBeenCalledTimes(1);
    expect(mockMessagesSend).toHaveBeenCalledWith(mockChat.id, {
      text: 'Sorry, an unexpected error occurred while fetching the quote.',
    });
  });
});

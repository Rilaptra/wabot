### Highlights
- **Rate Limiting & Cooldowns**: Added user and chat-level cooldowns for resource-heavy commands like `tagall` and `snipe`, plus anti-spam guards.
- **Connection Resilience**: Implemented exponential backoff for reconnect attempts and added handling for banned (403) or 405 error states.
- **Message Store & Queue**: Improved message dispatch timing intervals to prevent rate limiting.
- **AI Agent Adjustments**: Optimized AI chat rendering heartbeats and edit limits.

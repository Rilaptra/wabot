# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [3.2.0] - 2026-12-22

### ✨ Added

- Added `getMessageMedia` service function in `chat-query.ts` to retrieve and process message media with compression support.
- Added `MessageMediaResult` export interface for structured media query responses.
- Added new HTTP POST endpoint `/api/bot/messages/media` to fetch message attachments and view-once images.

## [3.1.0] - 2026-12-22

### ✨ Added

- Added `chat-query` service module to handle advanced message filtering and chat retrieval.
- Added POST `/api/bot/chats` endpoint to list chats with query and limit options.
- Added POST `/api/bot/chats/messages` endpoint to read paginated chat histories.
- Added POST `/api/bot/messages/search` endpoint to search messages globally or within specific chats.

## [3.0.1] - 2026-12-22

### 🐛 Fixed

- **auth**: Increased network request timeout from 10 seconds to 25 seconds for `pullRemoteAuthState` and `flushRemoteAuthState` operations to prevent premature request abortions on slower remote endpoints.

## [3.0.0] - 2026-12-21

### 💥 Breaking Changes

- Deleted source/public module: src/BE/core/snipe-sync.ts.
- Deleted source/public module: src/standby.ts.
- Removed or renamed public export `EncryptedSnipeSnapshot` in src/BE/core/snipe-sync.ts.
- Removed or renamed public export `exportEncryptedSnipeSnapshot` in src/BE/core/snipe-sync.ts.
- Removed or renamed public export `importEncryptedSnipeSnapshot` in src/BE/core/snipe-sync.ts.
- Removed or renamed public export `pullRemoteSnipeEntries` in src/BE/core/snipe-sync.ts.
- Removed or renamed public export `markSnipeDirty` in src/BE/core/snipe-sync.ts.
- Removed or renamed public export `flushRemoteSnipeEntries` in src/BE/core/snipe-sync.ts.

## [2.22.0] - 2026-12-21

### ✨ Added

- Added remote snipe entry synchronization module (`src/BE/core/snipe-sync.ts`) to sync store states.
- Added standby operational mode module (`src/standby.ts`).
- Integrated `pullRemoteSnipeEntries` and `flushRemoteSnipeEntries` into the bot startup and graceful shutdown lifecycle.
- Added Docker support with new `Dockerfile` and `.dockerignore` files.

## [2.21.0] - 2026-12-21

### ✨ Added

- Added new public export `SnipeChatSummary` in src/BE/services/snipe-store.ts.

## [2.20.0] - 2026-12-21

### ✨ Added

- Added `RestartNotifier` service to track and flush bot restart, update, and connection status notifications.
- Added `restart_notices` table to the SQLite database schema for robust persistence across reboots.
- Integrated restart notifications into admin commands (`restart`, `update`) and connection event handlers.

## [2.19.1] - 2026-12-21

### 🔧 Changed & Fixed

- Modified 2 file(s) without public API additions or removals.

## [2.19.0] - 2026-12-21

### ✨ Added

- Added cross-chat snipe capabilities for bot admins and owners, allowing them to inspect deleted messages and view-once media from external numbers or chats.
- Added automatic PN/LID Baileys v7 mapping resolution to correctly associate target phone numbers and LID identifiers.
- Updated `SnipeStore` methods to accept multiple chat JIDs for aggregated querying and clearance.

## [2.18.2] - 2026-12-20

### 🐛 Fixed

- Added animated WebP container detection (`isAnimatedWebp`) in `src/BE/services/media.ts` to prevent sticker creation and image conversion failures.
- Implemented robust `withBunImage` wrapper falling back to ffmpeg `decodeFirstFrameToPng` when native decoding fails or animated WebP is encountered.

## [2.18.1] - 2026-12-19

### 🔧 Changed & Fixed

- Modified 1 file(s) without public API additions or removals.

## [2.18.0] - 2026-12-19

### ✨ Added

- Exported new public helper `getMediaType` to accurately determine media types (`image`, `video`, or `null`) including document messages.
- Exported new public helper `extractMessageText` to cleanly unwrap message containers and retrieve text/captions.

### 🔧 Changed

- Updated chat commands (`mix`, `sticker`, `toaudio`, `tovid`) to leverage `getMediaType` and `extractMessageText` for robust message and media parsing.

## [2.17.0] - 2026-12-17

### ✨ Added

- Added new module/feature file: src/BE/commands/chat/user/ask.ts.
- Added new module/feature file: src/BE/services/gemini-router.ts.
- Added new public export `GeminiQuotaRow` in src/BE/services/database.ts.
- Added new public export `getActiveGeminiQuotaStates` in src/BE/services/database.ts.
- Added new public export `upsertGeminiQuotaState` in src/BE/services/database.ts.
- Added new public export `deleteGeminiQuotaState` in src/BE/services/database.ts.

## [2.16.0] - 2026-12-17

### ✨ Added

- Added new public exports `AiMediaKind` and `AiMediaInput` in `src/BE/services/ai-agent.ts` for multimodal AI input handling.
- Extended AI commands and services to support multimedia inputs including images, videos, audio/voice notes, stickers, and documents with automatic ffmpeg processing and Gemini Files API uploads for large files.

## [2.15.1] - 2026-12-16

### 🐛 Fixed

- Improved `.notify` command input parsing in `ghost.ts` to handle flexible argument formats (single message, title/message, and device ID/title/message combinations safely).

## [2.15.0] - 2026-12-16

### ✨ Added

- Added `ss` and `screenshot` command aliases for the admin ghost screen command.
- Added robust image URL extraction, normalization, and rendering support for MCP tool responses (including pixeldrain and JSON payloads).

## [2.14.0] - 2026-12-16

### ✨ Added

- Added anti-spam protection safeguards and concurrent execution locks in `spam` command.
- Added chat-level cooldown checks to `snipe` command.
- Added administrative permission checks and cooldown enforcement to `tagall` command.
- Implemented robust connection retry backoff logic and 403/405 error handling in connection updates.
- Implemented user-level rate limiting and message age validation in message upsert handling.
- Added message dispatch spacing intervals in message store queue for improved rate control.

### 🔧 Changed

- Adjusted AI agent heartbeat intervals, update gaps, and edit thresholds for better performance and reduced API spam.
- Restricted message upsert processing strictly to `notify` event types.
- Disabled automatic online presence on connection initialization (`markOnlineOnConnect: false`).

## [2.13.0] - 2026-12-16

### ✨ Added

- Added WebSocket origin validation in `Server` to restrict connections to local clients (`localhost`, `127.0.0.1`, `::1`).
- Added `fetchSafe` helper with automated redirect hop limits (`MAX_REDIRECT_HOPS = 5`) and expanded SSRF blocking ranges (IPv6 mapped addresses, unique local addresses, link-local ranges).

### 🔧 Changed

- Updated API secret verification across WebSocket and HTTP endpoints (`/api/*` and `/status`) to use `crypto.timingSafeEqual` preventing timing attacks.
- Extended optional Bearer authentication coverage to include the `/status` endpoint when `WABOT_API_SECRET` is configured.

## [2.12.0] - 2026-12-15

### ✨ Added

- Added new module/feature file: src/BE/commands/chat/user/notif.ts.

## [2.11.0] - 2026-12-15

### ✨ Added

- Added new public export `AiProgressEvent` in src/BE/services/ai-agent.ts.

## [2.10.0] - 2026-12-15

### ✨ Added

- Added new module/feature file: src/BE/commands/chat/user/info.ts.
- Added new module/feature file: src/BE/commands/chat/user/login.ts.
- Added new module/feature file: src/BE/commands/chat/user/logout.ts.
- Added new module/feature file: src/BE/commands/chat/user/profile.ts.
- Added new module/feature file: src/BE/commands/chat/user/register.ts.
- Added new module/feature file: src/BE/services/erzysh-auth.ts.

## [2.9.0] - 2026-12-15

### ✨ Added

- Added new module/feature file: src/BE/services/inspect-service.ts.

## [2.8.0] - 2026-12-15

### ✨ Added

- Added new public export `StickerMessageWithAudio` in src/BE/services/snipe-store.ts.
- Added new public export `extractStickerFromMessage` in src/BE/services/snipe-store.ts.

## [2.7.1] - 2026-12-15

### 🔧 Changed & Fixed

- Modified 4 file(s) without public API additions or removals.

## [2.7.0] - 2026-12-15

### ✨ Added

- Added new module/feature file: src/BE/commands/chat/admin/restart.ts.
- Added new module/feature file: src/BE/commands/chat/admin/update.ts.
- Added new public export `triggerGracefulRestart` in src/BE/core/auto-updater.ts.

## [2.6.0] - 2026-12-15

### ✨ Added

- Added new module/feature file: src/BE/services/ffmpeg-manager.ts.
- Added new public export `ensureFfmpegInstalled` in src/BE/services/ffmpeg-manager.ts.
- Added new public export `getFfmpegBin` in src/BE/services/ffmpeg-manager.ts.
- Added new public export `getFfprobeBin` in src/BE/services/ffmpeg-manager.ts.

## [2.5.0] - 2026-12-14

### ✨ Added

- Added new `snipe` user command to view recently deleted messages and resend view-once media.
- Added `snipe_entries` table in database and `SnipeStore` service to persist and retrieve deleted and view-once messages securely.

## [2.4.1] - 2026-12-14

### 🐛 Fixed

- Updated `responseModalities` to always request `AUDIO` to prevent WebSocket connection close code 1007 rejections on native audio Live models.
- Enabled `outputAudioTranscription` unconditionally and ensured PCM chunks are handled correctly based on `audioOutput` settings.
- Filtered out internal model thought parts (`thought: true`) from incoming text chunks in live API sessions.

## [2.4.0] - 2026-12-14

### ✨ Added

- Added Gemini Live API (`gemini-4-live`) support with WebSocket transport and unlimited RPM capability.
- Added Voice Note (`--audio`, `--vn`, `--voice`, `--live`) capabilities and aliases (`say`, `speak`, `voices`) to `.ai` command.
- Added public exports `DEFAULT_LIVE_MODEL`, `DEFAULT_VOICE`, `PRESET_VOICES`, `AiAudioInput`, and `isLiveApiModel` in `src/BE/services/ai-agent.ts`.
- Added audio input processing for quoted WhatsApp voice messages in AI agent workflows.
- Added `GEMINI_VOICE` managed environment variable for configuring default preset voices.

### 🔧 Changed

- Updated `.ai` command help guide, options, and error messages to reflect Live API and audio capabilities.

## [2.3.1] - 2026-12-14

### 🔧 Changed & Fixed

- Modified 3 file(s) without public API additions or removals.

## [2.3.0] - 2026-12-14

### ✨ Added

- Added new module/feature file: src/BE/core/auto-updater.ts.

## [2.2.0] - 2026-12-14

### ✨ Added

- Added new module/feature file: src/BE/commands/chat/admin/env.ts.
- Added new module/feature file: src/BE/core/env-store.ts.

## [2.1.0] - 2026-12-14

### ✨ Added

- Feature commit: "feat(commands): add Erzysh integration commands (.cluster, .erzysh/.jadwal/.tugas) and list them in .help".
- Feature commit: "feat(help,sync): add comprehensive command guides (flags/examples/notes) and remote config sync".
- Feature commit: "feat(sync): add encrypted auth-state sync, fencing epoch, 440 guard, and healthcheck API".
- Feature commit: "feat: add .mix command to combine image/video/sticker with custom audio (MP4 or Native Sound Sticker)".
- Feature commit: "feat: preserve embedded audio when converting Sound Stickers via .tovid".
- Feature commit: "feat: send true native WhatsApp Sound Stickers via audioStickerMessage".
- Feature commit: "feat: Wabot v2 overhaul (bun:sqlite auth, Bun.serve dashboard, Bun.Image, media suite)".
- Feature commit: "feat: upgrade Baileys v7, replace sharp with Bun.Image, and use bun check/fmt".
- Added new module/feature file: src/BE/commands/chat/admin/ai.ts.
- Added new module/feature file: src/BE/commands/chat/admin/ghost.ts.

### 🔧 Changed & Fixed

- Maintenance/fix commit: "fix(pairing): auto-reconnect socket if closed before requesting pairing code".
- Maintenance/fix commit: "fix: replace deprecated ffmpeg -vsync with -fps_mode passthrough and allow crop/sound flags without --".
- Maintenance/fix commit: "docs: add comprehensive README.md & commit Baileys v7 LID admin detection fix".
- Maintenance/fix commit: "refactor: optimize and migrate runtime to Bun (<= v1.4.5)".

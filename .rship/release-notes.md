### Highlights
- **Security Enhancement**: Implemented constant-time secret comparison (`crypto.timingSafeEqual`) to prevent timing side-channel attacks.
- **SSRF Hardening**: Introduced safe URL fetching with strict redirect limits and expanded private/local IP blocklists.
- **WebSocket Origin Control**: Added strict origin checks ensuring WebSocket connections originate from trusted local interfaces.

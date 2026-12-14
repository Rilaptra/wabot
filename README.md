# Wabot v2

WhatsApp Bot modern berbasis **Bun v1.4.5** & **Baileys v7** dengan arsitektur full-native: sesi & penyimpanan pesan di **`bun:sqlite` (WAL mode)** tanpa `useMultiFileAuthState`, pemrosesan gambar native via **`Bun.Image`**, konversi video/audio via **FFmpeg**, serta **Control Center Dashboard** real-time berbasis **`Bun.serve()` + WebSocket**.

## Fitur Utama

- **SQLite Auth & Message Store (`bun:sqlite`)**: Menggantikan `useMultiFileAuthState` dan `messages.json` menjadi satu file database `wabot.sqlite` (WAL mode) dengan auto-migrasi sekali jalan dari folder lama `baileys_auth_session/` dan eviksi cache otomatis saat `memoryPressure`.
- **Dukungan Penuh Baileys v7 (PN & LID)**: Deteksi admin dan pengirim otomatis me-resolve `remoteJidAlt`, `participantAlt`, serta `signalRepository.lidMapping` (`getPNForLID` / `getLIDForPN`).
- **Media & Sticker Suite**:
  - Konversi gambar, GIF, video, atau URL menjadi stiker statis/animasi (`.s` / `.sticker`) dengan dukungan `--crop`, watermark `| Pack | Author`, dan `--sound` (stiker animasi WebP + klip audio OGG Opus).
  - Konversi balik stiker/gambar ke PNG/JPG/WebP + resize via `Bun.Image` (`.toimg`), stiker animasi ke MP4/GIF looping (`.tovid` / `.togif`), ekstrak audio MP3/Voice Note (`.toaudio` / `.vn`), dan ganti watermark EXIF instan tanpa re-encode (`.steal` / `.wm`).
- **Real-Time Web Dashboard (`http://localhost:3000`)**:
  - Monitoring KPI live (uptime, RAM RSS/heap, ukuran & jumlah key SQLite, total command).
  - Login via **QR Code** maupun **Pairing Code** langsung dari browser.
  - **Quick Send Message**, katalog **Commands** dengan pencarian & hit counter, live editor **`config.json`**, serta **Live Console** dengan filter level log (`INFO`, `SUCCESS`, `WARN`, `ERROR`).

## Prasyarat

- **[Bun](https://bun.sh)** `v1.4.4` – `v1.4.5`
- **[FFmpeg](https://ffmpeg.org)** & `ffprobe` tersedia di `PATH` (untuk stiker animasi, `.tovid`, `.toaudio`, dan `--sound`)

## Instalasi & Menjalankan

```bash
git clone https://github.com/Rilaptra/wabot.git
cd wabot
bun install
```

Opsional — buat file `.env` jika ingin custom port atau auto Pairing Code saat startup:

```env
PORT=3000
PHONE_NUMBER=628xxxxxxxxxx
```

Jalankan bot:

```bash
# Mode development (hot reload)
bun run dev

# Mode produksi
bun start
```

Buka **`http://localhost:3000`** di browser untuk memantau dashboard, scan QR Code, atau meminta Pairing Code.

## Skrip NPM / Bun

| Perintah            | Fungsi                                          |
| ------------------- | ----------------------------------------------- |
| `bun run dev`       | Menjalankan bot dengan `bun --watch`            |
| `bun start`         | Menjalankan bot di mode produksi                |
| `bun run typecheck` | Pengecekan tipe TypeScript native (`bun check`) |
| `bun run fmt`       | Format kode otomatis (`bun fmt`)                |

## Daftar Command

Prefix default: `.`, `!`, `/` (bisa diubah lewat `config.json`, tab **Config** di dashboard, atau command `.prefix`).

### Media & Stiker

| Command    | Alias                                         | Deskripsi                                                                     | Contoh                                            |
| ---------- | --------------------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------- |
| `.sticker` | `s`, `stiker`, `sgif`, `svid`, `soundsticker` | Ubah gambar/GIF/video/URL ke stiker statis/animasi                            | `.s --crop`, `.s --sound`, `.s \| Pack \| Author` |
| `.toimg`   | `image`, `toimage`, `img`                     | Ubah stiker/gambar/URL ke PNG, JPG, atau WEBP                                 | `.toimg png 1024`                                 |
| `.tovid`   | `gif`, `togif`, `tomp4`, `video`              | Ubah stiker animasi/video/URL ke MP4 atau GIF                                 | `.tovid`, `.togif`, `.tovid --mute`               |
| `.steal`   | `wm`, `take`, `exif`                          | Ganti Pack & Author stiker secara instan                                      | `.steal Pack Ku \| Erzy`                          |
| `.toaudio` | `mp3`, `vn`, `ptt`, `tomp3`                   | Ekstrak audio MP3 atau Voice Note dari video                                  | `.toaudio`, `.toaudio --vn`                       |
| `.mix`     | `merge`, `dub`, `soundmix`, `addaudio`        | Gabungkan gambar/video/stiker + audio custom ke MP4 atau Native Sound Sticker | `.mix`, `.mix sticker`, `.mix crop`               |
| `.qr`      | `qrcode`, `makeqr`                            | Buat gambar QR Code dari teks/URL                                             | `.qr https://github.com/Rilaptra/wabot`           |

> **Native Sound Sticker (`.s sound`)**: Menggunakan format native WhatsApp `audioStickerMessage` (`stickerMessage` WebP animasi + `audioMessage` OGG Opus tertanam di dalam 1 stiker bersuara).

### Utilitas & Grup

| Command      | Alias                               | Deskripsi                                                       |
| ------------ | ----------------------------------- | --------------------------------------------------------------- |
| `.help`      | `menu`, `h`                         | Tampilkan daftar command atau detail `.help <command>`          |
| `.ping`      | `p`, `status`, `stats`              | Cek latensi, uptime, RAM, dan statistik SQLite                  |
| `.tagall`    | `hidetag`, `everyone`, `mentionall` | Mention semua anggota grup (pakai `.hidetag` untuk tersembunyi) |
| `.groupinfo` | `ginfo`, `info`                     | Info detail grup atau personal chat                             |
| `.fetch`     | —                                   | Ambil respons HTTP dari URL                                     |
| `.quote`     | —                                   | Ambil kutipan acak                                              |
| `.spam`      | —                                   | Kirim pesan berulang                                            |

### Admin Only

| Command    | Alias          | Deskripsi                                                         |
| ---------- | -------------- | ----------------------------------------------------------------- |
| `.dbstats` | `db`, `sqlite` | Statistik database SQLite (ukuran, auth keys, pesan, top command) |
| `.admin`   | —              | Kelola daftar nomor admin bot                                     |
| `.prefix`  | —              | Kelola prefix command bot                                         |
| `.eval`    | —              | Evaluasi ekspresi JavaScript/TypeScript (khusus admin)            |

## API & WebSocket Dashboard

| Method        | Endpoint           | Deskripsi                                               |
| ------------- | ------------------ | ------------------------------------------------------- |
| `GET`         | `/`                | Halaman Web Control Center (`src/FE/dashboard.html`)    |
| `WS`          | `/ws`              | Stream status bot, metrik sistem, dan log real-time     |
| `GET`         | `/api/status`      | Status koneksi, uptime, RAM, dan statistik SQLite       |
| `GET`         | `/api/commands`    | Daftar command beserta jumlah eksekusi                  |
| `GET`         | `/api/logs`        | Riwayat log terbaru                                     |
| `GET` / `PUT` | `/api/config`      | Baca atau perbarui `config.json` secara live            |
| `POST`        | `/api/bot/login`   | Mulai koneksi WhatsApp                                  |
| `POST`        | `/api/bot/pairing` | Minta Pairing Code (`{ "phoneNumber": "628xxx" }`)      |
| `POST`        | `/api/bot/restart` | Restart koneksi socket bot                              |
| `POST`        | `/api/bot/logout`  | Logout WhatsApp & bersihkan sesi SQLite                 |
| `POST`        | `/api/bot/send`    | Kirim pesan cepat (`{ "to": "628xxx", "text": "..." }`) |

## Struktur Proyek

```text
src/
├── index.ts                     # Entry point & graceful shutdown
├── env.d.ts                     # Deklarasi environment variables
├── lib/types/index.ts           # Tipe global (BotState, MessageCommands, dll.)
├── FE/
│   └── dashboard.html           # Control Center UI (dark glass + WebSocket)
└── BE/
    ├── core/
    │   ├── bot.ts               # Inisialisasi Baileys v7, loader command & event
    │   ├── config.ts            # Loader & updater config.json
    │   ├── constants.ts         # Daftar event Baileys
    │   ├── server.ts            # Bun.serve() HTTP API + WebSocket server
    │   └── sqlite-auth.ts       # Custom auth state berbasis bun:sqlite
    ├── events/
    │   ├── connection.update.ts # Handler QR, pairing code, & auto-reconnect
    │   └── messages.upsert.ts   # Router command + validasi admin (PN & LID)
    ├── services/
    │   ├── database.ts          # Koneksi SQLite (WAL) & statistik command
    │   ├── exif.ts              # Pure-TS WebP RIFF EXIF injector
    │   ├── media.ts             # Pipeline Bun.Image & FFmpeg
    │   ├── message-store.ts     # Message store SQLite + LRU cache + send queue
    │   └── quotable.ts          # Layanan random quote
    ├── utils/
    │   ├── logger.ts            # Logger terminal + ring buffer WebSocket
    │   └── whatsapp-helpers.ts  # Helper ekstraksi media & stiker
    └── commands/chat/
        ├── user/                # Command umum & grup
        └── admin/               # Command khusus admin
```

## Lisensi

ISC — © Erzy.sh

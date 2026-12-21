import type { CommandOptionHelp, MessageCommands } from "../../../../lib/types";
import { sock } from "../../../core/bot";
import { config } from "../../../core/config";
import { Messages } from "../../../services/message-store";

interface CommandGuide {
  summary: string;
  options?: CommandOptionHelp[];
  examples?: string[];
  notes?: string[];
}

const COMMAND_GUIDES: Record<string, CommandGuide> = {
  sticker: {
    summary:
      "Buat stiker statis, animasi, atau Native Sound Sticker dari gambar/video/URL.",
    options: [
      {
        flag: "crop / --crop / -c",
        desc: "Potong tengah (1:1 square) agar penuh tanpa ruang kosong.",
      },
      {
        flag: "sound / --sound / audio / -a",
        desc: "Pertahankan audio video sebagai Native WhatsApp Sound Sticker (🔊).",
      },
      {
        flag: "| Pack | Author",
        desc: "Kustomisasi nama pack & author EXIF stiker.",
      },
      {
        flag: "<URL>",
        desc: "Unduh gambar/video langsung dari tautan jika tidak melampirkan media.",
      },
    ],
    examples: [
      "{p}s (kirim/reply gambar atau video)",
      "{p}s crop | Meme | Sheva",
      "{p}s sound (reply video untuk jadi Sound Sticker bersuara)",
      "{p}s crop sound | Kocak | Erzy",
    ],
    notes: [
      "Durasi video otomatis disesuaikan (maks ~7 detik agar ringan).",
      "Bisa juga pakai alias {p}soundsticker untuk langsung mengaktifkan mode suara.",
    ],
  },
  mix: {
    summary:
      "Gabungkan gambar/video/stiker dengan audio custom (MP3/VN/video) jadi MP4 atau Sound Sticker.",
    options: [
      {
        flag: "sticker / s / --sticker",
        desc: "Output sebagai Native Sound Sticker (🔊) alih-alih video MP4.",
      },
      {
        flag: "crop / --crop / -c",
        desc: "Potong tengah 1:1 (khusus saat mode sticker).",
      },
      {
        flag: "| Pack | Author",
        desc: "Atur nama pack & author EXIF jika output berupa Sound Sticker.",
      },
      {
        flag: "cancel / batal",
        desc: "Batalkan sesi mix yang sedang menunggu langkah ke-2.",
      },
    ],
    examples: [
      "Langkah 1: Reply gambar/video/stiker dengan `{p}mix` (atau `{p}mix sticker crop`)",
      "Langkah 2: Reply VN / file MP3 / video bersuara dengan `{p}mix`",
      "Atau dibalik: reply audio dulu, lalu reply visualnya.",
      "`{p}mix cancel` untuk membatalkan sesi pending.",
    ],
    notes: [
      "Sesi pending otomatis hangus setelah 5 menit.",
      "Mode video menghasilkan MP4 full resolusi; mode sticker otomatis di-encode ke WebP + OGG Opus.",
    ],
  },
  tovid: {
    summary:
      "Ubah stiker animasi atau Sound Sticker kembali menjadi video MP4 (audio ikut terjaga!).",
    options: [
      {
        flag: "(reply stiker)",
        desc: "Wajib reply pesan stiker animasi atau Sound Sticker.",
      },
    ],
    examples: ["{p}tovid (reply stiker animasi atau Sound Sticker)"],
    notes: [
      "Jika stiker punya suara (Sound Sticker), audionya otomatis digabung ke MP4.",
    ],
  },
  toimg: {
    summary: "Ubah stiker statis menjadi gambar PNG kualitas penuh.",
    options: [
      {
        flag: "(reply stiker)",
        desc: "Reply pesan stiker yang ingin diubah ke gambar.",
      },
    ],
    examples: ["{p}toimg (reply stiker)"],
  },
  toaudio: {
    summary:
      "Ekstrak audio MP3 atau Voice Note (--vn) dari video maupun Sound Sticker (animasi/statis).",
    options: [
      {
        flag: "--vn",
        desc: "Kirim hasil audio sebagai Voice Note (PTT).",
      },
      {
        flag: "(reply video/stiker)",
        desc: "Reply video atau Sound Sticker (animasi/statis) untuk diambil suaranya.",
      },
    ],
    examples: [
      "{p}toaudio (reply video/stiker)",
      "{p}toaudio --vn (reply stiker)",
      "{p}mp3 (reply stiker)",
    ],
  },
  steal: {
    summary: "Ganti nama Pack & Author (EXIF) dari stiker yang sudah ada.",
    options: [
      {
        flag: "<Pack> | <Author>",
        desc: "Pisahkan nama pack dan author dengan tanda `|`.",
      },
    ],
    examples: [
      "{p}steal Pack Baru | Sheva (reply stiker)",
      "{p}wm Koleksi Ku | Erzy (reply stiker)",
    ],
  },
  qr: {
    summary: "Generate gambar QR Code dari teks atau tautan.",
    options: [
      {
        flag: "<teks/URL>",
        desc: "Teks atau link yang ingin dijadikan QR Code.",
      },
    ],
    examples: ["{p}qr https://erzysh.netlify.app", "{p}qr Halo dunia!"],
  },
  fetch: {
    summary:
      "Ambil data HTTP GET dari sebuah URL (JSON/teks/gambar) untuk inspeksi cepat.",
    options: [
      { flag: "<URL>", desc: "URL lengkap diawali http:// atau https://." },
    ],
    examples: ["{p}fetch https://api.github.com/zen"],
  },
  quote: {
    summary: "Kirim kutipan acak yang inspiratif.",
    examples: ["{p}quote"],
  },
  ping: {
    summary: "Cek latensi respon bot, uptime, RAM, dan versi Bun.",
    examples: ["{p}ping"],
  },
  groupinfo: {
    summary:
      "Tampilkan info lengkap grup (nama, jumlah anggota, admin, deskripsi).",
    examples: ["{p}groupinfo (di dalam grup)"],
  },
  tagall: {
    summary: "Mention semua anggota grup sekaligus (khusus di grup).",
    options: [
      {
        flag: "[pesan]",
        desc: "Pesan pengumuman opsional di atas daftar mention.",
      },
    ],
    examples: ["{p}tagall Rapat dimulai 10 menit lagi!"],
  },
  spam: {
    summary: "Kirim pesan berulang sejumlah tertentu (dibatasi aman).",
    options: [
      {
        flag: "<jumlah> <teks>",
        desc: "Jumlah pengulangan diikuti teks pesan.",
      },
    ],
    examples: ["{p}spam 3 Halo!"],
  },
  admin: {
    summary: "Kelola daftar admin bot langsung dari chat WhatsApp.",
    options: [
      { flag: "list", desc: "Lihat daftar nomor admin saat ini." },
      {
        flag: "add <nomor/@mention>",
        desc: "Tambah nomor/pengguna menjadi admin bot.",
      },
      {
        flag: "remove <nomor/@mention>",
        desc: "Hapus nomor/pengguna dari daftar admin.",
      },
    ],
    examples: [
      "{p}admin list",
      "{p}admin add 6281234567890",
      "{p}admin remove 6281234567890",
    ],
  },
  prefix: {
    summary: "Lihat atau ubah simbol prefix command bot secara langsung.",
    options: [
      { flag: "list", desc: "Tampilkan semua prefix yang aktif." },
      {
        flag: "add <simbol>",
        desc: "Tambah prefix baru (misal `!` atau `/`).",
      },
      { flag: "remove <simbol>", desc: "Hapus prefix yang tidak dipakai." },
    ],
    examples: ["{p}prefix list", "{p}prefix add !", "{p}prefix remove !"],
  },
  dbstats: {
    summary:
      "Tampilkan statistik database SQLite (`wabot.sqlite`), jumlah pesan, auth keys, & command populer.",
    examples: ["{p}dbstats"],
  },
  eval: {
    summary:
      "Jalankan ekspresi JavaScript/TypeScript secara langsung untuk debugging admin.",
    options: [
      {
        flag: "<kode>",
        desc: "Ekspresi JS/TS yang dieksekusi di konteks bot.",
      },
    ],
    examples: ["{p}eval 2 + 2", "{p}eval process.uptime()"],
  },
  inspect: {
    summary:
      "Universal debugger untuk segala jenis pesan WhatsApp (button, interactive, poll, stiker, dll.) tanpa wajib reply.",
    options: [
      {
        flag: "[nomor]",
        desc: "Inspect pesan terbaru ke-N di chat ini tanpa reply (default: 1 = pesan terakhir).",
      },
      {
        flag: "list [N]",
        desc: "Lihat daftar N pesan terbaru di chat ini beserta tipe proto-nya (maks 20).",
      },
      {
        flag: "watch [detik] [--silent]",
        desc: "Mode one-shot pasif: tangkap 1 pesan berikutnya yang masuk lalu otomatis mati (anti-spam).",
      },
      {
        flag: "id <messageId>",
        desc: "Inspect pesan spesifik dari SQLite berdasarkan ID-nya.",
      },
      {
        flag: "dumps | clear",
        desc: "Lihat daftar snapshot tersimpan (auto-prune maks 20) atau bersihkan `debug_inspect/`.",
      },
      {
        flag: "--nomedia",
        desc: "Lewati unduh media (hanya dump JSON & struktur proto).",
      },
    ],
    examples: [
      "{p}inspect (reply atau otomatis pesan terakhir)",
      "{p}inspect 2",
      "{p}inspect list",
      "{p}inspect watch 60 --silent",
      "{p}inspect dumps",
    ],
  },
  restart: {
    summary:
      "Restart layanan Wabot atau Ghost Agent tanpa merestart komputer/device (khusus admin).",
    options: [
      { flag: "wabot [device]", desc: "Flush auth & restart Wabot (default)." },
      {
        flag: "ghost [device]",
        desc: "Restart aplikasi Ghost Agent di host lokal atau device tertentu.",
      },
      { flag: "all", desc: "Restart Ghost Agent beserta sidecar Wabot." },
    ],
    examples: [
      "{p}restart",
      "{p}restart wabot",
      "{p}restart ghost",
      "{p}restart all",
    ],
  },
  update: {
    summary:
      "Cek & terapkan update terbaru untuk Wabot atau Ghost Agent (khusus admin).",
    options: [
      {
        flag: "wabot [device]",
        desc: "Jalankan git pull + bun install (jika perlu) lalu restart Wabot (default).",
      },
      {
        flag: "ghost [device]",
        desc: "Unduh binary Ghost Agent terbaru & restart aplikasinya.",
      },
      { flag: "all", desc: "Update Wabot dan Ghost Agent sekaligus." },
    ],
    examples: [
      "{p}update",
      "{p}update wabot",
      "{p}update ghost",
      "{p}update all",
    ],
  },
  cluster: {
    summary: "Pantau & kontrol multi-device failover Wabot ↔ Erzysh Ghost Hub.",
    options: [
      {
        flag: "status",
        desc: "Lihat device leader aktif, epoch, standby, auth keys, dan antrean outbox.",
      },
      {
        flag: "flush",
        desc: "Paksa unggah sesi auth_state terenkripsi terbaru ke Erzysh Hub.",
      },
      {
        flag: "pull",
        desc: "Tarik ulang konfigurasi bot (prefix, admin, stiker) terbaru dari web Erzysh.",
      },
      {
        flag: "handoff",
        desc: "Flush sesi & pindahkan hoster Wabot ke device standby secara halus.",
      },
    ],
    examples: [
      "{p}cluster",
      "{p}cluster flush",
      "{p}cluster pull",
      "{p}cluster handoff",
    ],
    notes: [
      "Semua pengaturan juga bisa dikontrol lewat web di https://erzysh.netlify.app/wabot.",
    ],
  },
  snipe: {
    summary:
      "Lihat kembali pesan yang sudah dihapus di chat ini atau kirim ulang media sekali lihat (view-once).",
    options: [
      {
        flag: "[nomor]",
        desc: "Lihat pesan terhapus urutan ke-N terbaru di chat ini (default: 1).",
      },
      {
        flag: "list",
        desc: "Tampilkan daftar 10 pesan terhapus terbaru di chat ini.",
      },
      {
        flag: "vo [nomor | list]",
        desc: "Kirim ulang gambar/video/VN sekali lihat (view-once) terbaru di chat ini (alias: viewonce, 1x, rvo).",
      },
      {
        flag: "(reply pesan sekali lihat)",
        desc: "Reply langsung pesan sekali lihat lalu ketik `{p}snipe` untuk langsung mengirim ulang.",
      },
      {
        flag: "clear [deleted|vo]",
        desc: "Bersihkan riwayat snipe di chat ini.",
      },
      {
        flag: "chats",
        desc: "(Khusus Admin/Owner) Tampilkan daftar semua chat (DM, grup, status) yang punya rekaman snipe beserta nomor singkat `#1`, `#2`, dst.",
      },
      {
        flag: "#<no> | <no_hp> [nomor | list | vo [nomor|list] | clear]",
        desc: "(Khusus Admin/Owner) Snipe pesan terhapus atau view-once dari chat lain (DM/grup/status).",
      },
    ],
    examples: [
      "{p}snipe",
      "{p}snipe 2",
      "{p}snipe list",
      "{p}snipe vo",
      "{p}snipe vo list",
      "{p}snipe (sambil reply foto/video sekali lihat)",
      "{p}snipe chats",
      "{p}snipe #1 list",
      "{p}snipe #1",
      "{p}snipe #1 vo",
      "{p}snipe 08123456789",
    ],
    notes: [
      "Pesan terhapus (termasuk stiker statis, animasi, dan Sound Sticker) serta media sekali lihat disimpan ke SQLite (maks 100 per kategori per chat).",
      "Stiker yang dihapus langsung di-cache lokal dan otomatis dikirim ulang sebagai stiker (lengkap dengan suaranya jika Sound Sticker).",
      "Mode lintas-chat (`{p}snipe <no_hp> ...`) dibatasi khusus untuk admin/owner bot dan otomatis memeriksa mapping PN/LID Baileys v7.",
    ],
  },
  erzysh: {
    summary:
      "Lihat jadwal kuliah hari ini & daftar tugas aktif dari Erzysh langsung di WhatsApp.",
    options: [
      {
        flag: "overview",
        desc: "Ringkasan jadwal hari ini + tugas mendesak (default).",
      },
      { flag: "jadwal", desc: "Fokus menampilkan jadwal kuliah hari ini." },
      {
        flag: "tugas",
        desc: "Fokus menampilkan daftar tugas & deadline aktif.",
      },
    ],
    examples: ["{p}erzysh", "{p}jadwal", "{p}tugas"],
  },
  mcp: {
    summary: "Akses langsung seluruh tool MCP Website Erzysh & Ghost Agent.",
    options: [
      { flag: "status", desc: "Cek konektivitas MCP Hub & jumlah tool aktif." },
      {
        flag: "list [profile]",
        desc: "Lihat daftar tool (profile: all, website, desktop, mobile, academic, coding).",
      },
      {
        flag: "info <tool>",
        desc: "Lihat deskripsi & input schema JSON dari sebuah tool.",
      },
      {
        flag: "call <tool> [json]",
        desc: "Jalankan tool MCP langsung dengan argumen JSON.",
      },
    ],
    examples: [
      "{p}mcp status",
      "{p}mcp list website",
      "{p}mcp info list_devices",
      '{p}mcp call list_devices {"onlyOnline":true}',
    ],
  },
  info: {
    summary:
      "Menampilkan info lengkap Wabot (versi, host, uptime, RAM, SQLite, & status login Erzysh kamu).",
    examples: ["{p}info", "{p}about"],
  },
  login: {
    summary:
      "Login akun Erzysh (khusus DM). Wajib untuk fitur Erzysh & otomatis aktifkan akses admin jika akun admin.",
    options: [
      {
        flag: "<username> <password>",
        desc: "Kredensial akun Erzysh kamu (hanya bisa di chat pribadi / DM).",
      },
    ],
    examples: ["{p}login erzysh passwordkamu"],
  },
  register: {
    summary: "Daftar akun Erzysh baru (khusus DM) lalu otomatis login.",
    options: [
      {
        flag: "<username> <password>",
        desc: "Username & password untuk akun baru.",
      },
    ],
    examples: ["{p}register usernamebaru passwordku"],
  },
  logout: {
    summary: "Keluar dari sesi akun Erzysh di WhatsApp ini.",
    examples: ["{p}logout"],
  },
  profile: {
    summary: "Lihat atau edit profil akun Erzysh yang sedang login.",
    options: [
      {
        flag: "refresh",
        desc: "Sinkronkan ulang profil & role dari server Erzysh.",
      },
      {
        flag: "edit <bio|title|email> <nilai>",
        desc: "Perbarui bio, title, atau email profil Erzysh.",
      },
    ],
    examples: [
      "{p}profile",
      "{p}profile refresh",
      "{p}profile edit bio Teknik Sipil",
    ],
  },
  ghost: {
    summary:
      "Kontrol cepat perangkat Ghost Agent tanpa token AI (device, screenshot, folder, baca/ambil file, shell, notifikasi).",
    options: [
      {
        flag: "list [--online]",
        desc: "Daftar semua PC/laptop/HP beserta RAM & baterai (alias: {p}devices).",
      },
      {
        flag: "ls [device |] <path>",
        desc: "Lihat isi folder di PC (alias: {p}ls).",
      },
      {
        flag: "find [device |] <glob>",
        desc: "Cari file dengan pola glob (alias: {p}findfile).",
      },
      {
        flag: "read [device |] <path> [start-end]",
        desc: "Baca isi file teks dari PC (alias: {p}read).",
      },
      {
        flag: "getfile [device |] <path>",
        desc: "Ambil file/folder dari PC dan kirim langsung ke WA atau link download (alias: {p}getfile).",
      },
      {
        flag: "screen [device]",
        desc: "Ambil screenshot layar dan kirim langsung ke WA (alias: {p}screen).",
      },
      {
        flag: "run [device |] <cmd>",
        desc: "Jalankan command shell di desktop online (alias: {p}run).",
      },
      {
        flag: "notify [device |] <judul> | <pesan>",
        desc: "Kirim notifikasi lokal ke device (alias: {p}notify).",
      },
      {
        flag: "info [device]",
        desc: "Cek telemetri hardware live dari device.",
      },
    ],
    examples: [
      "{p}devices",
      "{p}ls C:\\Users\\User\\Documents",
      "{p}getfile C:\\Users\\User\\Documents\\laporan.pdf",
      "{p}screen",
      "{p}run git status",
    ],
  },
  site: {
    summary:
      "Shortcut MCP Website Erzysh (Smart Notebook, cek kuota XL, Vercel deploy, health).",
    options: [
      { flag: "health", desc: "Cek kesehatan server & integrasi Erzysh." },
      {
        flag: "deploy",
        desc: "Cek status deployment Vercel terbaru (alias: {p}deploy).",
      },
      { flag: "kuota [nomor]", desc: "Cek sisa kuota XL (alias: {p}kuota)." },
      {
        flag: "note [cari]",
        desc: "Cari/lihat catatan Smart Notebook (alias: {p}note).",
      },
      {
        flag: "note add <judul> | <isi>",
        desc: "Buat catatan baru di Smart Notebook.",
      },
    ],
    examples: [
      "{p}deploy",
      "{p}kuota",
      "{p}note",
      "{p}note add Ide | Integrasi MCP Wabot",
    ],
  },
  ai: {
    summary:
      "Asisten AI Gemini (REST & Live API gemini-4-live) + MCP tool calling + input/output Voice Note.",
    options: [
      {
        flag: "--live",
        desc: "Paksa pakai Gemini Live API (gemini-4-live, unlimited RPM).",
      },
      {
        flag: "--audio / --vn",
        desc: "Balas dalam bentuk Voice Note (suara AI) + transkrip.",
      },
      {
        flag: "--voice=<Nama>",
        desc: "Pilih suara preset (Kore, Puck, Charon, Fenrir, Aoede, Leda, Zephyr, dll).",
      },
      {
        flag: "--model=<id>",
        desc: "Override model Gemini untuk perintah ini saja.",
      },
      {
        flag: "--profile=<nama>",
        desc: "Batasi tool ke profile tertentu (all, website, desktop, mobile, academic).",
      },
      {
        flag: "--allow-write",
        desc: "Izinkan tool mutasi/shell (default read-only demi keamanan).",
      },
      {
        flag: "voices",
        desc: "Tampilkan daftar suara preset yang tersedia.",
      },
    ],
    examples: [
      "{p}ai --live cek device apa saja yang online",
      "{p}ai --voice=Puck ucapkan selamat malam ke semuanya!",
      "{p}say Halo, ini suara dari Gemini 4 Live!",
      "(Reply VN) {p}ai --audio",
      "{p}ai voices",
    ],
    notes: [
      "Bisa set default ke Live API lewat `{p}env set GEMINI_MODEL gemini-4-live` (di DM) atau halaman /wabot.",
    ],
  },
  env: {
    summary:
      "Atur .env Wabot secara live & sinkron terenkripsi dengan website Erzysh (/wabot).",
    options: [
      {
        flag: "list",
        desc: "Lihat daftar key .env beserta status & nilai ter-masking.",
      },
      {
        flag: "set <KEY> <VALUE>",
        desc: "Simpan & aktifkan live (khusus DM / personal chat).",
      },
      { flag: "del <KEY>", desc: "Hapus key dari lokal & cloud (khusus DM)." },
      { flag: "pull", desc: "Tarik ulang .env terbaru dari website Erzysh." },
    ],
    examples: [
      "{p}env list",
      "{p}env set GEMINI_API_KEY AIzaSy...",
      "{p}env set GEMINI_MODEL gemini-2.5-flash",
      "{p}env del ERZYSH_MCP_TOKEN",
    ],
  },
  help: {
    summary:
      "Menampilkan daftar seluruh command atau panduan detail lengkap suatu command.",
    options: [
      {
        flag: "[nama_command]",
        desc: "Nama atau alias command untuk melihat opsi, flag, & contoh.",
      },
    ],
    examples: ["{p}help", "{p}help sticker", "{p}help mix", "{p}help cluster"],
  },
};

export default {
  name: "help",
  description:
    "Menampilkan daftar command beserta ringkasan atau panduan lengkap (opsi, flag, contoh) untuk command tertentu.",
  aliases: ["menu", "h"],
  category: ["chat", "group"],
  usage: "help [nama_command]",

  async execute(_message, args, chat) {
    const p = config.prefix[0] || ".";
    const commands = sock.commands;

    if (args.length === 0) {
      const mediaNames = new Set([
        "sticker",
        "toimg",
        "tovid",
        "steal",
        "toaudio",
        "mix",
        "qr",
      ]);
      const erzyshNames = new Set([
        "cluster",
        "erzysh",
        "login",
        "register",
        "logout",
        "profile",
        "mcp",
        "ghost",
        "site",
        "ai",
        "env",
      ]);
      const groups: Record<string, MessageCommands[]> = {
        "🌐 Integrasi Erzysh & MCP": [],
        "🎨 Media & Stiker": [],
        "🧰 Utilitas & Grup": [],
        "🔑 Admin Only": [],
      };

      const seen = new Set<string>();
      for (const cmd of commands.values()) {
        if (seen.has(cmd.name)) continue;
        seen.add(cmd.name);

        if (erzyshNames.has(cmd.name)) {
          groups["🌐 Integrasi Erzysh & MCP"].push(cmd);
        } else if (cmd.isAdminCommand) {
          groups["🔑 Admin Only"].push(cmd);
        } else if (mediaNames.has(cmd.name)) {
          groups["🎨 Media & Stiker"].push(cmd);
        } else {
          groups["🧰 Utilitas & Grup"].push(cmd);
        }
      }

      let helpText = `*🤖 Wabot v2 — Panduan Command*\n`;
      helpText += `_Prefix aktif:_ \`${config.prefix.join("`, `")}\`  |  _Bun v${Bun.version}_\n\n`;

      for (const [label, list] of Object.entries(groups)) {
        if (list.length === 0) continue;
        list.sort((a, b) => a.name.localeCompare(b.name));
        helpText += `╭─「 *${label}* 」\n`;
        for (const cmd of list) {
          const guide = COMMAND_GUIDES[cmd.name];
          const shortDesc = guide?.summary || cmd.description;
          const aliasTag = cmd.aliases?.length
            ? ` _(${cmd.aliases.slice(0, 2).join(", ")})_`
            : "";
          helpText += `├ \`${p}${cmd.name}\`${aliasTag}\n`;
          helpText += `│   ↳ ${shortDesc}\n`;
        }
        helpText += `╰─\n\n`;
      }

      helpText += `💡 *Cara lihat detail, flag & contoh:*\n`;
      helpText += `Ketik \`${p}help <command>\` — contoh: \`${p}help sticker\` atau \`${p}help mix\``;
      await Messages.send(chat.id, { text: helpText });
      return;
    }

    const commandName = args[0].toLowerCase().replace(/^[./!]/, "");
    const command = commands.get(commandName);

    if (!command) {
      await Messages.send(chat.id, {
        text: `> _*Command tidak ditemukan:* \`${commandName}\`_\nKetik \`${p}help\` untuk melihat semua command yang tersedia.`,
      });
      return;
    }

    const guide = COMMAND_GUIDES[command.name];
    const options = command.options?.length ? command.options : guide?.options;
    const examples = command.examples?.length
      ? command.examples
      : guide?.examples;
    const notes = command.notes?.length ? command.notes : guide?.notes;

    let detailText = `╭─「 *Panduan: ${p}${command.name}* 」\n`;
    detailText += `├ 📝 *Fungsi:* ${guide?.summary || command.description}\n`;

    if (command.aliases?.length) {
      detailText += `├ 🔄 *Alias:* \`${command.aliases.map((a) => `${p}${a}`).join("`, `")}\`\n`;
    }
    if (command.usage) {
      detailText += `├ 💡 *Sintaks:* \`${p}${command.usage}\`\n`;
    }
    if (command.category?.length) {
      detailText += `├ 📁 *Area:* ${command.category.join(", ")}\n`;
    }
    if (command.isAdminCommand) {
      detailText += `├ 🔑 *Akses:* Admin Only\n`;
    }

    if (options?.length) {
      detailText += `│\n├ ⚙️ *Opsi & Parameter:*\n`;
      for (const opt of options) {
        detailText += `│  • \`${opt.flag}\` — ${opt.desc}\n`;
      }
    }

    if (examples?.length) {
      detailText += `│\n├ 🧪 *Contoh Pemakaian:*\n`;
      for (const ex of examples) {
        detailText += `│  ▸ ${ex.replace(/\{p\}/g, p)}\n`;
      }
    }

    if (notes?.length) {
      detailText += `│\n├ 📌 *Catatan:*\n`;
      for (const note of notes) {
        detailText += `│  - ${note.replace(/\{p\}/g, p)}\n`;
      }
    }

    detailText += `╰───「 *Erzy.sh Wabot v2* 」`;

    await Messages.send(chat.id, { text: detailText });
  },
} as MessageCommands;

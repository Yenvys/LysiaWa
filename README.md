# Lysia - WhatsApp Bot

Lysia adalah bot WhatsApp multi-fitur berbasis Node.js (ESM) menggunakan **Baileys** dan **SQLite** (`better-sqlite3`). Arsitektur *plugin-based* mendukung hot-reload plugin tanpa restart penuh, dilengkapi halaman **Web Direktori Grup** bawaan.

## Fitur Utama

| Kategori | Fitur |
|----------|-------|
| **AI** | Google Gemini (`.gemini`), DeepSeek (`.deepseek`), Claude AI (`.claude`), Web/Text Summarizer (`.summarize`) |
| **Downloader** | YouTube (`ytdl` & `play` dengan `yt-dlp` + `yt-search` + fallback), Auto-Downloader (`autodl`), TikTok, Instagram, Threads, Facebook, Twitter/X, MediaFire, Pixeldrain, Krakenfiles, Mp4Upload |
| **Search** | Google News, Google Image, Google Scholar, Google Lens, Wikipedia, Pinterest, Spotify, Apple Music, Sticker.ly, iQIYI, WeTV, LK21, Loklok |
| **Grup** | Direktori Web (`.webgc`), Revoke Link (`.revoke`), Autoclose, Antilink, Antidelete, Antiraid, Welcome & Goodbye, Leaderboard, Mute/Unmute |
| **Games** | Chess, Math Quiz, Tebak Gambar, Tebak Kata, Tetris, TicTacToe |
| **RPG** | Profil, Wallet & Bank, Market & Inventory, Bursa Kerja, Interview & Kerja |
| **Tools** | Reminder (`remind`), Catatan/Vault (`note`), Sticker/StickerPack/Crop, Audio Sticker (`saudio`), Brat/QC/SMeme, HD Img/Vid, RemoveBG, OCR, Transcribe, TTS, Translate, Compress/Convert Media, Speedtest |
| **Owner** | AI Coding Agent streaming + lanjut chat via reply (`ai`/`agent`), Git Manager (`git`), Eval, Exec (Sandbox Read-Only), File Manager (`data/storage/doc`), Broadcast, Mode, Prefix, Whitelist |
| **Web & Sistem** | Portal web grup publik & daftar perintah (`src/web/`), Plugin hot-reload, Socket watchdog reconnect, Rate limiting, Auto-backup database harian, `npm run check` |

## Persyaratan

- **Node.js** v20+ (direkomendasikan v22 LTS)
- **Git**
- **FFmpeg** (otomatis tersedia via `@ffmpeg-installer/ffmpeg` untuk konversi media & `yt-dlp`)

## Cara Instalasi

### 1. Clone & Install

```bash
git clone https://github.com/Yenvys/LysiaWa.git
cd LysiaWa
npm install --omit=dev --no-audit --no-fund
```

### 2. Konfigurasi Environment

```bash
cp .env.example .env
```

Edit `.env` sesuai kebutuhan:

```env
OWNER_NUMBERS=628...
PAIRING_NUMBER=628...
PREFIX=.
GEMINI_API_KEY=your_gemini_api_key
GEMINI_MODEL=gemini-2.0-flash

# Opsional: GitHub PAT untuk .git push & port website direktori grup
GITHUB_TOKEN=
WEB_ENABLED=true
WEB_PORT=3000
```

*(Kredensial opsional seperti token DeepSeek (`.ds settoken`), cookie Claude (`.claude setcookie`), dan `GITHUB_TOKEN` (`.git settoken`) juga dapat diatur langsung lewat WhatsApp.)*

### 3. Jalankan & Verifikasi Bot

```bash
# Cek syntax, import plugin, duplikasi command, & schema DB
npm run check

# Development (auto-restart)
npm run dev

# Production
npm start
```

Saat pertama kali berjalan tanpa sesi, pilih metode login:
1. **Pairing Code**: Masukkan nomor WA, lalu input kode di WhatsApp > Tautkan Perangkat
2. **QR Code**: Scan QR code dari terminal

Saat bot aktif, halaman direktori web otomatis berjalan di `http://localhost:3000` (atau mengikuti `WEB_PORT` / `SERVER_PORT` pada panel hosting). Admin grup dapat mengatur visibilitas grup tambahan di web menggunakan perintah `.webgc on` dan `.webgc off`.

## Struktur Folder

```
├── main.js              # Entry point, watchdog socket & inisialisasi web server
├── plugins/             # Semua command/fitur bot
│   ├── ai/              # Claude, DeepSeek, Gemini, Summarize
│   ├── class/           # Manajemen PR & Alert jadwal
│   ├── downloader/      # YouTube, AutoDL, Sosmed & Filehost
│   ├── general/         # Menu (Lysia Menu), info, ping
│   ├── group/           # Moderasi, revoke link, webgc, automasi & profil grup
│   ├── owner/           # AI Agent, Git manager, Eval/Exec, System
│   ├── rpg/             # Sistem game RPG
│   ├── search/          # Search & streaming engines
│   └── tools/           # Reminder, Note, Sticker, Media & AI tools
├── scripts/             # Skrip verifikasi (ci-check.mjs)
├── src/                 # Core library
│   ├── paths.js         # Pusat path folder data/ & auto-migrasi
│   ├── config.js        # Konfigurasi bot (nama, prefix, mode, grup utama)
│   ├── handler.js       # Plugin loader, hot-reload & message router
│   ├── client.js        # Baileys socket & reconnect lifecycle
│   ├── serialize.js     # Message serializer
│   ├── database.js      # SQLite database & auto-backup
│   ├── helper.js        # Media processing & message store
│   ├── button.js        # Interactive button builder
│   ├── defender.js      # Group protection / anti-raid
│   ├── omdown.js        # Multi-platform media downloader client
│   ├── logger.js        # Console logger
│   ├── response.js      # Standardized response templates
│   ├── utils.js         # Utility functions & persona WhatsApp
│   ├── web/             # Server HTTP & tampilan web direktori grup (public/)
│   ├── lib/             # WebP, Sticker.ly, StickerPack, Blacklist helpers
│   ├── rpg/             # RPG core & schema SQLite
│   └── scrape/          # Claude, DeepSeek, YTMusic, yt-dlp, RemoveBG scrapers
└── data/                # Runtime data (gitignored, auto-managed via src/paths.js)
    ├── config/          # settings, agent_config, defense, token & cookie AI/GitHub
    ├── core/            # session_*/ WA, database.db (+ backups), store.json
    ├── storage/         # history/, notes_media/, tugas/, doc/
    └── cache/           # tmp/, bin/ (binary yt-dlp)
```

## Keamanan & Stabilitas

- **Sandboxed AI Agent (`ai` / `agent`)**: Mendukung streaming langkah real-time & lanjut obrolan via reply khusus Owner. Bebas membaca struktur bot (`src/`, `main.js`), diblokir dari `.env`/`data/`, dan hanya diizinkan mengedit plugin non-owner (`plugins/<kategori>/<nama>.js`) dengan verifikasi `npm run check` + rollback otomatis jika gagal
- **Sandboxed Exec (`$`)**: Terminal owner mode read-only allowlist tanpa shell interpreter
- **Isolated File Manager (`fm`)**: Akses file dibatasi ke `data/storage/doc/`
- **Socket Watchdog**: Deteksi otomatis zombie socket & auto-reconnect bersih tanpa kehilangan event
- **Auto-Backup**: Database SQLite otomatis di-backup setiap 24 jam (maks 7 backup terakhir)

## License

MIT © [Yenvys](https://github.com/Yenvys)

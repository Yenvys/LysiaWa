<h1 align="center">Lysia</h1>

<p align="center"><strong>Bot WhatsApp serbaguna</strong></p>

## Tentang

**Lysia** adalah bot WhatsApp berbasis Node.js (ESM), [Baileys](https://github.com/WhiskeySockets/Baileys), dan SQLite. Bot ini bisa ngobrol dengan AI, mengunduh media, membuat stiker, menjaga grup, sampai menjalankan game RPG.

Setiap perintah adalah satu plugin di folder `plugins/`. Plugin baru atau yang diubah langsung terbaca tanpa restart. Lysia juga membawa halaman web berisi direktori grup dan daftar perintah.

> [!WARNING]
> ### Important Warning
> **Lysia tidak berafiliasi dengan WhatsApp, Meta, atau pihak terkait mana pun.** Proyek ini adalah perangkat lunak sumber terbuka yang dibuat untuk tujuan edukasi dan pengembangan.
>
> Bot ini menggunakan **API WhatsApp tidak resmi**, yang berarti akun WhatsApp Anda **berpotensi diblokir** oleh WhatsApp. Gunakan dengan bijak dan di bawah tanggung jawab Anda sendiri.
>
> Kami tidak bertanggung jawab atas penyalahgunaan, kerusakan, atau pemblokiran akun yang mungkin terjadi.

## Fitur

| Kategori | Isi |
| --- | --- |
| **AI** | Gemini (`.gemini`) dan ChatGPT (`.gpt`) tanpa API key, chat lewat API (`.chat`), Claude (`.claude`), ringkas teks atau web (`.summarize`) |
| **Downloader** | YouTube (`.play`, `.ytdl`), TikTok, Instagram, Facebook, X, Threads, unduh otomatis dari tautan (`.autodl`) |
| **Media** | HD foto (`.hd`) dan video (`.hdvid`), hapus background (`.removebg`), hapus watermark (`.unwatermark`), kompres, konversi |
| **Stiker** | Foto atau video jadi stiker (`.sticker`), `.brat`, `.qc`, `.smeme`, ganti nama pack (`.wm`) |
| **Pencarian** | Google, Google Lens, gambar, jurnal, Wikipedia, Pinterest, lirik, Spotify, film |
| **Grup** | Antilink dan antidelete (`.anti`), welcome dan goodbye, tutup grup terjadwal (`.autoclose`), hidetag, kick, mute, reset tautan |
| **RPG dan game** | Kerja, bisnis, pasar, saham, keluarga, TicTacToe, tebak gambar, tebak kata, kuis matematika |
| **Alat** | Pengingat (`.remind`), catatan (`.note`), terjemahan, OCR, transkrip suara, teks ke suara, screenshot web |
| **Owner** | AI pengubah kode bot (`.ai`), git, eval, exec, broadcast, whitelist, pengaturan bot |

Daftar lengkapnya ada di `.menu`, dan `.menu <perintah>` menampilkan detail satu perintah.

## Instalasi

Yang dibutuhkan: **Node.js 20 ke atas** (disarankan 22) dan **Git**. FFmpeg ikut terpasang otomatis.

**1. Unduh dan pasang**

```bash
git clone https://github.com/Yenvys/LysiaWa.git
cd LysiaWa
npm install
```

**2. Atur konfigurasi**

```bash
cp .env.example .env
```

| Variabel di `.env` | Keterangan |
| --- | --- |
| `OWNER_NUMBERS` | Nomor owner, format `628...`, pisahkan dengan koma jika lebih dari satu |
| `PAIRING_NUMBER` | Nomor bot untuk login dengan pairing code |
| `GEMINI_API_KEY` | Opsional, untuk `.chat` dan beberapa fitur AI lain |
| `GITHUB_TOKEN` | Opsional, untuk `.git push` |
| `WEB_ENABLED`, `WEB_PORT` | Opsional, halaman web (bawaan: aktif di port 3000) |

Ganti juga `ownerNumbers` di `src/config.js` dengan nomormu, karena nomor di sana selalu dianggap owner. Nama bot dan nama pack stiker juga diatur di file itu.

**3. Jalankan**

| Perintah | Kegunaan |
| --- | --- |
| `npm start` | Menjalankan bot |
| `npm run dev` | Menjalankan bot, restart otomatis saat kode berubah |
| `npm run check` | Mengecek semua plugin dan menjalankan tes |

Saat pertama kali jalan, terminal menanyakan cara login:

- **Pairing code**: masukkan kode yang muncul di WhatsApp > Perangkat Tertaut > Tautkan dengan nomor telepon.
- **QR code**: pindai dari WhatsApp > Perangkat Tertaut.

Awalnya bot hanya merespons owner. Ketik `.mode public` supaya semua orang bisa memakainya, dan `.setprefix` untuk mengganti awalan perintah.

## Membuat Perintah Baru

Buat file `.js` di dalam folder `plugins/`, misalnya `plugins/tools/halo.js`:

```javascript
export default {
  cmd: ["halo", "hai"],
  category: "tools",
  desc: "Menyapa pengguna",
  exec: async (m, { sock, args, query }) => {
    await m.reply(`Halo, ${query || m.pushName}!`);
  },
};
```

Simpan, lalu coba `.halo Budi`. Bot akan menjawab "Halo, Budi!".

| Bagian | Isi |
| --- | --- |
| `cmd` | Nama perintah, sisanya alias. Tidak boleh sama dengan perintah lain |
| `category` | Kelompoknya di `.menu` |
| `desc` | Penjelasan singkat di `.menu` |
| `query` | Semua teks setelah nama perintah |
| `args` | Teks yang sama, dipecah per kata |
| `m.reply(teks)`, `m.react(emoji)` | Membalas atau memberi reaksi ke pesan |
| `m.quoted` | Pesan yang di-reply, kosong kalau tidak ada |
| `m.download()`, `m.quoted.download()` | Mengunduh foto, video, atau file dari pesan |
| `sock` | Koneksi Baileys, untuk hal lain seperti `sock.sendMessage` |

Untuk membatasi siapa yang boleh memakai, taruh baris yang diperlukan di awal `exec`:

```javascript
import { res } from "../../src/response.js"; // di paling atas file

if (!m.isOwner) return m.reply(res.owner); // khusus owner
if (!m.isGroup) return m.reply(res.group); // khusus grup
if (!m.isOwner && !m.isAdmin) return m.reply(res.admin); // khusus admin grup
if (!m.isBotAdmin) return m.reply(res.botAdmin); // bot harus admin
```

Satu perintah satu file. Kode yang dipakai beberapa perintah ditaruh di `src/lib/`.

Perintah gabungan seperti `.anti` dan `.film` juga punya satu file untuk tiap bagiannya. Misalnya `antilink.js` memakai `export const antilinkPlugin`, lalu diimpor oleh `anti.js`.

Setelah selesai, jalankan `npm run check` untuk memastikan tidak ada yang salah tulis atau nama perintah yang bentrok.

## Struktur Folder

```
main.js      Titik mulai bot
plugins/     Semua perintah, dikelompokkan per kategori
src/         Inti bot: koneksi, pembaca pesan, database, pengaturan
  lib/       Fungsi bersama untuk stiker, media, dan AI
  rpg/       Data dan aturan game RPG
  scrape/    Pengambil data dari situs luar
  web/       Halaman web
scripts/     Pengecekan yang dijalankan npm run check
data/        Sesi login, database, dan file sementara (tidak ikut ke git)
```

## Keamanan dan Stabilitas

- Bot menyambung ulang sendiri kalau koneksi WhatsApp putus diam-diam.
- Database dicadangkan otomatis setiap hari, 7 cadangan terakhir disimpan.
- `.ai` hanya bisa mengubah plugin non-owner, dan perubahannya dibatalkan kalau pengecekannya gagal.
- `.exec` memblokir operator shell dan file sensitif. `.eval` tidak dibatasi, jadi pastikan nomor owner benar.
- Jangan bagikan folder `data/` dan file `.env`, karena berisi sesi login dan kunci API.

## Lisensi

MIT © [Yenvys](https://github.com/Yenvys)

<h1 align="center">Lysia</h1>

<p align="center"><strong>Bot WhatsApp serbaguna</strong></p>

## 📖 Tentang

**Lysia** adalah bot WhatsApp berbasis Node.js, [Baileys](https://github.com/WhiskeySockets/Baileys), dan SQLite. Setiap perintah adalah satu plugin, jadi fitur baru bisa ditambah tanpa restart.

> [!WARNING]
> ### ⚠️ Important Warning
> **Lysia tidak berafiliasi dengan WhatsApp, Meta, atau pihak terkait mana pun.** Proyek ini adalah perangkat lunak sumber terbuka yang dibuat untuk tujuan edukasi dan pengembangan.
>
> Bot ini menggunakan **API WhatsApp tidak resmi**, yang berarti akun WhatsApp Anda **berpotensi diblokir** oleh WhatsApp. Gunakan dengan bijak dan di bawah tanggung jawab Anda sendiri.
>
> Kami tidak bertanggung jawab atas penyalahgunaan, kerusakan, atau pemblokiran akun yang mungkin terjadi.

## ✨ Fitur

- **AI**: Gemini dan ChatGPT tanpa API key, Claude, ringkas teks/web
- **Downloader**: YouTube, TikTok, Instagram, Facebook, X, Threads, MediaFire
- **Stiker & media**: pembuat stiker, HD foto/video, hapus background, konversi
- **Grup**: antilink, antidelete, welcome, direktori grup di web
- **Hiburan**: RPG, TicTacToe, tebak gambar, tebak kata
- **Lainnya**: pencarian, pengingat, catatan, terjemahan

Daftar lengkapnya ada di perintah `.menu`.

## 🚀 Instalasi

Butuh **Node.js 20+** (disarankan 22) dan **Git**. FFmpeg ikut terpasang otomatis.

```bash
git clone https://github.com/Yenvys/LysiaWa.git
cd LysiaWa
npm install
cp .env.example .env
```

Lalu isi `.env`:

| Variabel | Keterangan |
| --- | --- |
| `OWNER_NUMBERS` | Nomor owner, format `628...`, pisahkan dengan koma jika lebih dari satu |
| `PAIRING_NUMBER` | Nomor bot untuk login dengan pairing code |
| `GEMINI_API_KEY` | Opsional, untuk `.chat` dan beberapa fitur AI lain |
| `WEB_ENABLED`, `WEB_PORT` | Opsional, web direktori grup (bawaan: aktif di port 3000) |

Ganti juga `ownerNumbers` di `src/config.js` dengan nomormu, karena nomor di sana selalu dianggap owner.

## ▶️ Menjalankan

| Perintah | Kegunaan |
| --- | --- |
| `npm start` | Menjalankan bot |
| `npm run dev` | Menjalankan bot, restart otomatis saat kode berubah |
| `npm run check` | Mengecek semua plugin dan menjalankan tes |

Saat pertama kali jalan, pilih login dengan **pairing code** atau **QR** di terminal, lalu buka WhatsApp > Perangkat Tertaut.

Awalnya bot hanya merespons owner. Ketik `.mode public` supaya semua orang bisa memakainya.

## 🛠️ Membuat Perintah Baru

Buat file `.js` di dalam folder `plugins/`, misalnya `plugins/tools/halo.js`:

```javascript
export default {
  cmd: ["halo", "hai"], // nama perintah, sisanya alias
  category: "tools", // kelompok di .menu
  desc: "Menyapa pengguna",
  exec: async (m, { sock, args, query }) => {
    await m.react("👋");
    await m.reply(`Halo, ${query || m.pushName}!`);
  },
};
```

Simpan, lalu coba `.halo Budi`. Isi `query` adalah `"Budi"`, dan `args` adalah isi yang sama per kata.

Untuk membatasi siapa yang boleh memakai, taruh baris yang diperlukan di awal `exec`:

```javascript
import { res } from "../../src/response.js"; // di paling atas file

if (!m.isOwner) return m.reply(res.owner); // khusus owner
if (!m.isGroup) return m.reply(res.group); // khusus grup
if (!m.isOwner && !m.isAdmin) return m.reply(res.admin); // khusus admin grup
if (!m.isBotAdmin) return m.reply(res.botAdmin); // bot harus admin
```

Nama perintah tidak boleh sama dengan yang sudah ada. `npm run check` akan memberi tahu kalau bentrok.

## 📄 Lisensi

MIT © [Yenvys](https://github.com/Yenvys)

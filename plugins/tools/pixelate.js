import sharp from "sharp";
import { downloadMediaMessage } from "baileys";
import { res } from "../../src/response.js";

async function getMediaBuffer(m, q) {
  return (
    (await q.download?.()) ||
    (await downloadMediaMessage(
      { key: m.quoted ? { id: m.quoted.id, remoteJid: m.from } : m.key, message: q.message || q },
      "buffer"
    ).catch(() => null))
  );
}

async function pixelateImage(buffer, blockSize, eightBit) {
  const meta = await sharp(buffer).metadata();
  const width = meta.width || 0;
  const height = meta.height || 0;
  if (!width || !height) throw new Error("Ukuran gambar tidak terbaca.");

  const smallW = Math.max(1, Math.round(width / blockSize));
  const smallH = Math.max(1, Math.round(height / blockSize));

  let small = sharp(buffer)
    .flatten({ background: "#ffffff" })
    .resize(smallW, smallH, { kernel: sharp.kernel.nearest, fit: "fill" });

  if (eightBit) {
    // Palet 16 warna tanpa dithering agar warna blok terlihat kotak-kotak
    small = small.png({ palette: true, colours: 16, dither: 0 });
  } else {
    small = small.jpeg({ quality: 90 });
  }
  const smallBuf = await small.toBuffer();

  return await sharp(smallBuf)
    .resize(width, height, { kernel: sharp.kernel.nearest, fit: "fill" })
    .jpeg({ quality: 92 })
    .toBuffer();
}

const pixelate = {
  cmd: ["pixelate", "pixel", "pixelar", "burik", "pecah", "lowres", "8bit", "pixel8"],
  category: "tools",
  desc: "Menurunkan resolusi gambar jadi pecah-pecah ala 8-bit (pixelate + palet 16 warna)",
  exec: async (m, { sock, args, command }) => {
    const q = m.quoted || m;
    const mime = (q.msg || q).mimetype || q.mimetype || "";

    if (!/image/.test(mime)) {
      return m.reply(
        res.format(
          m.prefix,
          command,
          "[ukuran blok 2-100]",
          "Kirim atau balas (reply) gambar yang ingin dibuat pecah-pecah.\nContoh: reply gambar lalu ketik `." + command + " 20`\nSemakin besar angka, semakin kasar pixel-nya.\nGunakan `.8bit` untuk gaya 8-bit (16 warna).",
          "Pixelate Gambar"
        )
      );
    }

    const eightBit = /8bit|pixel8/i.test(command);
    const parsed = parseInt(args[0], 10);

    await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } });

    try {
      const buffer = await getMediaBuffer(m, q);
      if (!buffer?.length) throw new Error("Gagal mengunduh gambar.");

      // Default blok relatif terhadap lebar gambar (sekitar 48 blok per sisi) supaya pixel-nya jelas terlihat
      const meta = await sharp(buffer).metadata();
      const autoBlock = Math.max(2, Math.round((meta.width || 480) / 48));
      const blockSize = Number.isFinite(parsed) ? Math.min(100, Math.max(2, parsed)) : autoBlock;

      const result = await pixelateImage(buffer, blockSize, eightBit);

      await sock.sendMessage(
        m.from,
        {
          image: result,
          caption:
            `*PIXELATE IMAGE${eightBit ? " 8-BIT" : ""}*\n\n` +
            `> *Ukuran blok:* ${blockSize}px\n` +
            `> *Palet:* ${eightBit ? "16 warna (8-bit)" : "Asli"}\n` +
            `> *Efek:* Resolusi diturunkan (pecah-pecah)\n\n` +
            `_Gambar berhasil dibuat pecah-pecah._`,
        },
        { quoted: m }
      );

      await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
    } catch (e) {
      console.error("[PIXELATE ERROR]", e.message);
      await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
      return m.reply(res.error(`Gagal membuat gambar pecah-pecah: ${e.message || e}`));
    }
  },
};

export default pixelate;

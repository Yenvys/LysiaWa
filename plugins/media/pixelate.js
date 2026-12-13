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

async function pixelateImage(buffer, level, eightBit) {
  const { data: baseBuf, info } = await sharp(buffer)
    .rotate()
    .flatten({ background: "#ffffff" })
    .png()
    .toBuffer({ resolveWithObject: true });

  const width = info.width || 0;
  const height = info.height || 0;
  if (!width || !height) throw new Error("Ukuran gambar tidak terbaca.");

  // Skala 2-100: semakin besar angka, semakin besar kotaknya (100 = 5 kotak di sisi terpendek)
  const clamped = Math.min(100, Math.max(2, level));
  const minSide = Math.min(width, height);
  const targetBlockPx = Math.max(2, (clamped / 500) * minSide);
  const cols = Math.min(120, Math.max(2, Math.round(width / targetBlockPx)));
  const rows = Math.min(120, Math.max(2, Math.round(height / targetBlockPx)));

  if (cols > 14) {
    let small = sharp(baseBuf).resize(cols, rows, { kernel: sharp.kernel.nearest, fit: "fill" });
    small = eightBit ? small.png({ palette: true, colours: 16, dither: 0 }) : small.png();
    const smallBuf = await small.toBuffer();

    return await sharp(smallBuf)
      .resize(width, height, { kernel: sharp.kernel.nearest, fit: "fill" })
      .jpeg({ quality: 92 })
      .toBuffer();
  }

  const tileTasks = [];
  for (let r = 0; r < rows; r++) {
    const y0 = Math.round((r * height) / rows);
    const y1 = Math.round(((r + 1) * height) / rows);
    const tileH = y1 - y0;
    if (tileH <= 0) continue;

    for (let c = 0; c < cols; c++) {
      const x0 = Math.round((c * width) / cols);
      const x1 = Math.round(((c + 1) * width) / cols);
      const tileW = x1 - x0;
      if (tileW <= 0) continue;

      const sampleW = eightBit ? 1 : Math.max(1, Math.min(3, tileW));
      const sampleH = eightBit ? 1 : Math.max(1, Math.min(3, tileH));
      const upKernel = eightBit ? sharp.kernel.nearest : sharp.kernel.cubic;

      tileTasks.push(
        sharp(baseBuf)
          .extract({ left: x0, top: y0, width: tileW, height: tileH })
          .resize(sampleW, sampleH, { kernel: sharp.kernel.lanczos3, fit: "fill" })
          .resize(tileW, tileH, { kernel: upKernel, fit: "fill" })
          .png()
          .toBuffer()
          .then((input) => ({ input, left: x0, top: y0 }))
      );
    }
  }

  const tiles = await Promise.all(tileTasks);
  let out = sharp(baseBuf).composite(tiles);

  if (eightBit) {
    const paletted = await out.png({ palette: true, colours: 16, dither: 0 }).toBuffer();
    out = sharp(paletted);
  }

  return await out.jpeg({ quality: 92 }).toBuffer();
}

const pixelate = {
  cmd: ["pixelate", "pixel", "pixelar", "burik", "pecah", "lowres", "8bit", "pixel8"],
  category: "tools",
  desc: "Membuat efek mosaik kotak halus (soft-tile pixelate) atau gaya 8-bit 16 warna",
  exec: async (m, { sock, args, command }) => {
    const q = m.quoted || m;
    const mime = (q.msg || q).mimetype || q.mimetype || "";

    if (!/image/.test(mime)) {
      return m.reply(
        res.format(
          m.prefix,
          command,
          "[level 2-100]",
          "Kirim atau balas (reply) gambar yang ingin di-pixelate.\nContoh: reply gambar lalu ketik `." + command + "` (default 100 = 5x5 besar) atau `." + command + " 10` (kotak kecil).\nSemakin besar angka, semakin besar kotaknya.\nGunakan `.8bit` untuk gaya 8-bit (16 warna).",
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

      const level = Number.isFinite(parsed) ? Math.min(100, Math.max(2, parsed)) : eightBit ? 30 : 100;
      const result = await pixelateImage(buffer, level, eightBit);

      await sock.sendMessage(
        m.from,
        {
          image: result,
          caption:
            `*PIXELATE IMAGE${eightBit ? " 8-BIT" : ""}*\n\n` +
            `> *Level:* ${level}%\n` +
            `> *Palet:* ${eightBit ? "16 warna (8-bit)" : level >= 35 ? "Soft gradient" : "Asli"}\n` +
            `> *Efek:* Mosaik kotak\n\n` +
            `_Gambar berhasil dibuat pixelate._`,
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

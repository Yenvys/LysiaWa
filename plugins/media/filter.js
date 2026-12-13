import sharp from "sharp";
import { downloadMediaMessage } from "baileys";
import { res } from "../../src/response.js";

const MAX_SKETCH_BYTES = 10 * 1024 * 1024;

async function getVisualBuffer(m, sock, q) {
  try {
    if (typeof q.download === "function") {
      const b = await q.download();
      if (b?.length) return Buffer.from(b);
    }
  } catch (e) {
    if (/not-authorized|expired|401/i.test(String(e?.message || e))) return "EXPIRED";
  }

  try {
    const real = q.fakeObj || {
      key: m.quoted ? m.quoted.key || { id: m.quoted.id, remoteJid: m.from } : m.key,
      message: q.message || q.msg || q,
    };
    const b = await downloadMediaMessage(
      real,
      "buffer",
      {},
      {
        reuploadRequest: sock?.updateMediaMessage,
        logger: { info: () => {}, error: () => {}, warn: () => {}, debug: () => {} },
      }
    );
    if (b?.length) return Buffer.from(b);
  } catch (e) {
    if (/not-authorized|expired|401/i.test(String(e?.message || e))) return "EXPIRED";
  }

  return null;
}

async function runBlur(m, { sock, args, command }) {
  const q = m.quoted || m;
  const mime = (q.msg || q).mimetype || q.mimetype || "";
  const mtype = q.type || q.mtype || "";
  const isVisual = /image/.test(mime) || mtype === "imageMessage" || mtype === "stickerMessage";

  if (!isVisual) {
    return m.reply(
      res.format(
        m.prefix,
        `${command} [1-100]`,
        ["(kirim / reply foto)", "10", "50"],
        "Semakin besar angka, semakin tebal blurnya (default 15). Tambah `-doc` jika ingin kirim sebagai dokumen.",
        "Blur Foto"
      )
    );
  }

  const rawArgs = args.join(" ");
  const asDoc = /(?:^|\s)(?:-doc|--doc|doc)(?:\s|$)/i.test(rawArgs);
  const numMatch = rawArgs.match(/\b(\d{1,3})\b/);
  const level = numMatch ? Math.min(100, Math.max(1, Number(numMatch[1]))) : 15;
  const sigma = Math.max(0.5, Number((level * 0.6).toFixed(2)));

  await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } }).catch(() => {});

  try {
    const buffer = await getVisualBuffer(m, sock, q);
    if (!buffer || buffer === "EXPIRED") throw new Error("Gagal mengunduh gambar.");

    const blurred = await sharp(buffer)
      .rotate()
      .flatten({ background: "#ffffff" })
      .blur(sigma)
      .jpeg({ quality: 92 })
      .toBuffer();

    const caption = `*BLUR SELESAI*\n> Level: ${level}/100`;
    if (asDoc) {
      await sock.sendMessage(
        m.from,
        { document: blurred, fileName: `blur-${level}.jpg`, mimetype: "image/jpeg", caption },
        { quoted: m }
      );
    } else {
      await sock.sendMessage(m.from, { image: blurred, caption }, { quoted: m });
    }
    await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } }).catch(() => {});
  } catch (err) {
    console.error("[BLUR_ERR]", err);
    await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } }).catch(() => {});
    return m.reply(res.error(`Gagal memproses blur: ${err?.message || err}`));
  }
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

  const clamped = Math.min(100, Math.max(2, level));
  const minSide = Math.min(width, height);
  const targetBlockPx = Math.max(2, (clamped / 500) * minSide);
  const cols = Math.min(120, Math.max(2, Math.round(width / targetBlockPx)));
  const rows = Math.min(120, Math.max(2, Math.round(height / targetBlockPx)));

  if (cols > 14) {
    let small = sharp(baseBuf).resize(cols, rows, { kernel: sharp.kernel.nearest, fit: "fill" });
    small = eightBit ? small.png({ palette: true, colours: 16, dither: 0 }) : small.png();
    const smallBuf = await small.toBuffer();
    return sharp(smallBuf).resize(width, height, { kernel: sharp.kernel.nearest, fit: "fill" }).jpeg({ quality: 92 }).toBuffer();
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
  return out.jpeg({ quality: 92 }).toBuffer();
}

async function runPixelate(m, { sock, args, command }) {
  const q = m.quoted || m;
  const mime = (q.msg || q).mimetype || q.mimetype || "";

  if (!/image/.test(mime)) {
    return m.reply(
      res.format(
        m.prefix,
        command,
        "[level 2-100]",
        "Kirim atau balas (reply) gambar yang ingin di-pixelate.\nContoh: `." + command + "` (default 100) atau `." + command + " 10`.\nGunakan `.8bit` untuk gaya 8-bit (16 warna).",
        "Pixelate Gambar"
      )
    );
  }

  const eightBit = /8bit|pixel8/i.test(command);
  const parsed = parseInt(args[0], 10);

  await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } });

  try {
    const buffer = await getVisualBuffer(m, sock, q);
    if (!buffer || buffer === "EXPIRED") throw new Error("Gagal mengunduh gambar.");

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
}

async function compressSketchInput(buf) {
  if (buf.length <= MAX_SKETCH_BYTES) return buf;
  let out = buf;
  let q = 80;
  while (out.length > MAX_SKETCH_BYTES && q >= 30) {
    out = await sharp(buf)
      .rotate()
      .resize(1024, 1024, { fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: q })
      .toBuffer();
    q -= 15;
  }
  return out;
}

async function bikinSketsaPensil(buf) {
  const normalized = await sharp(buf)
    .rotate()
    .flatten({ background: "#ffffff" })
    .resize(1024, 1024, { fit: "inside", withoutEnlargement: true })
    .grayscale()
    .png()
    .toBuffer();

  const negatifBlur = await sharp(normalized).negate({ alpha: false }).blur(8).png().toBuffer();

  return sharp(normalized)
    .composite([{ input: negatifBlur, blend: "colour-dodge" }])
    .linear(1.2, -10)
    .sharpen()
    .jpeg({ quality: 90 })
    .toBuffer();
}

async function bikinSketsaWarna(buf) {
  const fotoPudar = await sharp(buf)
    .rotate()
    .flatten({ background: "#ffffff" })
    .resize(1024, 1024, { fit: "inside", withoutEnlargement: true })
    .modulate({ saturation: 0.55, brightness: 1.1 })
    .png()
    .toBuffer();

  const sketsa = await bikinSketsaPensil(buf);
  return sharp(fotoPudar)
    .composite([{ input: sketsa, blend: "multiply" }])
    .linear(1.05, -5)
    .jpeg({ quality: 90 })
    .toBuffer();
}

async function runSketsa(m, { sock, text, command }) {
  const raw = (text || "").trim().toLowerCase();
  const gayaKey = raw === "warna" || raw.startsWith("warna") ? "warna" : "pensil";

  const q = m.quoted || m;
  const mime = (q.msg || q).mimetype || q.mimetype || "";
  const tipeTarget = String(q.mtype || q.type || "");
  const isImage = /image/i.test(mime) || /image/i.test(tipeTarget);

  if (!isImage) {
    return m.reply(
      res.format(
        m.prefix,
        command,
        ["", "warna"],
        `Kirim atau reply foto yang mau dijadikan sketsa.\n• \`${m.prefix}${command}\` — Sketsa pensil (default)\n• \`${m.prefix}${command} warna\` — Sketsa warna`,
        "Ubah Foto Jadi Sketsa"
      )
    );
  }

  await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } }).catch(() => {});

  try {
    const bufAwal = await getVisualBuffer(m, sock, q);
    if (bufAwal === "EXPIRED" || !bufAwal) {
      await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } }).catch(() => {});
      return m.reply(res.warn("Fotonya sudah kedaluwarsa atau gagal diunduh, silakan kirim ulang fotonya."));
    }

    const buf = await compressSketchInput(bufAwal);
    const hasil = gayaKey === "warna" ? await bikinSketsaWarna(buf) : await bikinSketsaPensil(buf);

    await sock.sendMessage(
      m.from,
      {
        image: hasil,
        caption: `*SKETSA ${gayaKey.toUpperCase()}*\n> _Foto berhasil diubah menjadi sketsa ${gayaKey}._`,
      },
      { quoted: m }
    );
    await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } }).catch(() => {});
  } catch (e) {
    console.error("[TOSKETSA_ERR]", e?.message || e);
    await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } }).catch(() => {});
    return m.reply(res.error("Gagal bikin sketsa, coba foto yang lain."));
  }
}

const BLUR_CMDS = ["blur", "blurimg", "buram"];
const PIXEL_CMDS = ["pixelate", "pixel", "pixelar", "burik", "pecah", "lowres", "8bit", "pixel8"];
const SKETCH_CMDS = ["tosketsa", "sketsa", "sketch"];

const efek = {
  cmd: ["efek", "filter", ...BLUR_CMDS, ...PIXEL_CMDS, ...SKETCH_CMDS],
  category: "media",
  desc: "Efek foto 3-in-1: blur, pixelate / 8-bit, dan sketsa pensil / warna",
  exec: async (m, ctx) => {
    const cmd = String(ctx.command || "efek").toLowerCase();
    if (BLUR_CMDS.includes(cmd)) return runBlur(m, ctx);
    if (PIXEL_CMDS.includes(cmd)) return runPixelate(m, ctx);
    if (SKETCH_CMDS.includes(cmd)) return runSketsa(m, ctx);

    const args = ctx.args || [];
    const sub = (args[0] || "").toLowerCase();
    const restArgs = args.slice(1);
    const restText = restArgs.join(" ");
    const subCtx = { ...ctx, args: restArgs, text: restText, query: restText, command: sub || cmd };

    if (BLUR_CMDS.includes(sub)) return runBlur(m, subCtx);
    if (PIXEL_CMDS.includes(sub)) return runPixelate(m, subCtx);
    if (SKETCH_CMDS.includes(sub)) return runSketsa(m, subCtx);

    return m.reply(
      res.format(
        m.prefix,
        `${cmd} <blur|pixel|8bit|sketsa> [opsi]`,
        ["blur 25", "pixel 20", "8bit", "sketsa", "sketsa warna"],
        "Kirim atau reply foto. Alias lama .blur, .pixel, .8bit, dan .sketsa tetap bisa dipakai langsung.",
        "Efek & Filter Foto (3-in-1)"
      )
    );
  },
};

export default efek;

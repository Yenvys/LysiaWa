import sharp from "sharp";
import { downloadMediaMessage } from "baileys";
import { res } from "../../src/response.js";

const BATAS = 10 * 1024 * 1024;

async function downloadFoto(m, sock, target) {
  try {
    if (target && typeof target.download === "function") {
      const b = await target.download();
      if (b?.length) return Buffer.from(b);
    }
  } catch (e) {
    const msg = String(e?.message || e);
    if (/not-authorized|expired|401/i.test(msg)) return "EXPIRED";
  }

  try {
    const key = m.quoted
      ? m.quoted.key || { id: m.quoted.id, remoteJid: m.from }
      : m.key;
    const b = await downloadMediaMessage(
      { key, message: target.message || target },
      "buffer",
      {},
      { reuploadRequest: sock?.updateMediaMessage }
    );
    if (b?.length) return Buffer.from(b);
  } catch (e) {
    const msg = String(e?.message || e);
    if (/not-authorized|expired|401/i.test(msg)) return "EXPIRED";
  }

  return null;
}

async function kompres(buf) {
  if (buf.length <= BATAS) return buf;
  let out = buf;
  let q = 80;
  while (out.length > BATAS && q >= 30) {
    out = await sharp(buf)
      .rotate()
      .resize(1024, 1024, { fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: q })
      .toBuffer();
    q -= 15;
  }
  return out;
}

// Rumus sketsa pensil klasik (seperti di Photoshop):
// 1. grayscale -> foto jadi abu-abu
// 2. invert + blur -> versi negatif yang diblur
// 3. colour-dodge (grayscale + negatif-blur) -> garis-garis pensilnya muncul
async function bikinSketsaPensil(buf) {
  const normalized = await sharp(buf)
    .rotate()
    .flatten({ background: "#ffffff" })
    .resize(1024, 1024, { fit: "inside", withoutEnlargement: true })
    .grayscale()
    .png()
    .toBuffer();

  const negatifBlur = await sharp(normalized)
    .negate({ alpha: false })
    .blur(8)
    .png()
    .toBuffer();

  return await sharp(normalized)
    .composite([{ input: negatifBlur, blend: "colour-dodge" }])
    .linear(1.2, -10)
    .sharpen()
    .jpeg({ quality: 90 })
    .toBuffer();
}

// Sketsa warna: foto asli dibuat pudar lalu ditumpuk sketsa pensilnya
async function bikinSketsaWarna(buf) {
  const fotoPudar = await sharp(buf)
    .rotate()
    .flatten({ background: "#ffffff" })
    .resize(1024, 1024, { fit: "inside", withoutEnlargement: true })
    .modulate({ saturation: 0.55, brightness: 1.1 })
    .png()
    .toBuffer();

  const sketsa = await bikinSketsaPensil(buf);

  return await sharp(fotoPudar)
    .composite([{ input: sketsa, blend: "multiply" }])
    .linear(1.05, -5)
    .jpeg({ quality: 90 })
    .toBuffer();
}

const tosketsa = {
  cmd: ["tosketsa", "sketsa", "sketch"],
  category: "tools",
  desc: "Mengubah foto menjadi sketsa pensil atau sketsa warna",
  exec: async (m, { sock, text, command }) => {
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
      const bufAwal = await downloadFoto(m, sock, q);
      if (bufAwal === "EXPIRED" || !bufAwal) {
        await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } }).catch(() => {});
        return m.reply(res.warn("Fotonya sudah kedaluwarsa atau gagal diunduh, silakan kirim ulang fotonya."));
      }

      const buf = await kompres(bufAwal);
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
  },
};

export default tosketsa;

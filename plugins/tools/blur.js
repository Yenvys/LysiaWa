import sharp from "sharp";
import { downloadMediaMessage } from "baileys";
import { res } from "../../src/response.js";

async function getMediaBuffer(sock, q) {
  if (typeof q.download === "function") {
    const b = await q.download().catch(() => null);
    if (Buffer.isBuffer(b) && b.length) return b;
  }
  const real = q.fakeObj || (q.message ? q : { message: q.msg || q, key: q.key || {} });
  return downloadMediaMessage(
    real,
    "buffer",
    {},
    {
      reuploadRequest: sock?.updateMediaMessage,
      logger: { info: () => {}, error: () => {}, warn: () => {}, debug: () => {} },
    }
  ).catch(() => null);
}

export default {
  cmd: ["blur", "blurimg", "buram"],
  category: "tools",
  desc: "Memberi efek blur (buram) pada foto dengan tingkat ketebalan yang bisa diatur",
  exec: async (m, { sock, args, command }) => {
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
      const buffer = await getMediaBuffer(sock, q);
      if (!buffer?.length) throw new Error("Gagal mengunduh gambar.");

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
  },
};

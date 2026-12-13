import { downloadMediaMessage } from "baileys";
import { res } from "../../src/response.js";
import { removeWatermark } from "../../src/scrape/unwatermark.js";

const activeLocks = new Set();

function getImageTarget(m) {
  for (const target of [m.quoted, m].filter(Boolean)) {
    const msg = target.msg || target.message || {};
    const mime = msg.mimetype || target.mimetype || "";
    const mtype = target.type || target.mtype || "";
    const isImg =
      (mime.startsWith("image/") && mime !== "image/webp") ||
      mtype === "imageMessage" ||
      (mtype === "documentMessage" && mime.startsWith("image/"));
    if (isImg) return { target, mime: mime || "image/jpeg" };
  }
  return null;
}

async function downloadBuffer(sock, target) {
  if (typeof target.download === "function") {
    const b = await target.download().catch(() => null);
    if (Buffer.isBuffer(b) && b.length) return b;
  }
  const real = target.fakeObj || (target.message ? target : { message: target.msg || target, key: target.key || {} });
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
  cmd: ["unwatermark", "unwm", "nowm", "hapuswm", "rmwm"],
  category: "media",
  desc: "Hapus watermark dari gambar secara otomatis (AI Unwatermark V3)",
  exec: async (m, { sock, args, command }) => {
    const found = getImageTarget(m);
    if (!found) {
      return m.reply(
        res.format(
          m.prefix,
          `${command} [png|jpg|webp] [-doc]`,
          ["(kirim / reply gambar)", "png -doc"],
          "Kirim atau reply gambar yang memiliki watermark. Tambah `png` atau `-doc` agar hasil dikirim tanpa kompresi WA.",
          "AI Hapus Watermark Gambar"
        )
      );
    }

    const lockKey = m.sender || m.from;
    if (activeLocks.has(lockKey)) {
      return m.reply(res.warn("Proses hapus watermark kamu sebelumnya masih berjalan."));
    }

    const rawArgs = args.join(" ").toLowerCase();
    const asDoc = /(?:^|\s)(?:-doc|--doc|doc|hd)(?:\s|$)/i.test(rawArgs);
    const fmtMatch = rawArgs.match(/\b(png|webp|jpg|jpeg)\b/i);
    const outputFormat = fmtMatch ? (fmtMatch[1] === "jpeg" ? "jpg" : fmtMatch[1]) : "jpg";
    const ext = found.mime.includes("png") ? "png" : "jpg";

    activeLocks.add(lockKey);
    const waitMsg = await m.reply(res.wait("Menghapus watermark gambar..."));
    await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } }).catch(() => {});

    try {
      const imgBuf = await downloadBuffer(sock, found.target);
      if (!imgBuf?.length) throw new Error("Gagal mengunduh gambar.");

      const out = await removeWatermark(imgBuf, {
        filename: `input.${ext}`,
        outputFormat,
      });

      const caption = [
        "*WATERMARK DIHAPUS*",
        `> Format: ${out.format.toUpperCase()} • Ukuran: ${(out.buffer.length / 1024).toFixed(1)} KB`,
      ].join("\n");

      if (asDoc) {
        await sock.sendMessage(
          m.from,
          {
            document: out.buffer,
            fileName: `unwatermark.${out.format}`,
            mimetype: out.format === "png" ? "image/png" : out.format === "webp" ? "image/webp" : "image/jpeg",
            caption,
          },
          { quoted: m }
        );
      } else {
        await sock.sendMessage(m.from, { image: out.buffer, caption }, { quoted: m });
      }

      await sock.sendMessage(m.from, { text: res.success("Watermark berhasil dihapus!"), edit: waitMsg.key }).catch(() => {});
      await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } }).catch(() => {});
    } catch (err) {
      console.error("[UNWATERMARK_ERR]", err);
      await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } }).catch(() => {});
      await sock.sendMessage(
        m.from,
        { text: res.error(`Gagal menghapus watermark: ${err?.message || err}`), edit: waitMsg.key }
      ).catch(() => m.reply(res.error(`Gagal menghapus watermark: ${err?.message || err}`)));
    } finally {
      activeLocks.delete(lockKey);
    }
  },
};

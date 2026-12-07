import { downloadMediaMessage } from "baileys";
import { addExif, writeExifImg, writeExifVid } from "../../src/lib/webp.js";
import { config } from "../../src/config.js";
import { res } from "../../src/response.js";

const getMediaBuffer = async (sock, msgObj) => {
  if (!msgObj) return null;
  try {
    if (typeof msgObj.download === "function") {
      const b = await msgObj.download().catch(() => null);
      if (b && Buffer.isBuffer(b) && b.length > 0) return b;
    }
    const realMsg = msgObj.fakeObj
      ? msgObj.fakeObj
      : msgObj.message
        ? msgObj
        : { message: msgObj.msg || msgObj, key: msgObj.key || {} };
    const b = await downloadMediaMessage(
      realMsg,
      "buffer",
      {},
      {
        reuploadRequest: sock?.updateMediaMessage,
        logger: { info: () => {}, error: () => {}, warn: () => {}, debug: () => {} },
      }
    ).catch(() => null);
    if (b && Buffer.isBuffer(b) && b.length > 0) return b;
  } catch (err) {
    console.error("[STICKER-WM GET MEDIA ERROR]", err.message);
  }
  return null;
};

const parseInput = (text, defaults) => {
  const raw = String(text || "").trim();
  if (!raw) return { packName: defaults.packName, authorName: defaults.authorName };
  const parts = raw.split("|");
  return {
    packName: parts[0]?.trim() || defaults.packName,
    authorName: parts[1]?.trim() || defaults.authorName,
  };
};

const stickerWm = {
  cmd: ["wm", "setwm", "editwm", "wmstiker"],
  category: "tools",
  desc: "Memberi, mengubah, atau mengedit watermark (nama pack & author) pada stiker",
  exec: async (m, { sock, command, args, query }) => {
    const defaults = {
      packName: config.botName || "Lysia",
      authorName: config.ownerName || "Yenvys",
    };

    const usage = res.format(
      m.prefix,
      `${command} [PackName|Author]`,
      ["", "PackName|Author"],
      "• Balas (reply) stiker, foto, atau video dengan perintah ini\n" +
        "• Author bisa dikosongkan, akan memakai author default\n" +
        "• Video maksimal 15 detik",
      "Memberi atau mengubah watermark (nama pack & author) pada stiker"
    );

    if (!m.quoted) return m.reply(usage);

    const text = String(query || args?.join(" ") || "").trim();
    if (!text) return m.reply(usage);

    const { packName, authorName } = parseInput(text, defaults);

    const qMsg = m.quoted.message || m.quoted.msg || m.quoted;
    const mtype = m.quoted.mtype || m.quoted.type || "";
    const isSticker = Boolean(qMsg?.stickerMessage) || /stickerMessage/.test(mtype);
    const isImage = Boolean(qMsg?.imageMessage) || /imageMessage/.test(mtype);
    const isVideo = Boolean(qMsg?.videoMessage) || /videoMessage/.test(mtype);

    if (!isSticker && !isImage && !isVideo) {
      return m.reply(res.error("Balas stiker, foto, atau video yang ingin diberi watermark."));
    }

    const videoSeconds = qMsg?.videoMessage?.seconds || m.quoted.seconds || 0;
    if (isVideo && videoSeconds > 15) {
      return m.reply(res.error("Durasi video maksimal 15 detik."));
    }

    await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } });

    try {
      const buff = await getMediaBuffer(sock, m.quoted);
      if (!buff || !Buffer.isBuffer(buff) || buff.length === 0) {
        await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
        return m.reply(res.error("Gagal mengunduh media, coba ulangi."));
      }

      let out = null;
      if (isSticker) {
        out = await addExif(buff, packName, authorName).catch(() => null);
      } else if (isImage) {
        out = await writeExifImg(buff, { packname: packName, author: authorName }).catch(() => null);
      } else {
        out = await writeExifVid(buff, { packname: packName, author: authorName }).catch(() => null);
      }

      if (typeof out === "string") {
        const fsp = await import("node:fs/promises");
        out = await fsp.readFile(out).catch(() => null);
      }

      if (!out || !Buffer.isBuffer(out) || out.length === 0) {
        await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
        return m.reply(res.error("Gagal menulis watermark ke stiker."));
      }

      await sock.sendMessage(m.from, { sticker: out }, { quoted: m });
      await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
    } catch (err) {
      console.error("[STICKER-WM ERROR]", err);
      await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
      return m.reply(res.error(`Terjadi kesalahan saat memberi watermark: ${err.message}`));
    }
  },
};

export default stickerWm;

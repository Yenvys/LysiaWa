/*
- Name   : Rename File (ganti nama file media / dokumen apa pun)
- Type   : Plugin ESM
- Usage  : reply file lalu ketik .rename nama_baru
*/

import { res } from "../../src/response.js";
import { getMedia } from "../../src/helper.js";

const EXT_MAP = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "video/mp4": "mp4",
  "video/3gpp": "3gp",
  "video/webm": "webm",
  "audio/mpeg": "mp3",
  "audio/mp4": "m4a",
  "audio/ogg": "ogg",
  "audio/opus": "opus",
  "audio/wav": "wav",
  "application/pdf": "pdf",
  "application/zip": "zip",
  "application/msword": "doc",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/vnd.ms-excel": "xls",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
  "application/vnd.ms-powerpoint": "ppt",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
  "text/plain": "txt",
  "application/json": "json",
};

function extFromMime(mime) {
  const base = mime.split(";")[0].trim().toLowerCase();
  if (EXT_MAP[base]) return EXT_MAP[base];
  const sub = (base.split("/")[1] || "bin").replace(/[^a-z0-9]/gi, "");
  return sub || "bin";
}

function sanitizeName(name) {
  return name
    .replace(/[\/\\:*?<>|\x22\r\n\t]+/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
}

export default {
  cmd: ["rename", "renamefile"],
  category: "tools",
  desc: "Ganti nama file (media/dokumen) dengan reply file. Contoh: reply file lalu .rename laporan-keuangan",
  exec: async (m, { sock, args, query, text }) => {
    try {
      const input = String(query || text || (args || []).join(" ") || "").trim();
      const q = m.quoted || m;
      const mime = (q.msg || q).mimetype || "";

      if (!input) {
        return m.reply(
          res.format(
            ".",
            "rename <nama_baru>",
            ["laporan-keuangan"],
            "Reply file yang ingin di-rename, lalu kirim perintah ini. Ekstensi otomatis ditambahkan jika tidak ditulis.",
            "Ganti nama file media atau dokumen."
          )
        );
      }
      if (!mime) {
        return m.reply(res.noMedia("file (gambar, video, audio, stiker, atau dokumen)"));
      }

      const { buffer } = await getMedia(m, sock);
      if (!buffer || !buffer.length) {
        return m.reply(res.error("Gagal mengunduh file, silakan coba lagi."));
      }

      let name = sanitizeName(input);
      if (!name) {
        return m.reply(res.warn("Nama file tidak valid setelah karakter terlarang dihapus."));
      }

      const ext = extFromMime(mime);
      if (!/\.[a-z0-9]{1,6}$/i.test(name)) {
        name += "." + ext;
      }

      await sock.sendMessage(
        m.from,
        {
          document: buffer,
          mimetype: mime.split(";")[0].trim(),
          fileName: name,
        },
        { quoted: m }
      );
    } catch (err) {
      console.error("[rename] error:", err);
      return m.reply(res.error());
    }
  },
};

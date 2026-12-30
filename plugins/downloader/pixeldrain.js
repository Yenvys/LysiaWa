import axios from "axios";
import { res } from "../../src/response.js";
import { getInputText, Tools } from "../../src/utils.js";

export const pixeldrain = {
  cmd: ["pixeldrain", "pxl", "pxldl"],
  category: "downloader",
  desc: "Mengunduh file atau video langsung dari tautan Pixeldrain",
  exec: async (m, { sock, query, text, command }) => {
    const rawInput = getInputText(m, { query, text });
    const urlMatch = rawInput.match(/https?:\/\/(?:www\.)?pixeldrain\.com\/(?:u|l)\/([a-zA-Z0-9]+)/i);

    if (!urlMatch || !urlMatch[1]) {
      return m.reply(
        res.format(
          m.prefix,
          command,
          "https://pixeldrain.com/u/xxxx",
          "Kirim atau reply tautan Pixeldrain yang ingin diunduh.",
          "Pixeldrain File Downloader"
        )
      );
    }

    const fileId = urlMatch[1];
    await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } });

    try {
      const { data } = await axios.get(`https://pixeldrain.com/api/file/${fileId}/info`, { timeout: 15000 });

      if (data.value === "not_found" || data.success === false) {
        await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
        return m.reply(res.error("File Pixeldrain tidak ditemukan atau telah dihapus."));
      }

      const fileName = data.name || `pixeldrain_${fileId}`;
      const fileSize = Tools.formatSize(data.size);
      const mimeType = data.mime_type || "application/octet-stream";
      const directUrl = `https://pixeldrain.com/api/file/${fileId}?download`;

      const isVideo = mimeType.startsWith("video/") || fileName.endsWith(".mp4");
      const caption =
        `*PIXELDRAIN DOWNLOADER*\n\n` +
        `> *Nama:* ${fileName}\n` +
        `> *Ukuran:* ${fileSize}`;

      if (isVideo && data.size < 60 * 1024 * 1024) {
        await sock.sendMessage(m.from, { video: { url: directUrl }, caption }, { quoted: m });
      } else {
        await sock.sendMessage(
          m.from,
          { document: { url: directUrl }, fileName, mimetype: mimeType, caption },
          { quoted: m }
        );
      }

      await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
    } catch (e) {
      console.error("[PIXELDRAIN ERROR]", e.message);
      await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
      return m.reply(res.error(`Gagal mengunduh file Pixeldrain: ${e.message}`));
    }
  },
};

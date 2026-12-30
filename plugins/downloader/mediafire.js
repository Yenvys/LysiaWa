import * as cheerio from "cheerio";
import { res } from "../../src/response.js";
import { assertSafePublicUrl, safeFetch } from "../../src/utils.js";
import { BROWSER_UA, EXT_MIME_MAP, extractUrl } from "../../src/lib/filehost.js";

export const mediafire = {
  cmd: ["mediafire", "mf"],
  category: "downloader",
  desc: "Mengunduh file berkas langsung dari tautan MediaFire",
  exec: async (m, { sock, query, text, command }) => {
    const targetUrl = extractUrl(m, { query, text }, /https?:\/\/(?:www\.)?mediafire\.com\/[^\s]+/i);

    let safeTargetUrl;
    try {
      safeTargetUrl = await assertSafePublicUrl(targetUrl, { allowedHosts: ["mediafire.com"] });
    } catch {
      return m.reply(
        res.format(
          m.prefix,
          command,
          "https://www.mediafire.com/file/xxxx/file.zip/file",
          "Kirim atau reply link MediaFire yang ingin diunduh.",
          "MediaFire File Downloader"
        )
      );
    }

    await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } });

    try {
      const response = await safeFetch(safeTargetUrl, {
        headers: { "User-Agent": BROWSER_UA },
        timeoutMs: 25000,
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);

      const $ = cheerio.load(await response.text());
      const rawDownloadLink =
        $("#downloadButton").attr("href") ||
        $("a#download_link").attr("href") ||
        $("a.inputpops").attr("href") ||
        $('a[aria-label="Download file"]').attr("href");

      if (!rawDownloadLink) {
        await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
        return m.reply(res.error("Gagal mengekstrak tombol unduh dari link MediaFire tersebut."));
      }
      const downloadLink = await assertSafePublicUrl(new URL(rawDownloadLink, safeTargetUrl).href);

      const fileName =
        $(".dl-btn-label").attr("title") ||
        $("div.filename").text().trim() ||
        $(".dl-info .filename").text().trim() ||
        "mediafire_file";

      const sizeMatch =
        $("#downloadButton").text().match(/\((.*?)\)/) ||
        $(".dl-info .filesize span").text().trim() ||
        "";
      const fileSize = Array.isArray(sizeMatch) ? sizeMatch[1] : sizeMatch || "-";

      const extMatch = fileName.match(/\.([a-zA-Z0-9]+)$/);
      const ext = extMatch ? extMatch[1].toLowerCase() : "";
      const mimetype = EXT_MIME_MAP[ext] || "application/octet-stream";

      const caption =
        `*MEDIAFIRE DOWNLOADER*\n\n` +
        `> *Nama:* ${fileName}\n` +
        `> *Ukuran:* ${fileSize}`;

      await sock.sendMessage(
        m.from,
        { document: { url: downloadLink }, fileName, mimetype, caption },
        { quoted: m }
      );

      await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
    } catch (e) {
      console.error("[MEDIAFIRE ERROR]", e.message);
      await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
      return m.reply(res.error(`Gagal mengunduh berkas MediaFire: ${e.message}`));
    }
  },
};

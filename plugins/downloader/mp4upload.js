import * as cheerio from "cheerio";
import { res } from "../../src/response.js";
import { assertSafePublicUrl, safeFetch } from "../../src/utils.js";
import { BROWSER_UA, extractUrl } from "../../src/lib/filehost.js";

export const mp4upload = {
  cmd: ["mp4upload", "mp4up"],
  category: "downloader",
  desc: "Mengunduh file video langsung dari tautan Mp4Upload",
  exec: async (m, { sock, query, text, command }) => {
    const targetUrl = extractUrl(m, { query, text }, /https?:\/\/(?:www\.)?mp4upload\.com\/[a-zA-Z0-9]+/i);

    let safeTargetUrl;
    try {
      safeTargetUrl = await assertSafePublicUrl(targetUrl, { allowedHosts: ["mp4upload.com"] });
    } catch {
      return m.reply(
        res.format(
          m.prefix,
          command,
          "https://www.mp4upload.com/xxxx",
          "Kirim atau reply link Mp4Upload yang ingin diunduh.",
          "Mp4Upload Video Downloader"
        )
      );
    }

    await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } });

    try {
      const pageRes = await safeFetch(safeTargetUrl, {
        headers: { "User-Agent": BROWSER_UA },
        timeoutMs: 15000,
      });
      if (!pageRes.ok) throw new Error(`HTTP ${pageRes.status}`);
      const pageHtml = await pageRes.text();

      const $ = cheerio.load(pageHtml);
      const f1 = $('form[name="F1"]');
      const form = f1.length ? f1 : $("form");
      const rawAction = form.attr("action") || safeTargetUrl;
      const action = await assertSafePublicUrl(new URL(rawAction, safeTargetUrl).href, {
        allowedHosts: ["mp4upload.com"],
      });

      const postData = {};
      form.find("input").each((_, el) => {
        const name = $(el).attr("name");
        const val = $(el).attr("value");
        if (name && val !== undefined) postData[name] = val;
      });

      let rawDirectUrl = "";
      if (Object.keys(postData).length > 0) {
        const postRes = await safeFetch(action, {
          method: "POST",
          body: new URLSearchParams(postData).toString(),
          headers: {
            "User-Agent": BROWSER_UA,
            "Content-Type": "application/x-www-form-urlencoded",
            Referer: safeTargetUrl,
          },
          timeoutMs: 20000,
        });

        const $post = cheerio.load(await postRes.text());
        rawDirectUrl =
          $post('a[href*=".mp4"]').attr("href") ||
          $post("a.btn-download").attr("href") ||
          $post("video source").attr("src") ||
          "";
      }

      if (!rawDirectUrl) {
        const srcMatch = pageHtml.match(/src:\s*["'](https?:\/\/[^"']+\.mp4[^"']*)["']/i);
        if (srcMatch) rawDirectUrl = srcMatch[1];
      }

      if (!rawDirectUrl) {
        await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
        return m.reply(res.error("Gagal mendapatkan link download langsung dari Mp4Upload."));
      }
      const directUrl = await assertSafePublicUrl(new URL(rawDirectUrl, safeTargetUrl).href);

      const fileName = postData.fname || "video.mp4";
      const caption =
        `*MP4UPLOAD DOWNLOADER*\n\n` +
        `> *Nama:* ${fileName}`;

      await sock.sendMessage(m.from, { video: { url: directUrl }, caption }, { quoted: m });
      await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
    } catch (e) {
      console.error("[MP4UPLOAD ERROR]", e.message);
      await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
      return m.reply(res.error(`Gagal mengunduh dari Mp4Upload: ${e.message}`));
    }
  },
};

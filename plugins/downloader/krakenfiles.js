import * as cheerio from "cheerio";
import { res } from "../../src/response.js";
import { assertSafePublicUrl, safeFetch } from "../../src/utils.js";
import { BROWSER_UA, extractUrl } from "../../src/lib/filehost.js";

export const krakenfiles = {
  cmd: ["krakenfiles", "kraken", "krakendl"],
  category: "downloader",
  desc: "Mengunduh file langsung dari tautan Krakenfiles",
  exec: async (m, { sock, query, text, command }) => {
    const targetUrl = extractUrl(m, { query, text }, /https?:\/\/(?:www\.)?krakenfiles\.com\/view\/[a-zA-Z0-9]+\/file\.html/i);

    let safeTargetUrl;
    try {
      safeTargetUrl = await assertSafePublicUrl(targetUrl, { allowedHosts: ["krakenfiles.com"] });
    } catch {
      return m.reply(
        res.format(
          m.prefix,
          command,
          "https://krakenfiles.com/view/xxxx/file.html",
          "Kirim atau reply link Krakenfiles yang ingin diunduh.",
          "Krakenfiles File Downloader"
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

      const $ = cheerio.load(await pageRes.text());
      const form = $("#dl-form");
      const token = form.find('input[name="token"]').val();
      const action = form.attr("action");
      const fileName = $(".coin-name, .filename, h5").first().text().trim() || "kraken_file";
      const fileSize = $(".size, .file-size").first().text().trim() || "-";

      if (!token || !action) {
        await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
        return m.reply(res.error("Gagal mengekstrak form unduhan dari link Krakenfiles tersebut."));
      }

      const downloadEndpoint = await assertSafePublicUrl(new URL(action, safeTargetUrl).href, {
        allowedHosts: ["krakenfiles.com"],
      });
      const postRes = await safeFetch(downloadEndpoint, {
        method: "POST",
        body: new URLSearchParams({ token }).toString(),
        headers: {
          "User-Agent": BROWSER_UA,
          "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
          "X-Requested-With": "XMLHttpRequest",
          Referer: safeTargetUrl,
        },
        timeoutMs: 20000,
      });

      const postData = await postRes.json().catch(() => null);
      const rawDirectUrl = postData?.url;
      if (!rawDirectUrl) {
        await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
        return m.reply(res.error("Gagal mendapatkan link download langsung dari Krakenfiles."));
      }
      const directUrl = await assertSafePublicUrl(new URL(rawDirectUrl, safeTargetUrl).href);

      const caption =
        `*KRAKENFILES DOWNLOADER*\n\n` +
        `> *Nama:* ${fileName}\n` +
        `> *Ukuran:* ${fileSize}`;

      await sock.sendMessage(
        m.from,
        { document: { url: directUrl }, fileName, mimetype: "application/octet-stream", caption },
        { quoted: m }
      );

      await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
    } catch (e) {
      console.error("[KRAKENFILES ERROR]", e.message);
      await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
      return m.reply(res.error(`Gagal mengunduh dari Krakenfiles: ${e.message}`));
    }
  },
};

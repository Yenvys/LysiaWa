import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import * as cheerio from "cheerio";
import { ZipArchive } from "archiver";
import { res } from "../../src/response.js";
import { assertSafePublicUrl, safeFetch } from "../../src/utils.js";

const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

const getweb = {
  cmd: ["getweb", "cloneweb", "ripweb", "downloadweb"],
  category: "tools",
  desc: "Menyerap (clone) HTML dan aset web lalu dikemas menjadi berkas ZIP",
  exec: async (m, { sock, args, query, text, command }) => {
    const rawTarget = (args?.[0] || query || text || (m.quoted ? m.quoted.text : "") || "").trim();
    if (!rawTarget) {
      return m.reply(
        res.format(m.prefix, `${command} <url>`, "https://example.com", "Ketik URL website yang ingin disedot asetnya.", "Download Web Page Assets (ZIP)")
      );
    }

    const match = rawTarget.match(/https?:\/\/[^\s]+/i);
    let targetUrl = match ? match[0] : rawTarget;
    if (!/^https?:\/\//i.test(targetUrl)) targetUrl = "https://" + targetUrl;

    let domainName = "website";
    try {
      targetUrl = await assertSafePublicUrl(targetUrl);
      domainName = new URL(targetUrl).hostname.replace(/[^a-zA-Z0-9.-]/g, "_");
    } catch (err) {
      return m.reply(res.warn(err.message || "URL yang dimasukkan tidak valid. Harap periksa kembali."));
    }

    await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } });
    const zipPath = path.join(os.tmpdir(), `${domainName}_${Date.now()}_${crypto.randomBytes(3).toString("hex")}.zip`);

    try {
      const resp = await safeFetch(targetUrl, {
        headers: {
          "User-Agent": BROWSER_UA,
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        },
        timeoutMs: 25000,
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const html = await resp.text();
      const $ = cheerio.load(html);

      const output = fs.createWriteStream(zipPath);
      const archive = new ZipArchive({ zlib: { level: 9 } });

      const streamPromise = new Promise((resolve, reject) => {
        output.on("close", resolve);
        archive.on("error", reject);
      });

      archive.pipe(output);
      archive.append(html, { name: "index.html" });

      const assetUrls = new Set();
      $('link[rel="stylesheet"]').each((_, el) => {
        const href = $(el).attr("href");
        if (href) assetUrls.add(href);
      });
      $("script[src]").each((_, el) => {
        const src = $(el).attr("src");
        if (src) assetUrls.add(src);
      });
      $("img[src]").each((_, el) => {
        const src = $(el).attr("src");
        if (src && !src.startsWith("data:")) assetUrls.add(src);
      });

      const assets = Array.from(assetUrls).slice(0, 15);
      const addedNames = new Set(["index.html"]);

      await Promise.allSettled(
        assets.map(async (assetHref, idx) => {
          try {
            const absoluteUrl = await assertSafePublicUrl(new URL(assetHref, targetUrl).href);
            const assetRes = await safeFetch(absoluteUrl, { headers: { "User-Agent": BROWSER_UA }, timeoutMs: 8000, maxBytes: 5 * 1024 * 1024 });
            if (!assetRes.ok) return;
            const buf = Buffer.from(await assetRes.arrayBuffer());
            let cleanPath = new URL(absoluteUrl).pathname
              .replace(/\\/g, "/")
              .split("/")
              .filter((seg) => seg && seg !== "." && seg !== "..")
              .join("/");
            if (!cleanPath || addedNames.has(cleanPath)) cleanPath = `assets/asset_${idx + 1}_${Date.now()}`;
            addedNames.add(cleanPath);
            archive.append(buf, { name: cleanPath });
          } catch {}
        })
      );

      await archive.finalize();
      await streamPromise;

      const fileBuffer = await fs.promises.readFile(zipPath);
      const sizeMb = (fileBuffer.length / (1024 * 1024)).toFixed(2);
      const caption =
        `*WEB ASSET CLONER*\n\n` +
        `> *Domain:* ${domainName}\n` +
        `> *Target:* ${targetUrl}\n` +
        `> *Ukuran:* ${sizeMb} MB\n\n` +
        `_Arsip ZIP berisi file index.html dan aset halaman._`;

      await sock.sendMessage(
        m.from,
        { document: fileBuffer, mimetype: "application/zip", fileName: `${domainName}.zip`, caption: caption.trim() },
        { quoted: m }
      );
      await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
    } catch (err) {
      console.error("[GETWEB ERROR]", err);
      await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
      return m.reply(res.error(`Gagal menyerap aset website: ${err.message}`));
    } finally {
      if (fs.existsSync(zipPath)) await fs.promises.unlink(zipPath).catch(() => {});
    }
  },
};

export default getweb;

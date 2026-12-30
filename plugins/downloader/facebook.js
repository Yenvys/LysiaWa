import axios from "axios";
import * as cheerio from "cheerio";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { res } from "../../src/response.js";
import {
  execFileAsync,
  ffmpegPath,
  omDownloader,
  NEWSLETTER_CONTEXT,
  findVideoFormat,
  extractUrl,
} from "../../src/lib/socialMedia.js";

function decodeHtmlAndJsonUrl(raw) {
  return String(raw || "")
    .replace(/\\u0026/g, "&")
    .replace(/\\u002F/gi, "/")
    .replace(/\\\//g, "/")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

function extractJsonStringField(html, key) {
  const needle = `"${key}":"`;
  const idx = html.indexOf(needle);
  if (idx === -1) return "";
  const rest = html.slice(idx + needle.length);
  let out = "";
  let escaped = false;
  for (let i = 0; i < rest.length; i++) {
    const ch = rest[i];
    if (escaped) {
      out += "\\" + ch;
      escaped = false;
      continue;
    }
    if (ch === "\\") {
      escaped = true;
      continue;
    }
    if (ch === '"') {
      const decoded = decodeHtmlAndJsonUrl(out);
      return /^https?:\/\//i.test(decoded) ? decoded : "";
    }
    out += ch;
  }
  return "";
}

// Dicek juga di tiap pengalihan, supaya tautan dari pengguna tidak bisa membuka alamat dalam jaringan.
function assertFacebookHost({ hostname }) {
  if (!/(?:^|\.)(?:facebook\.com|fb\.(?:watch|com|gg))$/i.test(hostname)) {
    throw new Error("Tautan bukan dari Facebook.");
  }
}

async function resolveFbRedirectUrl(url) {
  try {
    assertFacebookHost(new URL(url));
    const resp = await axios.get(url, {
      maxRedirects: 0,
      validateStatus: (s) => s >= 200 && s < 400,
      headers: {
        "user-agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36",
      },
      timeout: 15000,
    });
    const loc = resp.headers?.location;
    if (loc && /^https?:\/\//i.test(loc)) return loc;
  } catch {}
  return url;
}

async function ensureMp4Faststart(videoBuffer) {
  const id = crypto.randomBytes(4).toString("hex");
  const tmpIn = path.join(os.tmpdir(), `fb_in_${id}.mp4`);
  const tmpOut = path.join(os.tmpdir(), `fb_out_${id}.mp4`);
  fs.writeFileSync(tmpIn, videoBuffer);
  try {
    await execFileAsync(
      ffmpegPath,
      ["-hide_banner", "-loglevel", "error", "-i", tmpIn, "-c", "copy", "-movflags", "+faststart", tmpOut, "-y"],
      { timeout: 30000 }
    );
    const out = fs.readFileSync(tmpOut);
    return out.length ? out : videoBuffer;
  } catch {
    return videoBuffer;
  } finally {
    try { if (fs.existsSync(tmpIn)) fs.unlinkSync(tmpIn); } catch {}
    try { if (fs.existsSync(tmpOut)) fs.unlinkSync(tmpOut); } catch {}
  }
}

async function resolveFbViaHtml(url) {
  assertFacebookHost(new URL(url));
  const resp = await axios.get(url, {
    beforeRedirect: assertFacebookHost,
    responseType: "text",
    headers: {
      "user-agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36",
      accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "accept-language": "en-US,en;q=0.9",
      "sec-fetch-site": "none",
    },
    timeout: 25000,
  });
  const html = String(resp.data || "");
  const $ = cheerio.load(html);
  const title =
    decodeHtmlAndJsonUrl($('meta[property="og:title"]').attr("content") || "") ||
    decodeHtmlAndJsonUrl($('meta[property="og:description"]').attr("content") || "") ||
    "";

  const vidUrl =
    [
      "browser_native_hd_url",
      "playable_url_quality_hd",
      "browser_native_sd_url",
      "playable_url",
    ]
      .map((k) => extractJsonStringField(html, k))
      .find(Boolean) ||
    decodeHtmlAndJsonUrl($('meta[property="og:video"]').attr("content") || "");

  if (vidUrl && /^https?:\/\//i.test(vidUrl)) {
    const mediaResp = await axios.get(vidUrl, {
      responseType: "arraybuffer",
      headers: {
        "user-agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36",
        referer: "https://www.facebook.com/",
      },
      timeout: 45000,
      maxContentLength: 85 * 1024 * 1024,
    });
    const raw = Buffer.from(mediaResp.data || []);
    if (raw.length) {
      return {
        isVideo: true,
        title,
        author: "",
        buffer: await ensureMp4Faststart(raw),
      };
    }
  }

  const imgUrl = decodeHtmlAndJsonUrl($('meta[property="og:image"]').attr("content") || "");
  if (imgUrl && /^https?:\/\//i.test(imgUrl)) {
    const mediaResp = await axios.get(imgUrl, {
      responseType: "arraybuffer",
      headers: {
        "user-agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36",
        referer: "https://www.facebook.com/",
      },
      timeout: 30000,
      maxContentLength: 85 * 1024 * 1024,
    });
    const raw = Buffer.from(mediaResp.data || []);
    if (raw.length) {
      return { isVideo: false, title, author: "", buffer: raw };
    }
  }

  throw new Error("media Facebook tidak ditemukan pada HTML");
}

async function fallbackFbDownloader(url) {
  try {
    const response = await axios.post(
      "https://savefbs.com/api/v1/aio/html",
      { vid: url, prefix: "savefbs.com", ex: "", format: "" },
      {
        responseType: "arraybuffer",
        headers: {
          "content-type": "application/json",
          "accept-encoding": "gzip, deflate, br",
          "user-agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36",
          origin: "https://savefbs.com",
          referer: "https://savefbs.com/",
        },
        timeout: 30000,
      }
    );

    let html;
    try {
      html = zlib.gunzipSync(response.data).toString();
    } catch {
      html = response.data.toString();
    }

    const $ = cheerio.load(html);
    const links = [];
    $("a.download-btn").each((_, el) => {
      const link = decodeHtmlAndJsonUrl($(el).attr("href") || "");
      if (link.startsWith("http") && !links.some((l) => l.url === link)) {
        links.push({ quality: $(el).text().trim(), url: link });
      }
    });

    if (!links.length) return null;
    const mediaResp = await axios.get(links[0].url, {
      responseType: "arraybuffer",
      headers: {
        "user-agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36",
        referer: "https://savefbs.com/",
      },
      timeout: 45000,
      maxContentLength: 85 * 1024 * 1024,
    });
    const raw = Buffer.from(mediaResp.data || []);
    if (!raw.length) return null;
    return {
      isVideo: true,
      title: "",
      author: "",
      buffer: await ensureMp4Faststart(raw),
    };
  } catch {
    return null;
  }
}

export async function downloadAndSendFacebook(sock, m, url, { quiet = false } = {}) {
  await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } });

  const cleanUrl = /fb\.watch|\/share\//i.test(url) ? await resolveFbRedirectUrl(url) : url;

  const sendResult = async (item) => {
    const caption =
      `*FACEBOOK DOWNLOADER*\n` +
      `> *Title:* ${(item.title || (item.isVideo ? "Video Facebook" : "Foto Facebook")).slice(0, 200)}` +
      (item.author ? `\n> *Author:* ${item.author}` : "");
    await sock.sendMessage(
      m.from,
      item.isVideo
        ? { video: item.buffer, caption, mimetype: "video/mp4", contextInfo: NEWSLETTER_CONTEXT }
        : { image: item.buffer, caption, contextInfo: NEWSLETTER_CONTEXT },
      { quoted: m }
    );
    await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
    return true;
  };

  // 1) Direct Facebook HTML scrape (matches CelRust fb.rs)
  try {
    const htmlItem = await resolveFbViaHtml(cleanUrl);
    if (htmlItem?.buffer?.length) return await sendResult(htmlItem);
  } catch (htmlErr) {
    console.warn("[FB_HTML_FALLBACK]", htmlErr.message);
  }

  // 2) savefbs web endpoint with Referer-authenticated download + faststart
  try {
    const saveItem = await fallbackFbDownloader(cleanUrl);
    if (saveItem?.buffer?.length) return await sendResult(saveItem);
  } catch (saveErr) {
    console.warn("[FB_SAVEFBS_FALLBACK]", saveErr.message);
  }

  // 3) omdown fallback
  try {
    const data = await omDownloader.resolve(cleanUrl);
    if (data?.success) {
      const videoFmt = findVideoFormat(data);
      if (videoFmt) {
        const raw = await omDownloader.downloadBuffer(videoFmt.dl, { cookies: data.sessionCookies });
        if (raw?.length) {
          return await sendResult({
            isVideo: true,
            title: data.title || "",
            author: data.author || "",
            buffer: await ensureMp4Faststart(raw),
          });
        }
      }
    }
    throw new Error("Media tidak ditemukan.");
  } catch (err) {
    console.error("[FB_DL_ERR]", err);
    await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } }).catch(() => {});
    if (!quiet) await m.reply(res.error(`Gagal download media Facebook: ${err.message}`));
    return false;
  }
}

const fb = {
  cmd: ["facebook", "fb", "fesnuk"],
  category: "downloader",
  desc: "Download video/foto Facebook (Reels, Watch, Post)",
  exec: async (m, { sock, query, text, command }) => {
    const url = extractUrl(m, { query, text });
    if (!/^https?:\/\//i.test(url)) {
      return m.reply(
        res.format(
          m.prefix,
          `${command} <url>`,
          "https://www.facebook.com/watch?v=...",
          "Kirim atau reply link video/foto Facebook (Reels, Watch, atau Post).",
          "Download Media Facebook"
        )
      );
    }

    if (!/facebook\.com|fb\.watch|fb\.com|fb\.gg/i.test(url)) return m.reply(res.invalidUrl("Facebook"));
    return downloadAndSendFacebook(sock, m, url);
  },
};

export default fb;

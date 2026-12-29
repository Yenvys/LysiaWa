import axios from "axios";
import * as cheerio from "cheerio";
import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import util from "node:util";
import zlib from "node:zlib";
import {
  generateWAMessage,
  generateWAMessageFromContent,
  jidNormalizedUser,
  proto,
} from "baileys";
import ffmpegInstaller from "@ffmpeg-installer/ffmpeg";
import { res } from "../../src/response.js";
import { OmDownloader } from "../../src/omdown.js";
import { getInputText } from "../../src/utils.js";

const execFileAsync = util.promisify(execFile);
const ffmpegPath = ffmpegInstaller.path || "ffmpeg";
const omDownloader = new OmDownloader();
const MP3_FLAG_REGEX = /(?:^|\s)--?(?:mp3|audio|mpeg)(?=\s|$)/i;
const NEWSLETTER_CONTEXT = {
  forwardedNewsletterMessageInfo: {
    newsletterJid: "120363401731165846@newsletter",
    serverMessageId: 142,
    newsletterName: "Lysia",
  },
};

function hasMp3Flag(m, { query, text } = {}) {
  const direct = [query, text, m?.text, m?.body].filter(Boolean).join(" ");
  return MP3_FLAG_REGEX.test(direct);
}

function extractUrl(m, { query, text }, preferredPattern) {
  const rawInput = getInputText(m, { query, text }).replace(MP3_FLAG_REGEX, " ").trim();
  if (!rawInput) return "";
  if (preferredPattern) {
    const pref = rawInput.match(preferredPattern);
    if (pref) return pref[0];
  }
  const urlMatch = rawInput.match(/(https?:\/\/[^\s]+)/i);
  return urlMatch ? urlMatch[0] : rawInput;
}

const findVideoFormat = (data) =>
  (data?.formats || []).find((f) => f.dl && (f.kind === "video" || f.id?.includes("video") || f.id?.includes("sd") || f.id?.includes("hd")));

const findImageFormats = (data) =>
  (data?.formats || []).filter((f) => f.dl && (f.kind === "image" || f.id?.startsWith("slide_") || f.id?.includes("photo")));

const findAudioUrl = (data) =>
  (data?.formats || []).find((f) => f.dl && (f.kind === "audio" || f.id?.includes("audio")))?.dl ||
  data?.music?.playUrl ||
  "";

async function extractMp3FromVideoBuffer(videoBuffer) {
  const id = crypto.randomBytes(4).toString("hex");
  const tmpIn = path.join(os.tmpdir(), `social_in_${id}.mp4`);
  const tmpOut = path.join(os.tmpdir(), `social_out_${id}.mp3`);
  fs.writeFileSync(tmpIn, videoBuffer);
  try {
    await execFileAsync(
      ffmpegPath,
      ["-hide_banner", "-loglevel", "error", "-i", tmpIn, "-vn", "-c:a", "libmp3lame", "-b:a", "192k", "-f", "mp3", tmpOut, "-y"],
      { timeout: 60000 }
    );
    return fs.readFileSync(tmpOut);
  } finally {
    try { if (fs.existsSync(tmpIn)) fs.unlinkSync(tmpIn); } catch {}
    try { if (fs.existsSync(tmpOut)) fs.unlinkSync(tmpOut); } catch {}
  }
}

async function sendSocialAudio(sock, m, { audioUrl = "", cookies = "", videoBuffer = null, title = "audio" } = {}) {
  let audioBuffer = null;

  if (audioUrl) {
    try {
      audioBuffer = cookies
        ? await omDownloader.downloadBuffer(audioUrl, { cookies })
        : Buffer.from((await axios.get(audioUrl, { responseType: "arraybuffer", timeout: 30000 })).data);
    } catch (err) {
      console.warn("[SOCIAL_AUDIO_DL_WARN]", err.message);
    }
  }

  if ((!audioBuffer || !audioBuffer.length) && videoBuffer?.length) {
    audioBuffer = await extractMp3FromVideoBuffer(videoBuffer);
  }

  if (!audioBuffer?.length) return false;

  const safeName = String(title || "audio").replace(/[^\w\s-]/g, "").trim().slice(0, 50) || "audio";
  await sock.sendMessage(
    m.from,
    {
      audio: audioBuffer,
      mimetype: "audio/mpeg",
      ptt: false,
      fileName: `${safeName}.mp3`,
    },
    { quoted: m }
  );
  return true;
}

/**
 * Send multiple media items as a single native WhatsApp albumMessage canvas,
 * followed by a clean text bubble caption replying to the album.
 * For a single item, sends directly with caption as usual.
 */
async function sendMediaAlbumWithCaption(sock, m, mediaItems, caption) {
  const valid = (mediaItems || []).filter((it) => Buffer.isBuffer(it?.buffer) && it.buffer.length > 0);
  if (!valid.length) throw new Error("Tidak ada media yang berhasil diunduh.");

  const firstVideoBuffer = valid.find((it) => it.isVideo)?.buffer || null;

  // Single media item: send normally with caption attached
  if (valid.length === 1) {
    const item = valid[0];
    await sock.sendMessage(
      m.from,
      item.isVideo
        ? { video: item.buffer, caption, mimetype: "video/mp4", contextInfo: NEWSLETTER_CONTEXT }
        : { image: item.buffer, caption, contextInfo: NEWSLETTER_CONTEXT },
      { quoted: m }
    );
    return { count: 1, firstVideoBuffer };
  }

  // Multiple media items: send caption text bubble first (replying to user), then native album replying to caption
  let captionMsg = null;
  if (caption?.trim()) {
    captionMsg = await sock.sendMessage(
      m.from,
      { text: caption.trim(), contextInfo: NEWSLETTER_CONTEXT },
      { quoted: m }
    );
  }

  const albumQuoted = captionMsg || m;
  const imageCount = valid.filter((it) => !it.isVideo).length;
  const videoCount = valid.filter((it) => it.isVideo).length;
  const userJid = sock.user?.id ? jidNormalizedUser(sock.user.id) : undefined;

  try {
    if (typeof sock.relayMessage === "function" && typeof sock.waUploadToServer === "function") {
      const albumMsg = generateWAMessageFromContent(
        m.from,
        {
          messageContextInfo: { messageSecret: crypto.randomBytes(32) },
          albumMessage: {
            expectedImageCount: imageCount,
            expectedVideoCount: videoCount,
          },
        },
        { userJid, quoted: albumQuoted }
      );

      await sock.relayMessage(m.from, albumMsg.message, { messageId: albumMsg.key.id });

      const parentMessageKey = {
        remoteJid: m.from,
        fromMe: true,
        id: albumMsg.key.id,
        ...(m.from?.endsWith("@g.us") && userJid ? { participant: userJid } : {}),
      };

      for (let i = 0; i < valid.length; i++) {
        const item = valid[i];
        const content = item.isVideo
          ? { video: item.buffer, mimetype: "video/mp4" }
          : { image: item.buffer };

        const childMsg = await generateWAMessage(m.from, content, {
          upload: sock.waUploadToServer,
          userJid,
        });

        childMsg.message.messageContextInfo = {
          ...(childMsg.message.messageContextInfo || {}),
          messageSecret: crypto.randomBytes(32),
          messageAssociation: {
            associationType: proto.MessageAssociation.AssociationType.MEDIA_ALBUM,
            parentMessageKey,
            messageIndex: i,
          },
        };

        await sock.relayMessage(m.from, childMsg.message, { messageId: childMsg.key.id });
      }
    } else {
      throw new Error("Socket does not support native album relay");
    }
  } catch (albumErr) {
    console.warn("[SOCIAL_ALBUM_FALLBACK]", albumErr.message);
    for (let i = 0; i < valid.length; i++) {
      const item = valid[i];
      await sock.sendMessage(
        m.from,
        item.isVideo
          ? { video: item.buffer, mimetype: "video/mp4" }
          : { image: item.buffer },
        { quoted: i === 0 ? albumQuoted : undefined }
      );
    }
  }

  return { count: valid.length, firstVideoBuffer };
}

async function sendSlidesFromOm(sock, m, data, caption) {
  const rawSlides = Array.isArray(data.slides) ? data.slides : [];
  const imageFormats = findImageFormats(data);
  const items = rawSlides.length
    ? rawSlides.map((slide, idx) => ({
        url:
          slide.downloadUrl ||
          slide.imageUrl ||
          slide.url ||
          slide.previewUrl ||
          slide.thumbnailUrl ||
          imageFormats[idx]?.dl ||
          "",
        isVideo: slide.type === "video",
      }))
    : imageFormats.map((f) => ({ url: f.dl, isVideo: false }));

  const validItems = items.filter((it) => Boolean(it.url));
  if (!validItems.length) throw new Error("URL slide media tidak ditemukan.");

  // Pre-download all slides before creating album header so expected count is exact
  const downloaded = [];
  const concurrency = 4;
  for (let i = 0; i < validItems.length; i += concurrency) {
    const batch = validItems.slice(i, i + concurrency);
    const results = await Promise.all(
      batch.map(async (item) => {
        try {
          const buffer = await omDownloader.downloadBuffer(item.url, { cookies: data.sessionCookies });
          return buffer?.length ? { buffer, isVideo: item.isVideo } : null;
        } catch (err) {
          console.warn("[SLIDE_DL_WARN]", err.message);
          return null;
        }
      })
    );
    for (const r of results) {
      if (r) downloaded.push(r);
    }
  }

  return sendMediaAlbumWithCaption(sock, m, downloaded, caption);
}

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

async function fallbackTiktokDL(url) {
  try {
    const { data } = await axios.get(`https://api.siputzx.my.id/api/d/tiktok/v2?url=${encodeURIComponent(url)}`, { timeout: 30000 });
    if (!data?.status || !data?.data) return null;
    const d = data.data;

    const links = [];
    if (d.slides?.length) {
      d.slides.forEach((img) => links.push({ text: "photo", link: img }));
    } else {
      if (d.no_watermark_link_hd) links.push({ text: "hd", link: d.no_watermark_link_hd });
      if (d.no_watermark_link) links.push({ text: "sd", link: d.no_watermark_link });
      if (d.watermark_link) links.push({ text: "wm", link: d.watermark_link });
    }

    return {
      title: d.text || "TikTok Content",
      author: d.author_nickname || "Unknown",
      links,
      music: d.music_link,
    };
  } catch {
    return null;
  }
}

export async function downloadAndSendInstagram(sock, m, url, { quiet = false, withAudio = false } = {}) {
  await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } });

  try {
    const data = await omDownloader.resolve(url);
    if (!data?.success) throw new Error("Gagal mengambil media Instagram.");

    let capt = `*INSTAGRAM DOWNLOADER*\n`;
    if (data.author) capt += `> *Author:* ${data.author}\n`;
    if (data.title) capt += `> *Deskripsi:* ${data.title.slice(0, 300)}\n`;

    const videoFmt = findVideoFormat(data);
    const imageFmts = findImageFormats(data);
    const hasSlides = Boolean(data.slides?.length);
    const hasImageSlide = hasSlides && data.slides.some((s) => s.type !== "video");
    const audioUrl = findAudioUrl(data);
    let videoBuffer = null;
    let sentImages = false;

    if (hasSlides && (data.isCarousel || data.slides.length > 1 || hasImageSlide || !videoFmt)) {
      const slideRes = await sendSlidesFromOm(sock, m, data, capt.trim());
      videoBuffer = slideRes.firstVideoBuffer;
      sentImages = hasImageSlide || imageFmts.length > 0;
    } else if (videoFmt) {
      videoBuffer = await omDownloader.downloadBuffer(videoFmt.dl, { cookies: data.sessionCookies });
      await sock.sendMessage(
        m.from,
        { video: videoBuffer, caption: capt.trim(), mimetype: "video/mp4", contextInfo: NEWSLETTER_CONTEXT },
        { quoted: m }
      );
    } else if (imageFmts.length) {
      await sendSlidesFromOm(sock, m, data, capt.trim());
      sentImages = true;
    } else {
      throw new Error("Tidak ada berkas video atau foto yang dapat diunduh.");
    }

    if (withAudio || (sentImages && Boolean(audioUrl))) {
      const sentAudio = await sendSocialAudio(sock, m, {
        audioUrl,
        cookies: data.sessionCookies,
        videoBuffer: withAudio ? videoBuffer : null,
        title: data.title || data.author || "Instagram Audio",
      }).catch((err) => {
        console.warn("[IG_AUDIO_WARN]", err.message);
        return false;
      });
      if (withAudio && !sentAudio && !quiet) {
        await m.reply(res.warn("Media Instagram berhasil diunduh, namun audio tidak tersedia pada postingan ini."));
      }
    }

    await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
    return true;
  } catch (e) {
    console.error("[IG_DL_ERR]", e);
    await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } }).catch(() => {});
    if (!quiet) await m.reply(res.error(`Gagal download media Instagram: ${e.message}`));
    return false;
  }
}

const ig = {
  cmd: ["instagram", "igdl", "reels", "ig"],
  category: "downloader",
  desc: "Download video/foto dari Instagram (tambah -mp3 untuk media + audio)",
  exec: async (m, { sock, query, text, command }) => {
    const withAudio = hasMp3Flag(m, { query, text });
    const url = extractUrl(m, { query, text });
    if (!/^https?:\/\//i.test(url)) {
      return m.reply(
        res.format(
          m.prefix,
          `${command} <url> [-mp3]`,
          ["https://www.instagram.com/reel/...", "https://www.instagram.com/reel/... -mp3"],
          "Kirim atau reply link Instagram (reels, post, video, atau carousel). Tambahkan `-mp3` untuk media + audio MP3.",
          "Download Video & Foto Instagram"
        )
      );
    }

    if (!/instagram\.com/i.test(url)) return m.reply(res.invalidUrl("Instagram (reel/post/tv)"));
    return downloadAndSendInstagram(sock, m, url, { withAudio });
  },
};

export async function downloadAndSendTikTok(sock, m, url, { quiet = false, withAudio = false } = {}) {
  await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } });

  try {
    const data = await omDownloader.resolve(url);
    if (data?.success) {
      const capt = `*TIKTOK DOWNLOADER*\n> *Author:* ${data.author || "Unknown"}\n> ${data.title ? data.title.slice(0, 300) : ""}`;
      const videoFmt = findVideoFormat(data);
      const imageFmts = findImageFormats(data);
      const hasImageSlide = Boolean(data.slides?.some((s) => s.type !== "video"));
      const audioUrl = findAudioUrl(data);

      if (data.slides?.length || (!videoFmt && imageFmts.length)) {
        const slideRes = await sendSlidesFromOm(sock, m, data, capt.trim());
        const sentImages = hasImageSlide || imageFmts.length > 0;
        if (withAudio || (sentImages && Boolean(audioUrl))) {
          await sendSocialAudio(sock, m, {
            audioUrl,
            cookies: data.sessionCookies,
            videoBuffer: withAudio ? slideRes.firstVideoBuffer : null,
            title: data.title || data.author || "TikTok Audio",
          }).catch((err) => console.warn("[TT_SLIDE_AUDIO_WARN]", err.message));
        }
        await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
        return true;
      }

      if (videoFmt) {
        const buf = await omDownloader.downloadBuffer(videoFmt.dl, { cookies: data.sessionCookies });
        await sock.sendMessage(m.from, { video: buf, caption: capt.trim(), mimetype: "video/mp4", contextInfo: NEWSLETTER_CONTEXT }, { quoted: m });
        if (withAudio) {
          await sendSocialAudio(sock, m, {
            audioUrl: findAudioUrl(data),
            cookies: data.sessionCookies,
            videoBuffer: buf,
            title: data.title || data.author || "TikTok Audio",
          }).catch((err) => console.warn("[TT_AUDIO_WARN]", err.message));
        }
        await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
        return true;
      }
    }
  } catch (omErr) {
    console.warn("[TT_OMDOWN_FALLBACK]", omErr.message);
  }

  try {
    const data = await fallbackTiktokDL(url);
    if (!data?.links?.length) throw new Error("Media tidak ditemukan.");

    const capt = `*TIKTOK DOWNLOADER*\n> ${data.title?.substring(0, 200) || ""}`;
    const photoLinks = data.links.filter((l) => l.text === "photo");
    let fallbackVideoBuf = null;

    if (photoLinks.length) {
      const downloadedPhotos = [];
      for (const photo of photoLinks) {
        try {
          const resp = await axios.get(photo.link, { responseType: "arraybuffer", timeout: 30000 });
          const buffer = Buffer.from(resp.data);
          if (buffer.length) downloadedPhotos.push({ buffer, isVideo: false });
        } catch {}
      }
      await sendMediaAlbumWithCaption(sock, m, downloadedPhotos, capt);
    } else {
      const videoUrl = data.links.find((l) => l.text === "hd")?.link || data.links[0].link;
      if (withAudio && !data.music) {
        fallbackVideoBuf = Buffer.from((await axios.get(videoUrl, { responseType: "arraybuffer", timeout: 45000 })).data);
        await sock.sendMessage(m.from, { video: fallbackVideoBuf, caption: capt, mimetype: "video/mp4", contextInfo: NEWSLETTER_CONTEXT }, { quoted: m });
      } else {
        await sock.sendMessage(m.from, { video: { url: videoUrl }, caption: capt, mimetype: "video/mp4", contextInfo: NEWSLETTER_CONTEXT }, { quoted: m });
      }
    }

    if (withAudio || (photoLinks.length > 0 && Boolean(data.music))) {
      await sendSocialAudio(sock, m, {
        audioUrl: data.music || "",
        videoBuffer: withAudio ? fallbackVideoBuf : null,
        title: data.title || data.author || "TikTok Audio",
      }).catch((err) => console.warn("[TT_FALLBACK_AUDIO_WARN]", err.message));
    }

    await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
    return true;
  } catch (err) {
    console.error("[TIKTOK_DL_ERR]", err);
    await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } }).catch(() => {});
    if (!quiet) await m.reply(res.error(`Gagal download media TikTok: ${err.message}`));
    return false;
  }
}

const tt = {
  cmd: ["tiktok", "tt", "ttdl"],
  category: "downloader",
  desc: "Download TikTok Video / Photo Slideshow (tambah -mp3 untuk media + audio)",
  exec: async (m, { sock, query, text, command }) => {
    const withAudio = hasMp3Flag(m, { query, text });
    const url = extractUrl(m, { query, text });
    if (!/^https?:\/\//i.test(url)) {
      return m.reply(
        res.format(
          m.prefix,
          `${command} <url> [-mp3]`,
          ["https://vt.tiktok.com/...", "https://vt.tiktok.com/... -mp3"],
          "Kirim atau reply link video/foto TikTok (tanpa watermark & slideshow). Tambahkan `-mp3` untuk media + audio MP3.",
          "Download Video & Foto TikTok"
        )
      );
    }

    if (!/tiktok\.com|douyin\.com/i.test(url)) return m.reply(res.invalidUrl("TikTok"));
    return downloadAndSendTikTok(sock, m, url, { withAudio });
  },
};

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

export async function downloadAndSendTwitter(sock, m, targetUrl, { quiet = false } = {}) {
  await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } });

  try {
    const data = await omDownloader.resolve(targetUrl);
    const rawFormats = data.formats || [];

    const videos = rawFormats.filter((f) => f.kind === "video" || (f.dl && !f.id.includes("audio")));
    const photos = (data.slides || []).map((s) => s.downloadUrl || s.imageUrl);

    const title = data.title || "Twitter / X Media";
    const author = data.author ? `@${data.author}` : "X User";
    const caption = `*TWITTER / X*\n\n> *Penulis:* ${author}\n> *Konten:* ${title}`.trim();

    if (videos.length > 0) {
      const bestVideo = videos[0];
      const videoBuffer = await omDownloader.downloadBuffer(bestVideo.dl || bestVideo.downloadUrl, {
        cookies: data.sessionCookies,
      });

      await sock.sendMessage(m.from, { video: videoBuffer, caption }, { quoted: m });
      await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
      return true;
    }

    if (photos.length > 0) {
      for (const photoUrl of photos.slice(0, 5)) {
        await sock.sendMessage(m.from, { image: { url: photoUrl }, caption }, { quoted: m });
      }
      await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
      return true;
    }

    await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
    if (!quiet) await m.reply(res.empty("Tidak ditemukan media video atau foto pada tautan Twitter tersebut."));
    return false;
  } catch (e) {
    console.error("[TWITTER ERROR]", e.message);
    await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } }).catch(() => {});
    if (!quiet) await m.reply(res.error(`Gagal mengunduh media Twitter: ${e.message}`));
    return false;
  }
}

const twitter = {
  cmd: ["twitter", "twit", "x", "xdl"],
  category: "downloader",
  desc: "Mengunduh media video atau gambar dari postingan Twitter / X",
  exec: async (m, { sock, query, text, command }) => {
    const targetUrl = extractUrl(m, { query, text }, /https?:\/\/(?:www\.)?(?:twitter\.com|x\.com)\/[^\s]+/i);

    if (!targetUrl || !targetUrl.match(/(?:twitter\.com|x\.com)/i)) {
      return m.reply(
        res.format(
          m.prefix,
          `${command} <url>`,
          "https://x.com/user/status/123456789",
          "Kirim atau reply tautan postingan Twitter/X yang ingin diunduh.",
          "Twitter / X Downloader"
        )
      );
    }

    return downloadAndSendTwitter(sock, m, targetUrl);
  },
};

const THREADSDL_HEADERS = {
  "Content-Type": "application/json",
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  Origin: "https://www.threadsdl.app",
  Referer: "https://www.threadsdl.app/id/",
};

async function fetchThreadsMediaBuffer(mediaUrl) {
  const proxyUrl = `https://www.threadsdl.app/api/proxy?url=${encodeURIComponent(mediaUrl)}`;
  for (const url of [mediaUrl, proxyUrl]) {
    try {
      const resp = await axios.get(url, {
        responseType: "arraybuffer",
        timeout: 30000,
        headers: { "User-Agent": THREADSDL_HEADERS["User-Agent"], Referer: "https://www.threadsdl.app/" },
      });
      const buf = Buffer.from(resp.data);
      if (buf.length > 0) return buf;
    } catch {}
  }
  throw new Error("Gagal mengunduh berkas media Threads.");
}

async function resolveThreadsViaThreadsDl(targetUrl) {
  const { data } = await axios.post(
    "https://www.threadsdl.app/api/threads",
    { url: targetUrl },
    { headers: THREADSDL_HEADERS, timeout: 25000 }
  );

  const rawMedias = Array.isArray(data?.medias) ? data.medias : [];
  const items = [];
  for (const item of rawMedias) {
    if (item.mediaType === 2 && item.videos?.length && item.videos[0]?.url) {
      items.push({ url: item.videos[0].url, isVideo: true });
    } else if (item.images?.length && item.images[0]?.url) {
      items.push({ url: item.images[0].url, isVideo: false });
    } else if (item.cover) {
      items.push({ url: item.cover, isVideo: false });
    }
  }
  return {
    items,
    username: data?.username || "",
    text: data?.text || "",
  };
}

export async function downloadAndSendThreads(sock, m, targetUrl, { quiet = false } = {}) {
  await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } });

  try {
    let medias = [];
    let authorName = "";
    let postText = "";
    let sourceLabel = "threadsdl.app";

    // 1. Engine utama: threadsdl.app
    try {
      const resTdl = await resolveThreadsViaThreadsDl(targetUrl);
      medias = resTdl.items;
      authorName = resTdl.username;
      postText = resTdl.text;
    } catch (tdlErr) {
      console.warn("[THREADS_DL_FALLBACK]", tdlErr.response?.data?.error || tdlErr.message);
    }

    // 2. Fallback: OmDownloader
    if (!medias.length) {
      const omData = await omDownloader.resolve(targetUrl).catch(() => null);
      if (omData?.success) {
        sourceLabel = "OmDownloader";
        const videoFmt = findVideoFormat(omData);
        if (videoFmt) {
          const buf = await omDownloader.downloadBuffer(videoFmt.dl, { cookies: omData.sessionCookies });
          await sock.sendMessage(
            m.from,
            {
              video: buf,
              caption: `*THREADS DOWNLOADER*\n\n${omData.author ? `> *Author:* ${omData.author}\n` : ""}_Diproses dari ${sourceLabel}._`,
              mimetype: "video/mp4",
              contextInfo: NEWSLETTER_CONTEXT,
            },
            { quoted: m }
          );
          await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
          return true;
        }
        if (omData.slides?.length) {
          await sendSlidesFromOm(sock, m, omData, `*THREADS DOWNLOADER*\n\n_Diproses dari ${sourceLabel}._`);
          const audioUrl = findAudioUrl(omData);
          if (audioUrl && omData.slides.some((s) => s.type !== "video")) {
            await sendSocialAudio(sock, m, {
              audioUrl,
              cookies: omData.sessionCookies,
              title: omData.title || omData.author || "Threads Audio",
            }).catch((err) => console.warn("[THREADS_AUDIO_WARN]", err.message));
          }
          await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
          return true;
        }
      }
    }

    if (!medias.length) {
      await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
      if (!quiet) await m.reply(res.empty("Media Threads tidak ditemukan atau postingan bersifat private."));
      return false;
    }

    const authorLine = authorName ? `*@${authorName}*` : "";
    const textLine = postText ? `: ${postText}` : "";
    const metaBlock = authorLine || postText ? `${authorLine}${textLine}\n\n` : "";
    const capt = `*THREADS DOWNLOADER*\n\n${metaBlock}_Diproses dari ${sourceLabel}._`;

    if (medias.length > 1) {
      const downloaded = [];
      for (const item of medias) {
        try {
          const buffer = await fetchThreadsMediaBuffer(item.url);
          if (buffer?.length) downloaded.push({ buffer, isVideo: item.isVideo });
        } catch {}
      }
      await sendMediaAlbumWithCaption(sock, m, downloaded, capt);
    } else {
      const item = medias[0];
      const buf = await fetchThreadsMediaBuffer(item.url);
      await sock.sendMessage(
        m.from,
        item.isVideo
          ? { video: buf, caption: capt, mimetype: "video/mp4", contextInfo: NEWSLETTER_CONTEXT }
          : { image: buf, caption: capt, contextInfo: NEWSLETTER_CONTEXT },
        { quoted: m }
      );
    }

    await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
    return true;
  } catch (err) {
    console.error("[THREADS_DL_ERR]", err);
    await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } }).catch(() => {});
    if (!quiet) await m.reply(res.error(`Gagal mengambil media Threads: ${err.response?.data?.error || err.message}`));
    return false;
  }
}

const threads = {
  cmd: ["threads", "thread", "threadsmate"],
  category: "downloader",
  desc: "Download media (video/photo/GIF) dari Threads",
  exec: async (m, { sock, query, text, command }) => {
    const targetUrl = extractUrl(m, { query, text });

    if (!targetUrl || !/threads\.(net|net\/|com)/i.test(targetUrl)) {
      return m.reply(
        res.format(
          m.prefix,
          `${command} <url>`,
          "https://www.threads.net/@user/post/...",
          "Kirim atau reply link postingan Threads (video/foto/GIF).",
          "Threads Media Downloader"
        )
      );
    }

    return downloadAndSendThreads(sock, m, targetUrl);
  },
};

export default [ig, tt, fb, twitter, threads];

import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import ffmpegInstaller from "@ffmpeg-installer/ffmpeg";
import sharp from "sharp";
import yts from "yt-search";
import { downloadContentFromMessage } from "baileys";
import { OmDownloader } from "../../src/omdown.js";
import DATA_PATHS from "../../src/paths.js";
import { res } from "../../src/response.js";
import { removeBackground } from "../../src/scrape/backgroundremover.js";
import ytMusic from "../../src/scrape/ytmusic.js";
import { ytDlpDownload } from "../../src/scrape/ytdlp.js";
import { assertSafePublicUrl } from "../../src/utils.js";
import postermusic from "../../src/lib/postermusic/plugin.js";

const FFMPEG_BIN = ffmpegInstaller.path || "ffmpeg";
const omDownloader = new OmDownloader();

const DEFAULT_MODEL = "orbit";
const DEFAULT_RATIO = "9:16";
const DEFAULT_DURATION = 12;
const MAX_SONGS = 5;
const MAX_DURATION = 30;
const MIN_DURATION = 5;
const MAX_AUDIO_SIZE = 25 * 1024 * 1024;
const MAX_VIDEO_SIZE = 64 * 1024 * 1024;

const RATIO_DIMS = {
  "9:16": { w: 720, h: 1280 },
  "4:5": { w: 720, h: 900 },
  "1:1": { w: 720, h: 720 },
  "16:9": { w: 1280, h: 720 },
};

const VALID_MODELS = new Set(["orbit", "vinyl", "card", "stack"]);

function xmlEscape(str = "") {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function truncateText(str = "", max = 26) {
  const clean = String(str || "").replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, Math.max(1, max - 1)).trimEnd()}…`;
}

export function parseMusicVidInput(args = []) {
  let input = args.join(" ").trim();
  const params = {};
  const regex = /(\w+)=("[^"]*"|'[^']*'|\S+)/g;

  for (const match of input.matchAll(regex)) {
    params[match[1].toLowerCase()] = match[2].replace(/^["']|["']$/g, "");
  }

  input = input.replace(regex, " ").trim();
  const songs = input
    .split("|")
    .map((s) => s.trim())
    .filter(Boolean);

  return { params, songs };
}

function getImageSource(m) {
  const candidates = [m.quoted, m].filter(Boolean);
  for (const target of candidates) {
    const mime =
      target.mimetype ||
      target.msg?.mimetype ||
      target.message?.imageMessage?.mimetype ||
      "";
    const isImage =
      mime.startsWith("image/") ||
      target.type === "imageMessage" ||
      Boolean(target.msg?.imageMessage) ||
      Boolean(target.message?.imageMessage);
    if (isImage) return { target, mime: mime || "image/jpeg" };
  }
  return null;
}

async function downloadImageBuffer(target) {
  if (typeof target.download === "function") {
    const result = await target.download();
    if (Buffer.isBuffer(result) && result.length) return result;
    if (result instanceof Uint8Array && result.length) return Buffer.from(result);
  }

  const imgMsg =
    target.msg?.imageMessage ||
    target.message?.imageMessage ||
    target.msg;
  if (!imgMsg) throw new Error("Struktur pesan gambar tidak ditemukan.");

  const stream = await downloadContentFromMessage(imgMsg, "image");
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  const buffer = Buffer.concat(chunks);
  if (!buffer.length) throw new Error("Gagal mengunduh gambar.");
  return buffer;
}

async function fetchBufferSafe(url, timeoutMs = 20000) {
  const safe = await assertSafePublicUrl(url);
  const resp = await fetch(safe, {
    headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  return Buffer.from(await resp.arrayBuffer());
}

async function searchTrackMetadata(query) {
  // 1. YouTube Music search (metadata lagu paling akurat: title + artist + square art)
  try {
    const ytm = await ytMusic.search(query, { filter: "songs", limit: 1 });
    const list = Array.isArray(ytm) ? ytm : ytm?.results || ytm?.songs || [];
    const hit = list[0];
    if (hit && (hit.videoId || hit.url)) {
      const videoId = hit.videoId || "";
      const artist = Array.isArray(hit.artists)
        ? hit.artists.map((a) => a.name || a).filter(Boolean).join(", ")
        : hit.artist || hit.author || "Unknown Artist";
      const thumb = Array.isArray(hit.thumbnails)
        ? hit.thumbnails[hit.thumbnails.length - 1]?.url
        : hit.thumbnail || "";
      return {
        title: hit.title || hit.name || query,
        artist,
        url: hit.url || `https://www.youtube.com/watch?v=${videoId}`,
        thumbnail: thumb || (videoId ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` : ""),
        durationSec: Number(hit.durationSeconds || hit.duration?.seconds) || 180,
      };
    }
  } catch {}

  // 2. Fallback yt-search
  const search = await yts(query);
  const vid = search?.videos?.[0];
  if (!vid) {
    return {
      title: query,
      artist: "Music Track",
      url: "",
      thumbnail: "",
      durationSec: 180,
    };
  }

  return {
    title: vid.title || query,
    artist: vid.author?.name || "Unknown Artist",
    url: vid.url,
    thumbnail: vid.thumbnail || vid.image || "",
    durationSec: Number(vid.seconds) || 180,
  };
}

async function resolveAudioBuffer(videoUrl) {
  if (!videoUrl) throw new Error("URL lagu tidak ditemukan.");

  // Engine 1: OmDownloader
  try {
    const data = await omDownloader.resolve(videoUrl);
    const audioFmt = data.formats?.find((f) => f.kind === "audio" && f.dl);
    if (audioFmt?.dl) {
      const buffer = await omDownloader.downloadBuffer(audioFmt.dl, { cookies: data.sessionCookies });
      if (buffer.length > 0 && buffer.length <= MAX_AUDIO_SIZE) return buffer;
    }
  } catch (err) {
    console.warn("[MUSICVID_AUDIO_OM]", err.message);
  }

  // Engine 2: YouTube Music Innertube
  try {
    const ytm = await ytMusic.download(videoUrl, { format: "mp3", buffer: true });
    if (ytm?.buffer?.length > 0 && ytm.buffer.length <= MAX_AUDIO_SIZE) return ytm.buffer;
  } catch (err) {
    console.warn("[MUSICVID_AUDIO_YTM]", err.message);
  }

  // Engine 3: yt-dlp
  const dl = await ytDlpDownload(videoUrl, "mp3");
  try {
    const buffer = fs.readFileSync(dl.filePath);
    if (buffer.length > 0 && buffer.length <= MAX_AUDIO_SIZE) return buffer;
  } finally {
    dl.cleanup();
  }

  throw new Error("Gagal mengambil audio lagu secara lokal.");
}

async function createBackdropImage(photoBuffer, w, h, model, { autoBlur = false } = {}) {
  const isCard = model === "card" || model === "stack";
  const blurSigma = autoBlur ? 18 : model === "vinyl" ? 4 : 0;
  let pipeline;
  if (photoBuffer?.length) {
    pipeline = sharp(photoBuffer)
      .rotate()
      .resize(w, h, { fit: "cover", position: "attention" });
    if (blurSigma > 0) pipeline = pipeline.blur(blurSigma);
  } else {
    const gradSvg = Buffer.from(
      `<svg width="${w}" height="${h}" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="#141e30"/>
            <stop offset="50%" stop-color="#1b263b"/>
            <stop offset="100%" stop-color="#0d1321"/>
          </linearGradient>
        </defs>
        <rect width="${w}" height="${h}" fill="url(#bg)"/>
      </svg>`
    );
    pipeline = sharp(gradSvg);
  }

  // Untuk model=card, pertahankan foto asli tetap cerah & natural agar selaras sempurna dengan cutout subjek
  if (isCard && !autoBlur) {
    return pipeline.png().toBuffer();
  }

  const vignetteSvg = Buffer.from(
    `<svg width="${w}" height="${h}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <radialGradient id="vig" cx="50%" cy="46%" r="72%">
          <stop offset="0%" stop-color="#000000" stop-opacity="0.06"/>
          <stop offset="68%" stop-color="#000000" stop-opacity="0.32"/>
          <stop offset="100%" stop-color="#000000" stop-opacity="0.72"/>
        </radialGradient>
        <linearGradient id="btm" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#000000" stop-opacity="0.28"/>
          <stop offset="35%" stop-color="#000000" stop-opacity="0.0"/>
          <stop offset="72%" stop-color="#000000" stop-opacity="0.22"/>
          <stop offset="100%" stop-color="#000000" stop-opacity="0.78"/>
        </linearGradient>
      </defs>
      <rect width="${w}" height="${h}" fill="url(#vig)"/>
      <rect width="${w}" height="${h}" fill="url(#btm)"/>
    </svg>`
  );

  return pipeline
    .composite([{ input: vignetteSvg, blend: "over" }])
    .jpeg({ quality: 92 })
    .toBuffer();
}

function fmtCardTimestamp(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, "0")}`;
}

async function createVerticalPlayerCardPng(track, { width = 282, angleDeg = 0, index = 0 } = {}) {
  const height = Math.round(width * 1.56);
  const pad = Math.round(width * 0.06);
  const artSize = width - pad * 2;
  const thumbPng = await createRoundedThumb(track.thumbBuffer, artSize, 0.055);

  const totalSec = Math.max(90, Number(track.durationSec) || 205);
  const progRatio = [0.34, 0.42, 0.56, 0.28, 0.48][index % 5];
  const elapsedSec = Math.round(totalSec * progRatio);
  const remainSec = Math.max(10, totalSec - elapsedSec);
  const elapsedTxt = fmtCardTimestamp(elapsedSec);
  const remainTxt = `-${fmtCardTimestamp(remainSec)}`;

  const title = xmlEscape(truncateText(track.title, 20));
  const artist = xmlEscape(truncateText(track.artist, 26));

  const infoTop = pad + artSize;
  const infoH = height - infoTop;
  const yBrand = infoTop + Math.round(infoH * 0.13);
  const yTitle = infoTop + Math.round(infoH * 0.29);
  const yArtist = infoTop + Math.round(infoH * 0.41);
  const yProg = infoTop + Math.round(infoH * 0.51);
  const yTime = infoTop + Math.round(infoH * 0.62);
  const yCtrl = infoTop + Math.round(infoH * 0.76);
  const yVol = infoTop + Math.round(infoH * 0.91);

  const barX = pad;
  const barW = width - pad * 2;
  const filledW = Math.round(barW * progRatio);
  const midX = Math.round(width / 2);

  // Margin luar 18px untuk sparkle sudut + drop shadow lembut
  const m = 18;
  const cw = width + m * 2;
  const ch = height + m * 2;

  const cardSvg = Buffer.from(
    `<svg width="${cw}" height="${ch}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="vglass" x1="0" y1="0" x2="0.8" y2="1">
          <stop offset="0%" stop-color="#22272f" stop-opacity="0.72"/>
          <stop offset="55%" stop-color="#171b22" stop-opacity="0.78"/>
          <stop offset="100%" stop-color="#0e1116" stop-opacity="0.84"/>
        </linearGradient>
        <radialGradient id="glint" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stop-color="#ffffff" stop-opacity="0.95"/>
          <stop offset="45%" stop-color="#ffffff" stop-opacity="0.35"/>
          <stop offset="100%" stop-color="#ffffff" stop-opacity="0"/>
        </radialGradient>
      </defs>

      <!-- Soft drop shadow -->
      <rect x="${m + 3}" y="${m + 7}" width="${width}" height="${height}" rx="18" fill="#000000" fill-opacity="0.32"/>

      <!-- Frosted glass card body -->
      <rect x="${m}" y="${m}" width="${width}" height="${height}" rx="18" fill="url(#vglass)" stroke="#ffffff" stroke-opacity="0.36" stroke-width="1.4"/>
      <rect x="${m + 1.5}" y="${m + 1.5}" width="${width - 3}" height="${height - 3}" rx="17" fill="none" stroke="#ffffff" stroke-opacity="0.08" stroke-width="1"/>

      <!-- Corner sparkle glint -->
      <circle cx="${m + 6}" cy="${m + 6}" r="14" fill="url(#glint)"/>
      <path d="M${m + 6} ${m - 5} L${m + 8} ${m + 4} L${m + 17} ${m + 6} L${m + 8} ${m + 8} L${m + 6} ${m + 17} L${m + 4} ${m + 8} L${m - 5} ${m + 6} L${m + 4} ${m + 4} Z" fill="#ffffff" fill-opacity="0.92"/>

      <!-- Brand micro label -->
      <text x="${m + barX}" y="${m + yBrand}" fill="#cbd5e1" fill-opacity="0.78" font-family="DejaVu Sans, Arial, Helvetica, sans-serif" font-size="10" font-weight="600">∿ Lysia</text>

      <!-- Title & Heart outline -->
      <text x="${m + barX}" y="${m + yTitle}" fill="#ffffff" font-family="DejaVu Sans, Arial, Helvetica, sans-serif" font-size="16" font-weight="700">${title}</text>
      <path d="M${m + width - pad - 8} ${m + yTitle - 1} c-3.2-2.7-6-5.2-6-8.1 0-2.2 1.7-3.8 3.8-3.8 1.2 0 2.3.6 3.0 1.5.7-.9 1.8-1.5 3.0-1.5 2.1 0 3.8 1.6 3.8 3.8 0 2.9-2.8 5.4-6 8.1l-.8.7-.8-.7z" fill="none" stroke="#ffffff" stroke-opacity="0.82" stroke-width="1.4"/>

      <!-- Artist -->
      <text x="${m + barX}" y="${m + yArtist}" fill="#cbd5e1" fill-opacity="0.82" font-family="DejaVu Sans, Arial, Helvetica, sans-serif" font-size="11.5" font-weight="400">${artist}</text>

      <!-- Progress bar -->
      <rect x="${m + barX}" y="${m + yProg}" width="${barW}" height="3" rx="1.5" fill="#ffffff" fill-opacity="0.26"/>
      <rect x="${m + barX}" y="${m + yProg}" width="${filledW}" height="3" rx="1.5" fill="#ffffff" fill-opacity="0.92"/>
      <circle cx="${m + barX + filledW}" cy="${m + yProg + 1.5}" r="4" fill="#ffffff"/>

      <!-- Timestamps -->
      <text x="${m + barX}" y="${m + yTime}" fill="#cbd5e1" fill-opacity="0.76" font-family="DejaVu Sans, Arial, Helvetica, sans-serif" font-size="9.5">${elapsedTxt}</text>
      <text x="${m + width - pad}" y="${m + yTime}" text-anchor="end" fill="#cbd5e1" fill-opacity="0.76" font-family="DejaVu Sans, Arial, Helvetica, sans-serif" font-size="9.5">${remainTxt}</text>

      <!-- Media controls: Prev | Pause | Next -->
      <g fill="#ffffff" fill-opacity="0.95">
        <!-- Prev (double left arrows) -->
        <polygon points="${m + midX - 42},${m + yCtrl} ${m + midX - 31},${m + yCtrl - 6.5} ${m + midX - 31},${m + yCtrl + 6.5}"/>
        <polygon points="${m + midX - 53},${m + yCtrl} ${m + midX - 42},${m + yCtrl - 6.5} ${m + midX - 42},${m + yCtrl + 6.5}"/>
        <!-- Pause -->
        <rect x="${m + midX - 7.5}" y="${m + yCtrl - 9.5}" width="5" height="19" rx="1.4"/>
        <rect x="${m + midX + 2.5}" y="${m + yCtrl - 9.5}" width="5" height="19" rx="1.4"/>
        <!-- Next (double right arrows) -->
        <polygon points="${m + midX + 42},${m + yCtrl} ${m + midX + 31},${m + yCtrl - 6.5} ${m + midX + 31},${m + yCtrl + 6.5}"/>
        <polygon points="${m + midX + 53},${m + yCtrl} ${m + midX + 42},${m + yCtrl - 6.5} ${m + midX + 42},${m + yCtrl + 6.5}"/>
      </g>

      <!-- Volume bar -->
      <path d="M${m + barX} ${m + yVol - 2.5} h2.8 l2.8 -2.3 v8.6 l-2.8 -2.3 h-2.8 z" fill="#ffffff" fill-opacity="0.75"/>
      <rect x="${m + barX + 13}" y="${m + yVol - 1.4}" width="${barW - 28}" height="2.8" rx="1.4" fill="#ffffff" fill-opacity="0.24"/>
      <rect x="${m + barX + 13}" y="${m + yVol - 1.4}" width="${Math.round((barW - 28) * 0.72)}" height="2.8" rx="1.4" fill="#ffffff" fill-opacity="0.88"/>
      <path d="M${m + width - pad - 10} ${m + yVol - 2.5} h2.4 l2.8 -2.3 v8.6 l-2.8 -2.3 h-2.4 z" fill="#ffffff" fill-opacity="0.82"/>
      <path d="M${m + width - pad - 2} ${m + yVol - 3} q2.5 3 0 6" fill="none" stroke="#ffffff" stroke-opacity="0.82" stroke-width="1.25" stroke-linecap="round"/>
    </svg>`
  );

  const composed = await sharp(cardSvg)
    .composite([{ input: thumbPng, left: m + pad, top: m + pad }])
    .png()
    .toBuffer();

  if (angleDeg) {
    return sharp(composed)
      .rotate(angleDeg, { background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .png()
      .toBuffer();
  }
  return composed;
}

async function createRoundedThumb(thumbBuf, size, radiusRatio = 0.18) {
  const r = Math.max(6, Math.round(size * radiusRatio));
  const mask = Buffer.from(
    `<svg width="${size}" height="${size}" xmlns="http://www.w3.org/2000/svg">
      <rect x="0" y="0" width="${size}" height="${size}" rx="${r}" ry="${r}" fill="#fff"/>
    </svg>`
  );

  if (thumbBuf?.length) {
    try {
      return await sharp(thumbBuf)
        .resize(size, size, { fit: "cover" })
        .composite([{ input: mask, blend: "dest-in" }])
        .png()
        .toBuffer();
    } catch {}
  }

  // Fallback cover art jika thumbnail gagal diunduh
  const fallbackSvg = Buffer.from(
    `<svg width="${size}" height="${size}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#1db954"/>
          <stop offset="100%" stop-color="#121826"/>
        </linearGradient>
      </defs>
      <rect width="${size}" height="${size}" rx="${Math.round(size * 0.18)}" fill="url(#g)"/>
      <circle cx="${size / 2}" cy="${size / 2}" r="${Math.round(size * 0.22)}" fill="none" stroke="#ffffff" stroke-width="4" opacity="0.85"/>
      <circle cx="${size / 2}" cy="${size / 2}" r="${Math.round(size * 0.06)}" fill="#ffffff"/>
    </svg>`
  );
  return sharp(fallbackSvg).png().toBuffer();
}

async function createSongCardPng(track, { width = 420, height = 104, accent = "#1db954", index = 0 } = {}) {
  const pad = 14;
  const thumbSize = height - pad * 2;
  const thumbPng = await createRoundedThumb(track.thumbBuffer, thumbSize);

  const titleFont = height <= 88 ? 18 : 21;
  const artistFont = height <= 88 ? 14 : 16;
  const titleMax = Math.floor((width - thumbSize - 76) / (titleFont * 0.55));
  const artistMax = Math.floor((width - thumbSize - 76) / (artistFont * 0.56));
  const title = xmlEscape(truncateText(track.title, Math.max(12, titleMax)));
  const artist = xmlEscape(truncateText(track.artist, Math.max(14, artistMax)));
  const textX = pad + thumbSize + 14;

  const cardSvg = Buffer.from(
    `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="glass" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#141821" stop-opacity="0.86"/>
          <stop offset="100%" stop-color="#0b0e14" stop-opacity="0.76"/>
        </linearGradient>
      </defs>
      <rect x="1.5" y="1.5" width="${width - 3}" height="${height - 3}" rx="20" fill="url(#glass)" stroke="#ffffff" stroke-opacity="0.24" stroke-width="1.5"/>
      <text x="${textX}" y="${Math.round(height * 0.42)}" fill="#ffffff" font-family="DejaVu Sans, Arial, Helvetica, sans-serif" font-size="${titleFont}" font-weight="700">${title}</text>
      <text x="${textX}" y="${Math.round(height * 0.69)}" fill="#cbd5e1" font-family="DejaVu Sans, Arial, Helvetica, sans-serif" font-size="${artistFont}" font-weight="400">${artist}</text>
      <circle cx="${width - 26}" cy="${Math.round(height * 0.5)}" r="14" fill="${accent}" fill-opacity="0.92"/>
      <polygon points="${width - 30},${Math.round(height * 0.5) - 5} ${width - 30},${Math.round(height * 0.5) + 5} ${width - 20},${Math.round(height * 0.5)}" fill="#0b0e14"/>
      <text x="${textX}" y="${height - 9}" fill="${accent}" font-family="DejaVu Sans, Arial, Helvetica, sans-serif" font-size="10.5" font-weight="700" opacity="0.9">TRACK 0${index + 1}</text>
    </svg>`
  );

  return sharp(cardSvg)
    .composite([{ input: thumbPng, left: pad, top: pad }])
    .png()
    .toBuffer();
}

async function createVinylDiscPng(thumbBuf, size = 340) {
  const half = size / 2;
  const labelSize = Math.round(size * 0.42);
  const labelMask = Buffer.from(
    `<svg width="${labelSize}" height="${labelSize}" xmlns="http://www.w3.org/2000/svg">
      <circle cx="${labelSize / 2}" cy="${labelSize / 2}" r="${labelSize / 2}" fill="#fff"/>
    </svg>`
  );

  let labelPng;
  if (thumbBuf?.length) {
    try {
      labelPng = await sharp(thumbBuf)
        .resize(labelSize, labelSize, { fit: "cover" })
        .composite([{ input: labelMask, blend: "dest-in" }])
        .png()
        .toBuffer();
    } catch {}
  }

  const vinylSvg = Buffer.from(
    `<svg width="${size}" height="${size}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <radialGradient id="disc" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stop-color="#222731"/>
          <stop offset="48%" stop-color="#0f1218"/>
          <stop offset="76%" stop-color="#1b202b"/>
          <stop offset="100%" stop-color="#090b10"/>
        </radialGradient>
      </defs>
      <circle cx="${half}" cy="${half}" r="${half - 3}" fill="url(#disc)" stroke="#ffffff" stroke-opacity="0.22" stroke-width="2.5"/>
      <circle cx="${half}" cy="${half}" r="${Math.round(half * 0.85)}" fill="none" stroke="#ffffff" stroke-opacity="0.08" stroke-width="1.5"/>
      <circle cx="${half}" cy="${half}" r="${Math.round(half * 0.72)}" fill="none" stroke="#ffffff" stroke-opacity="0.09" stroke-width="1.5"/>
      <circle cx="${half}" cy="${half}" r="${Math.round(half * 0.58)}" fill="none" stroke="#ffffff" stroke-opacity="0.08" stroke-width="1.5"/>
      <circle cx="${half}" cy="${half}" r="${Math.round(labelSize / 2) + 3}" fill="#1db954" fill-opacity="0.8"/>
    </svg>`
  );

  const holeSvg = Buffer.from(
    `<svg width="${size}" height="${size}" xmlns="http://www.w3.org/2000/svg">
      <circle cx="${half}" cy="${half}" r="11" fill="#0b0e14" stroke="#ffffff" stroke-opacity="0.45" stroke-width="2"/>
    </svg>`
  );

  const layers = [];
  if (labelPng) {
    const offset = Math.round((size - labelSize) / 2);
    layers.push({ input: labelPng, left: offset, top: offset });
  }
  layers.push({ input: holeSvg, left: 0, top: 0 });

  return sharp(vinylSvg).composite(layers).png().toBuffer();
}

function runFfmpeg(args, timeoutMs = 180000) {
  return new Promise((resolve, reject) => {
    const proc = spawn(FFMPEG_BIN, args, { windowsHide: true });
    let stderr = "";
    const timer = setTimeout(() => {
      try { proc.kill("SIGKILL"); } catch {}
      reject(new Error("Render FFmpeg melebihi batas waktu."));
    }, timeoutMs);

    proc.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
      if (stderr.length > 8000) stderr = stderr.slice(-8000);
    });
    proc.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    proc.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`FFmpeg gagal (code ${code}): ${stderr.slice(-300)}`));
    });
  });
}

async function renderLocalMusicVideo({
  photoBuffer,
  autoBlurBackdrop = false,
  foregroundCutoutBuffer = null,
  tracks,
  audioBuffer,
  model = DEFAULT_MODEL,
  ratio = DEFAULT_RATIO,
  duration = DEFAULT_DURATION,
  startSec = 0,
}) {
  const { w, h } = RATIO_DIMS[ratio] || RATIO_DIMS[DEFAULT_RATIO];
  const runDir = path.join(DATA_PATHS.tmpDir, `mvid_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`);
  fs.mkdirSync(runDir, { recursive: true });

  try {
    const isCardModel = model === "card" || model === "stack";
    const bgPath = path.join(runDir, isCardModel ? "bg.png" : "bg.jpg");
    const audioPath = path.join(runDir, "audio.mp3");
    const outPath = path.join(runDir, "out.mp4");

    const bgBuf = await createBackdropImage(photoBuffer, w, h, model, { autoBlur: autoBlurBackdrop });
    fs.writeFileSync(bgPath, bgBuf);
    fs.writeFileSync(audioPath, audioBuffer);

    const fps = 30;
    const totalFrames = duration * fps;
    const inputs = [
      "-y",
      "-loop", "1", "-framerate", String(fps), "-i", bgPath,
      "-ss", String(startSec), "-i", audioPath,
    ];

    const filters = [];

    // =========================================================================
    // MODEL = CARD: 3-Layer Depth (Foto Asli -> Kartu Vertikal Miring -> Cutout Subjek di Depan!)
    // =========================================================================
    if (isCardModel) {
      filters.push(`[0:v]scale=${w}:${h},format=rgba[bg]`);
      let lastVideo = "bg";

      // Jika hanya 1 lagu, tampilkan 1 kartu elegan di pojok atas; 2-4 lagu tersebar di 4 sudut seperti referensi
      const cardW = Math.round(Math.min(w * 0.39, h * 0.25));
      const allSlots = [
        { xPct: 0.012, yPct: 0.11, angle: -4.8, phase: 0.0 },
        { xPct: 0.555, yPct: 0.075, angle: 4.5, phase: 1.4 },
        { xPct: 0.015, yPct: 0.515, angle: -3.2, phase: 2.6 },
        { xPct: 0.55, yPct: 0.485, angle: 3.2, phase: 3.9 },
        { xPct: 0.28, yPct: 0.27, angle: -1.5, phase: 5.1 },
      ];

      const displayTracks = tracks.slice(0, 5);
      // Untuk 2 lagu gunakan diagonal (kiri-atas & kanan-atas) agar subjek di tengah tetap lega
      const slotIndices =
        displayTracks.length === 1
          ? [1]
          : displayTracks.length === 2
            ? [0, 1]
            : displayTracks.map((_, idx) => idx);

      let nextInputIdx = 2;
      for (let i = 0; i < displayTracks.length; i++) {
        const slot = allSlots[slotIndices[i]];
        const cPath = path.join(runDir, `vcard_${i}.png`);
        const cBuf = await createVerticalPlayerCardPng(displayTracks[i], {
          width: cardW,
          angleDeg: slot.angle,
          index: i,
        });
        fs.writeFileSync(cPath, cBuf);

        const meta = await sharp(cBuf).metadata();
        const maxX = Math.max(0, w - (meta.width || cardW));
        const maxY = Math.max(0, h - (meta.height || Math.round(cardW * 1.44)));
        const px = Math.min(maxX, Math.max(0, Math.round(w * slot.xPct)));
        const py = Math.min(maxY, Math.max(0, Math.round(h * slot.yPct)));

        inputs.push("-loop", "1", "-framerate", String(fps), "-i", cPath);
        const inIdx = nextInputIdx++;
        const nextLabel = `v_vc${i}`;
        filters.push(
          `[${lastVideo}][${inIdx}:v]overlay=x=${px}:y='${py}+7*sin(t*1.35+${slot.phase.toFixed(2)})':shortest=1[${nextLabel}]`
        );
        lastVideo = nextLabel;
      }

      // Layer 3 (PALING DEPAN): Subject Cutout sehingga subjek/orang/hewan menonjol di depan kartu musik!
      if (foregroundCutoutBuffer?.length) {
        const fgPath = path.join(runDir, "fg.png");
        const fgAligned = await sharp(foregroundCutoutBuffer)
          .resize(w, h, { fit: "fill" })
          .png()
          .toBuffer();
        fs.writeFileSync(fgPath, fgAligned);
        inputs.push("-loop", "1", "-framerate", String(fps), "-i", fgPath);
        const fgIdx = nextInputIdx++;
        filters.push(`[${lastVideo}][${fgIdx}:v]overlay=x=0:y=0:shortest=1[v_fg]`);
        lastVideo = "v_fg";
      }

      const fadeOutVideoStart = Math.max(0.5, duration - 0.8).toFixed(2);
      const fadeOutAudioStart = Math.max(0.5, duration - 1.2).toFixed(2);
      filters.push(
        `[${lastVideo}]format=yuv420p,fade=t=in:st=0:d=0.4,fade=t=out:st=${fadeOutVideoStart}:d=0.8[vout]`
      );
      filters.push(
        `[1:a]atrim=0:${duration},asetpts=PTS-STARTPTS,` +
        `afade=t=in:st=0:d=0.5,afade=t=out:st=${fadeOutAudioStart}:d=1.2[aout]`
      );

      const ffmpegArgs = [
        ...inputs,
        "-filter_complex", filters.join(";"),
        "-map", "[vout]",
        "-map", "[aout]",
        "-t", String(duration),
        "-c:v", "libx264",
        "-preset", "veryfast",
        "-crf", "22",
        "-pix_fmt", "yuv420p",
        "-r", String(fps),
        "-c:a", "aac",
        "-b:a", "128k",
        "-ar", "44100",
        "-movflags", "+faststart",
        outPath,
      ];

      await runFfmpeg(ffmpegArgs);
      const outBuffer = fs.readFileSync(outPath);
      if (!outBuffer.length) throw new Error("Hasil render video kosong.");
      if (outBuffer.length > MAX_VIDEO_SIZE) throw new Error("Ukuran video melebihi batas 64 MB.");
      return outBuffer;
    }

    // =========================================================================
    // MODEL = ORBIT / VINYL
    // =========================================================================
    const isMultiOrbit = model === "orbit" && tracks.length >= 2;
    const cardWidth = isMultiOrbit
      ? Math.min(350, Math.round(w * 0.50))
      : Math.min(460, Math.round(w * 0.68));
    const cardHeight = isMultiOrbit ? 86 : tracks.length >= 4 ? 92 : 102;
    const cardPaths = [];
    for (let i = 0; i < tracks.length; i++) {
      const cPath = path.join(runDir, `card_${i}.png`);
      const cBuf = await createSongCardPng(tracks[i], { width: cardWidth, height: cardHeight, index: i });
      fs.writeFileSync(cPath, cBuf);
      cardPaths.push(cPath);
    }

    // Background slow zoom-in (cinematic motion)
    const zoomW = Math.round(w * 1.06);
    const zoomH = Math.round(h * 1.06);
    filters.push(
      `[0:v]scale=${zoomW}:${zoomH}:force_original_aspect_ratio=increase,crop=${zoomW}:${zoomH},` +
      `zoompan=z='min(zoom+0.0004,1.06)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${totalFrames}:s=${w}x${h}:fps=${fps},format=rgba[bg]`
    );

    // Subtle animated audio waveform bar at bottom
    const waveW = Math.round(w * 0.78);
    const waveH = 64;
    const waveX = Math.round((w - waveW) / 2);
    const waveY = h - waveH - 28;
    filters.push(
      `[1:a]atrim=0:${duration},asetpts=PTS-STARTPTS,showwaves=s=${waveW}x${waveH}:mode=cline:rate=${fps}:colors=0xffffff@0.78,format=rgba[wave]`
    );

    let lastVideo = "bg";

    if (model === "vinyl") {
      const vinylSize = Math.min(340, Math.round(Math.min(w, h) * 0.46));
      const vinylPath = path.join(runDir, "vinyl.png");
      fs.writeFileSync(vinylPath, await createVinylDiscPng(tracks[0]?.thumbBuffer, vinylSize));
      inputs.push("-loop", "1", "-framerate", String(fps), "-i", vinylPath);
      const vinylIdx = 2;

      const vx = Math.round((w - vinylSize) / 2);
      const vy = Math.round(h * 0.24);
      filters.push(
        `[${vinylIdx}:v]format=rgba,rotate='t*0.85':c=none:ow=${vinylSize}:oh=${vinylSize}[vrot]`
      );
      filters.push(`[${lastVideo}][vrot]overlay=x=${vx}:y=${vy}:shortest=1[v_after_disc]`);
      lastVideo = "v_after_disc";

      // Main track card below vinyl
      inputs.push("-loop", "1", "-framerate", String(fps), "-i", cardPaths[0]);
      const cardIdx = 3;
      const cx = Math.round((w - cardWidth) / 2);
      const cy = Math.min(waveY - cardHeight - 24, vy + vinylSize + 44);
      filters.push(
        `[${lastVideo}][${cardIdx}:v]overlay=x=${cx}:y='${cy}+6*sin(t*1.6)':shortest=1[v_cards]`
      );
      lastVideo = "v_cards";
    } else {
      // model === "orbit" (default): kartu-kartu lagu mengorbit halus secara elips
      const cx = Math.round((w - cardWidth) / 2);
      const cy = Math.round(h * 0.46 - cardHeight / 2);
      const rx = Math.max(36, Math.round((w - cardWidth) * 0.44));
      const ry = Math.max(60, Math.round((h * 0.64 - cardHeight) * 0.46));
      const speed = 0.55;

      for (let i = 0; i < cardPaths.length; i++) {
        inputs.push("-loop", "1", "-framerate", String(fps), "-i", cardPaths[i]);
        const inIdx = 2 + i;
        const phase = ((2 * Math.PI * i) / Math.max(1, cardPaths.length)).toFixed(3);
        const nextLabel = `v_o${i}`;
        const xExpr = `${cx}+${rx}*cos(${speed}*t+${phase})`;
        const yExpr = `${cy}+${ry}*sin(${speed}*t+${phase})`;
        filters.push(
          `[${lastVideo}][${inIdx}:v]overlay=x='${xExpr}':y='${yExpr}':shortest=1[${nextLabel}]`
        );
        lastVideo = nextLabel;
      }
    }

    // Overlay waveform + fade in/out video & audio
    const fadeOutVideoStart = Math.max(0.5, duration - 0.8).toFixed(2);
    const fadeOutAudioStart = Math.max(0.5, duration - 1.2).toFixed(2);
    filters.push(
      `[${lastVideo}][wave]overlay=x=${waveX}:y=${waveY}:shortest=1,format=yuv420p,` +
      `fade=t=in:st=0:d=0.4,fade=t=out:st=${fadeOutVideoStart}:d=0.8[vout]`
    );
    filters.push(
      `[1:a]atrim=0:${duration},asetpts=PTS-STARTPTS,` +
      `afade=t=in:st=0:d=0.5,afade=t=out:st=${fadeOutAudioStart}:d=1.2[aout]`
    );

    const ffmpegArgs = [
      ...inputs,
      "-filter_complex", filters.join(";"),
      "-map", "[vout]",
      "-map", "[aout]",
      "-t", String(duration),
      "-c:v", "libx264",
      "-preset", "veryfast",
      "-crf", "23",
      "-pix_fmt", "yuv420p",
      "-r", String(fps),
      "-c:a", "aac",
      "-b:a", "128k",
      "-ar", "44100",
      "-movflags", "+faststart",
      outPath,
    ];

    await runFfmpeg(ffmpegArgs);
    const outBuffer = fs.readFileSync(outPath);
    if (!outBuffer.length) throw new Error("Hasil render video kosong.");
    if (outBuffer.length > MAX_VIDEO_SIZE) throw new Error("Ukuran video melebihi batas 64 MB.");
    return outBuffer;
  } finally {
    fs.rmSync(runDir, { recursive: true, force: true });
  }
}

const musicvid = {
  cmd: ["musicvid", "mvid", "mvcard", "songcard"],
  category: "media",
  desc: "Membuat video animasi musik (orbit/vinyl/card) 100% lokal dari foto & judul lagu",
  exec: async (m, { sock, args, command }) => {
    const pfx = m.prefix ?? ".";
    const { params, songs } = parseMusicVidInput(args);

    const imageSource = !params.media ? getImageSource(m) : null;
    if (!songs.length && !params.audio && !params.audio_song) {
      return m.reply(
        res.format(
          pfx,
          `${command} <lagu1 | lagu2> [opsi=nilai]`,
          [
            "Bahtera Cinta | Mangu",
            "boys dont cry model=vinyl",
            "About You | Multo model=orbit ratio=9:16 duration=12",
            "Sialan | Komang | Evaluasi model=card",
          ],
          "Bisa langsung ketik judul lagu (background otomatis dari cover album) ATAU kirim/reply foto untuk background kustom. Maks 5 lagu dipisahkan `|`.\n" +
          "• `model=` `orbit` (default), `vinyl`, atau `card`\n" +
          "• `ratio=` `9:16` (default), `4:5`, `1:1`, atau `16:9`\n" +
          "• `duration=` 5–30 detik (default 12) | `start=` detik mulai (default 35)\n" +
          "• Mode Poster 3D: `.musicvid poster` atau pakai alias `.pm1`–`.pm4`",
          "Video & Poster Animasi Kartu Musik Lokal (2-in-1)"
        )
      );
    }

    if (songs.length > MAX_SONGS) {
      return m.reply(res.warn(`Maksimal hanya ${MAX_SONGS} judul lagu.`));
    }

    const model = (params.model || DEFAULT_MODEL).toLowerCase();
    if (!VALID_MODELS.has(model)) {
      return m.reply(res.warn(`Model tidak dikenal: *${model}*. Pilih: \`orbit\`, \`vinyl\`, atau \`card\`.`));
    }

    const ratio = params.ratio || DEFAULT_RATIO;
    if (!RATIO_DIMS[ratio]) {
      return m.reply(res.warn(`Ratio tidak didukung: *${ratio}*. Pilih: \`9:16\`, \`4:5\`, \`1:1\`, atau \`16:9\`.`));
    }

    let duration = DEFAULT_DURATION;
    if (params.duration !== undefined) {
      const parsedDur = Number(params.duration);
      if (!Number.isFinite(parsedDur) || parsedDur < MIN_DURATION || parsedDur > MAX_DURATION) {
        return m.reply(res.warn(`Durasi harus antara ${MIN_DURATION}–${MAX_DURATION} detik.`));
      }
      duration = Math.round(parsedDur);
    }

    let customStart = params.start !== undefined ? Number(params.start) : null;
    if (customStart !== null && (!Number.isFinite(customStart) || customStart < 0)) {
      return m.reply(res.warn("Parameter `start` harus berupa angka >= 0 detik."));
    }

    const startedAt = Date.now();
    await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } }).catch(() => {});

    let statusMsg = null;
    try {
      let photoBuffer = null;
      let autoBlurBackdrop = false;
      if (params.media) {
        photoBuffer = await fetchBufferSafe(params.media, 25000);
      } else if (imageSource) {
        photoBuffer = await downloadImageBuffer(imageSource.target);
      }

      const songQueries = songs.length ? songs : [params.audio_song || "Music"];
      const renderStatusText = (stage) =>
        `✨ *MUSICVID RENDERING (LOKAL)*\n\n` +
        `🎵 *Lagu:*\n${songQueries.map((s, i) => `> ${i + 1}. ${s}`).join("\n")}\n\n` +
        `> 🎬 *Model:* ${model}\n` +
        `> 📐 *Ratio:* ${ratio}\n` +
        `> ⏱️ *Durasi:* ${duration} detik\n\n` +
        stage;

      const updateStatus = async (stage) => {
        if (!statusMsg?.key) return;
        await sock.sendMessage(m.from, { text: renderStatusText(stage), edit: statusMsg.key }).catch(() => {});
      };

      const isCardWithPhoto = (model === "card" || model === "stack") && Boolean(photoBuffer);
      statusMsg = await m.reply(
        renderStatusText(
          isCardWithPhoto
            ? "_⏳ [1/3] Mencari metadata lagu & memotong subjek foto..._"
            : "_⏳ [1/3] Mencari metadata & cover album lagu..._"
        )
      );

      // Untuk model=card dengan foto kustom, jalankan cutout subjek paralel bersama pencarian lagu
      const dims = RATIO_DIMS[ratio] || RATIO_DIMS[DEFAULT_RATIO];
      const cutoutPromise =
        isCardWithPhoto
          ? (async () => {
              try {
                const cropped = await sharp(photoBuffer)
                  .rotate()
                  .resize(dims.w, dims.h, { fit: "cover", position: "attention" })
                  .png()
                  .toBuffer();
                const bgRemoved = await Promise.race([
                  removeBackground(cropped, "image/png"),
                  new Promise((_, reject) =>
                    setTimeout(() => reject(new Error("Cutout timeout (22s)")), 22000)
                  ),
                ]);
                return bgRemoved?.buffer || null;
              } catch (bgErr) {
                console.warn("[MUSICVID_CUTOUT_FALLBACK]", bgErr.message);
                return null;
              }
            })()
          : Promise.resolve(null);

      // Cari metadata + unduh thumbnail secara paralel
      const [tracks, foregroundCutoutBuffer] = await Promise.all([
        Promise.all(
          songQueries.map(async (q) => {
            const meta = await searchTrackMetadata(q);
            let thumbBuffer = null;
            if (meta.thumbnail) {
              thumbBuffer = await fetchBufferSafe(meta.thumbnail, 12000).catch(() => null);
            }
            return { ...meta, thumbBuffer };
          })
        ),
        cutoutPromise,
      ]);

      // Jika user tidak melampirkan/reply foto, gunakan cover album lagu pertama sebagai backdrop blur
      if (!photoBuffer) {
        photoBuffer = tracks.find((t) => t.thumbBuffer)?.thumbBuffer || null;
        autoBlurBackdrop = true;
      }

      await updateStatus("_⏳ [2/3] Mengunduh audio lagu utama..._");

      // Ambil audio utama
      let audioBuffer;
      let audioDurationSec = tracks[0]?.durationSec || 180;
      if (params.audio) {
        audioBuffer = await fetchBufferSafe(params.audio, 45000);
        audioDurationSec = 180;
      } else if (params.audio_song) {
        const audioTrack = await searchTrackMetadata(params.audio_song);
        audioBuffer = await resolveAudioBuffer(audioTrack.url);
        audioDurationSec = audioTrack.durationSec || 180;
      } else {
        const firstPlayable = tracks.find((t) => t.url);
        if (!firstPlayable) throw new Error("Tidak ada lagu yang ditemukan untuk diputar.");
        audioBuffer = await resolveAudioBuffer(firstPlayable.url);
        audioDurationSec = firstPlayable.durationSec || 180;
      }

      const defaultStart = audioDurationSec > duration + 40 ? 35 : 0;
      const startSec = customStart !== null ? Math.min(customStart, Math.max(0, audioDurationSec - duration)) : defaultStart;

      await updateStatus(`_⏳ [3/3] Merender video lokal (${model} • ${ratio})..._`);

      const videoBuffer = await renderLocalMusicVideo({
        photoBuffer,
        autoBlurBackdrop,
        foregroundCutoutBuffer,
        tracks,
        audioBuffer,
        model,
        ratio,
        duration,
        startSec,
      });

      const songListCaption = tracks
        .map((t, i) => `> ${i + 1}. *${truncateText(t.title, 40)}* — ${truncateText(t.artist, 28)}`)
        .join("\n");

      await sock.sendMessage(
        m.from,
        {
          video: videoBuffer,
          mimetype: "video/mp4",
          fileName: `musicvid_${model}.mp4`,
          caption:
            `✨ *MUSIC VIDEO MAKER*\n\n` +
            `🎵 *Tracks:*\n${songListCaption}\n\n` +
            `> 🎬 *Model:* ${model}\n` +
            `> 📐 *Ratio:* ${ratio}\n` +
            `> ⏱️ *Durasi:* ${duration} detik`,
        },
        { quoted: m }
      );

      const elapsed = ((Date.now() - startedAt) / 1000).toFixed(1);
      await updateStatus(`✅ *Selesai! Video musik berhasil dibuat (${elapsed}s).*`);
      await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } }).catch(() => {});
    } catch (err) {
      console.error("[MUSICVID_ERR]", err);
      await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } }).catch(() => {});
      const errMsg = res.error(`Gagal membuat video: ${err.message || "Terjadi kesalahan."}`);
      if (statusMsg?.key) {
        await sock.sendMessage(m.from, { text: errMsg, edit: statusMsg.key }).catch(() => m.reply(errMsg));
      } else {
        return m.reply(errMsg);
      }
    }
  },
};

const POSTER_CMDS = new Set((postermusic.cmd || []).map((c) => c.toLowerCase()));

const mergedMusicVid = {
  cmd: ["musicvid", "mvid", "mvcard", "songcard", ...(postermusic.cmd || [])],
  category: "media",
  desc: "Buat video/poster animasi kartu musik 3D (orbit/vinyl/card & postermusic 4-in-1) lokal",
  exec: async (m, ctx) => {
    const cmd = String(ctx.command || "musicvid").toLowerCase();
    if (POSTER_CMDS.has(cmd)) {
      return postermusic.exec(m, ctx);
    }

    const args = ctx.args || [];
    const first = (args[0] || "").toLowerCase();
    if (first === "poster" || POSTER_CMDS.has(first)) {
      const restArgs = args.slice(1);
      const restText = restArgs.join(" ");
      return postermusic.exec(m, {
        ...ctx,
        command: first === "poster" ? "postermusic" : first,
        args: restArgs,
        text: restText,
        query: restText,
      });
    }

    return musicvid.exec(m, ctx);
  },
};

export default mergedMusicVid;

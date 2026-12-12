import { createCanvas, GlobalFonts, loadImage } from "@napi-rs/canvas";
import ffmpegInstaller from "@ffmpeg-installer/ffmpeg";
import axios from "axios";
import { downloadContentFromMessage } from "baileys";
import FormData from "form-data";
import { spawn } from "node:child_process";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import DATA_PATHS from "../../paths.js";

export const FFMPEG_BIN = ffmpegInstaller.path || "ffmpeg";

export const FONT_REG = "PMReg";
export const FONT_BOLD = "PMBold";
export const FONT_BLACK = "PMBlack";
export const fontStack = (weight = "reg") => {
  const f = weight === "black" ? FONT_BLACK : weight === "bold" ? FONT_BOLD : FONT_REG;
  return `"${f}", "Inter", "Helvetica Neue", Arial, sans-serif`;
};
export const fontCss = (size, bold = false) =>
  `${size}px "${bold ? FONT_BOLD : FONT_REG}", "Helvetica Neue", Arial, sans-serif`;

const FONT_BASE = "https://cdn.jsdelivr.net/npm/@fontsource/inter@5.0.8/files/";
const FONT_SPECS = [
  { key: FONT_REG, file: "inter-latin-400-normal" },
  { key: FONT_BOLD, file: "inter-latin-700-normal" },
  { key: FONT_BLACK, file: "inter-latin-900-normal" },
];

export const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
export const mix = (a, b, t) => a + (b - a) * t;
export const mixRgb = (a, b, t) => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
export const scaleRgb = (c, k) => [clamp(c[0] * k, 0, 255), clamp(c[1] * k, 0, 255), clamp(c[2] * k, 0, 255)];
export const lumaOf = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
export const rgba = (c, a = 1) =>
  `rgba(${Math.round(clamp(c[0], 0, 255))},${Math.round(clamp(c[1], 0, 255))},${Math.round(clamp(c[2], 0, 255))},${a})`;
export const white = (a) => `rgba(255,255,255,${a})`;
export const black = (a) => `rgba(0,0,0,${a})`;
export const easeOutCubic = (t) => 1 - Math.pow(1 - clamp(t), 3);
export const easeOutQuart = (t) => 1 - Math.pow(1 - clamp(t), 4);
export const easeOutQuint = (t) => 1 - Math.pow(1 - clamp(t), 5);
export const easeInOutSine = (t) => 0.5 - 0.5 * Math.cos(clamp(t) * Math.PI);
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const tickYield = () => new Promise((r) => setImmediate(r));

export function rgbToHsl(r, g, b) {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) * 0.5;
  const d = max - min;
  if (d < 1e-5) return [0, 0, l];
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h * 60, s, l];
}

export function hslToRgb(h, s, l) {
  h = (((h % 360) + 360) % 360) / 360;
  if (s <= 1e-5) {
    const v = clamp(l * 255, 0, 255);
    return [v, v, v];
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const f = (t) => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return [clamp(f(h + 1 / 3) * 255, 0, 255), clamp(f(h) * 255, 0, 255), clamp(f(h - 1 / 3) * 255, 0, 255)];
}

export function hash2d(x, y) {
  let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export async function grab(url, ms = 12000, init = {}) {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(ms) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

export function runFfmpeg(args, allowFail = false) {
  return new Promise((resolve, reject) => {
    const proc = spawn(FFMPEG_BIN, args, { stdio: ["ignore", "ignore", "pipe"], windowsHide: true });
    let err = "";
    proc.stderr.on("data", (d) => {
      err = (err + d.toString()).slice(-2000);
    });
    proc.on("error", (e) => reject(e.code === "ENOENT" ? new Error("FFmpeg tidak ditemukan di server bot.") : e));
    proc.on("close", (code) =>
      code === 0 || allowFail ? resolve(err) : reject(new Error(`FFmpeg gagal (code ${code}): ${err.trim().slice(-400)}`))
    );
  });
}

let fontsPromise = null;
export function loadInterFonts() {
  if (fontsPromise) return fontsPromise;
  fsSync.mkdirSync(DATA_PATHS.tmpDir, { recursive: true });
  const loadOne = async ({ key, file }) => {
    const cachePath = path.join(DATA_PATHS.tmpDir, `pm-${file}.woff`);
    try {
      const cached = await fs.readFile(cachePath);
      if (cached.length > 10000 && GlobalFonts.register(cached, key)) return true;
    } catch {}
    for (const ext of ["woff", "woff2"]) {
      try {
        const buf = await grab(`${FONT_BASE}${file}.${ext}`, 30000);
        if (buf.length > 10000 && GlobalFonts.register(buf, key)) {
          if (ext === "woff") await fs.writeFile(cachePath, buf).catch(() => {});
          return true;
        }
      } catch {}
    }
    return false;
  };

  fontsPromise = Promise.all(FONT_SPECS.map(loadOne))
    .then((ok) => {
      if (!ok.every(Boolean)) {
        fontsPromise = null;
        throw new Error("Gagal memuat font Inter.");
      }
      return true;
    })
    .catch((err) => {
      fontsPromise = null;
      throw err;
    });
  return fontsPromise;
}

export function splitSongQuery(q) {
  const parts = String(q || "").split(/\s+[-–—]\s+/);
  return parts.length > 1
    ? { title: parts[0].trim(), artist: parts.slice(1).join(" - ").trim() }
    : { title: String(q || "").trim(), artist: "" };
}

const trackCache = new Map();
const TRACK_CACHE_MAX = 40;

export async function lookupTrack(query, { needArt = true } = {}) {
  const cacheKey = `${query.toLowerCase()}::${needArt ? 1 : 0}`;
  const existing = trackCache.get(cacheKey);
  if (existing) return existing;

  const p = (async () => {
    const manual = splitSongQuery(query);
    const term = encodeURIComponent(query.replace(/\s+[-–—]\s+/g, " "));
    for (const country of ["&country=ID", ""]) {
      try {
        const raw = await grab(`https://itunes.apple.com/search?term=${term}&media=music&entity=song&limit=1${country}`, 12000);
        const data = JSON.parse(raw.toString());
        const hit = data.results?.[0];
        if (!hit) continue;
        let art = null;
        if (needArt && hit.artworkUrl100) {
          for (const size of ["600x600bb", "100x100bb"]) {
            try {
              art = await loadImage(await grab(hit.artworkUrl100.replace("100x100bb", size), 12000));
              break;
            } catch {}
          }
        }
        return {
          title: hit.trackName || manual.title,
          artist: hit.artistName || manual.artist || "Unknown Artist",
          album: hit.collectionName || "",
          art,
          ms: hit.trackTimeMillis || 0,
          previewUrl: hit.previewUrl || null,
        };
      } catch {}
    }
    return {
      title: manual.title,
      artist: manual.artist || "Unknown Artist",
      album: "",
      art: null,
      ms: 0,
      previewUrl: null,
    };
  })().then((res) => {
    if (!res.previewUrl && !res.art) trackCache.delete(cacheKey);
    return res;
  });

  trackCache.set(cacheKey, p);
  if (trackCache.size > TRACK_CACHE_MAX) {
    trackCache.delete(trackCache.keys().next().value);
  }
  return p;
}

export function prepareTrack(track, idx) {
  const total = track.ms ? Math.max(40, Math.round(track.ms / 1000)) : 150 + ((track.title.length * 17) % 120);
  const start = Math.floor(total * (0.2 + ((track.title.length * 7 + idx * 13) % 45) / 100));
  let tint = [92, 64, 30];
  let accent = null;
  if (track.art) {
    const c = createCanvas(8, 8).getContext("2d");
    c.drawImage(track.art, 0, 0, 8, 8);
    const d = c.getImageData(0, 0, 8, 8).data;
    tint = [0, 1, 2].map((n) => {
      let s = 0;
      for (let i = n; i < d.length; i += 4) s += d[i];
      return s / 64;
    });
    let aw = 0;
    let ar = 0;
    let ag = 0;
    let ab = 0;
    for (let i = 0; i < d.length; i += 4) {
      const mx = Math.max(d[i], d[i + 1], d[i + 2]);
      const mn = Math.min(d[i], d[i + 1], d[i + 2]);
      const l = (mx + mn) / 510;
      const sat = mx === mn ? 0 : Math.min(1, (mx - mn) / 255 / (1 - Math.abs(2 * l - 1) || 1));
      const wt = Math.pow(sat, 1.8) * (0.25 + 0.75 * Math.sin(clamp(l, 0.08, 0.92) * Math.PI));
      aw += wt;
      ar += d[i] * wt;
      ag += d[i + 1] * wt;
      ab += d[i + 2] * wt;
    }
    if (aw > 0.2) accent = [ar / aw, ag / aw, ab / aw];
  }
  return { ...track, total, start, tint, accent: accent || tint.map((v) => Math.min(255, v * 1.5 + 20)) };
}

export async function removeBgPixelcut(buffer, timeout = 25000) {
  const form = new FormData();
  form.append("image", buffer, { filename: "image.jpg" });
  form.append("format", "png");
  form.append("model", "v1");

  const resp = await axios.post("https://api2.pixelcut.app/image/matte/v1", form, {
    headers: {
      ...form.getHeaders(),
      "User-Agent":
        "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/139.0.0.0 Mobile Safari/537.36",
      Accept: "application/json, text/plain, */*",
      "sec-ch-ua": '"Chromium";v="139", "Not;A=Brand";v="99"',
      "x-locale": "en",
      "x-client-version": "web:pixa.com:4a5b0af2",
      "sec-ch-ua-mobile": "?1",
      "sec-ch-ua-platform": '"Android"',
      origin: "https://www.pixa.com",
      referer: "https://www.pixa.com/",
    },
    responseType: "arraybuffer",
    timeout,
  });

  const out = Buffer.from(resp.data);
  if (!out.length) throw new Error("Output cutout kosong.");
  return out;
}

export async function cutoutStrict(buffer, tries = 3) {
  let lastErr = null;
  for (let i = 1; i <= tries; i++) {
    try {
      const out = await removeBgPixelcut(buffer, 25000);
      await loadImage(out);
      return out;
    } catch (e) {
      lastErr = e;
      if (i < tries) await sleep(900 * i);
    }
  }
  throw new Error(`Gagal menghapus background (${lastErr?.message || "timeout"}). Coba lagi sebentar.`);
}

export async function cutoutOptional(buffer, tries = 2) {
  for (let i = 1; i <= tries; i++) {
    try {
      const out = await removeBgPixelcut(buffer, 20000);
      return await loadImage(out);
    } catch {
      if (i < tries) await sleep(600);
    }
  }
  return null;
}

export function getMediaType(msg) {
  if (!msg) return null;
  const obj = msg.msg || msg;
  const mime = obj.mimetype || msg.mimetype || "";
  const type = msg.type || msg.mtype || "";
  if (mime.startsWith("image/") || type === "imageMessage" || Boolean(msg.message?.imageMessage)) return "image";
  if (mime.startsWith("video/") || type === "videoMessage" || Boolean(msg.message?.videoMessage)) return "video";
  if (type === "documentMessage" || obj.documentMessage) {
    const dm = obj.mimetype || obj.documentMessage?.mimetype || mime;
    if (dm.startsWith("image/")) return { kind: "image", isDoc: true };
    if (dm.startsWith("video/")) return { kind: "video", isDoc: true };
  }
  return null;
}

export function resolveMediaSource(m) {
  for (const cand of [m, m.quoted].filter(Boolean)) {
    const detected = getMediaType(cand);
    if (!detected) continue;
    const kind = typeof detected === "string" ? detected : detected.kind;
    const isDoc = typeof detected === "object" && Boolean(detected.isDoc);
    return { target: cand, kind, isDoc };
  }
  return null;
}

export async function downloadMediaSource(source) {
  const { target, kind, isDoc } = source;
  const maxBytes = kind === "video" ? 40 * 1024 * 1024 : 12 * 1024 * 1024;
  const tooBig = `Ukuran ${kind === "video" ? "video" : "foto"} maksimal ${maxBytes / 1048576} MB.`;
  if (Number(target.msg?.fileLength || 0) > maxBytes) throw new Error(tooBig);

  let buf = null;
  if (typeof target.download === "function") {
    const raw = await target.download();
    if (Buffer.isBuffer(raw) && raw.length) buf = raw;
  }
  if (!buf) {
    const key = isDoc ? "documentMessage" : kind === "video" ? "videoMessage" : "imageMessage";
    const mediaMsg = target.msg?.[key] || target.message?.[key] || target.msg;
    if (!mediaMsg) throw new Error(`Struktur media ${kind} tidak ditemukan.`);
    const stream = await downloadContentFromMessage(mediaMsg, isDoc ? "document" : kind);
    const chunks = [];
    for await (const chunk of stream) chunks.push(chunk);
    buf = Buffer.concat(chunks);
  }
  if (!buf?.length) throw new Error("Media gagal diunduh.");
  if (buf.length > maxBytes) throw new Error(tooBig);
  return Buffer.from(buf);
}

export function roundRect(ctx, x, y, w, h, r) {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export function drawCover(ctx, img, x, y, w, h) {
  if (h === undefined) {
    // Shorthand signature drawCover(ctx, img, W, H)
    h = y;
    w = x;
    x = 0;
    y = 0;
  }
  const k = Math.max(w / img.width, h / img.height);
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  ctx.drawImage(img, x + (w - img.width * k) / 2, y + (h - img.height * k) / 2, img.width * k, img.height * k);
  ctx.restore();
}

export function boxBlur(data, w, h, radius, passes = 3) {
  const r = Math.max(0, Math.round(radius));
  if (!r || w <= 1 || h <= 1) return;
  const win = r * 2 + 1;
  const inv = 1 / win;
  const tmp = new Uint8ClampedArray(data.length);

  for (let p = 0; p < passes; p++) {
    for (let y = 0; y < h; y++) {
      const row = y * w;
      const first = row * 4;
      let s0 = data[first] * (r + 1);
      let s1 = data[first + 1] * (r + 1);
      let s2 = data[first + 2] * (r + 1);
      let s3 = data[first + 3] * (r + 1);
      for (let k = 1; k <= r; k++) {
        const idx = (row + Math.min(w - 1, k)) * 4;
        s0 += data[idx];
        s1 += data[idx + 1];
        s2 += data[idx + 2];
        s3 += data[idx + 3];
      }
      for (let x = 0; x < w; x++) {
        const out = (row + x) * 4;
        tmp[out] = s0 * inv;
        tmp[out + 1] = s1 * inv;
        tmp[out + 2] = s2 * inv;
        tmp[out + 3] = s3 * inv;
        const leave = (row + Math.max(0, x - r)) * 4;
        const enter = (row + Math.min(w - 1, x + r + 1)) * 4;
        s0 += data[enter] - data[leave];
        s1 += data[enter + 1] - data[leave + 1];
        s2 += data[enter + 2] - data[leave + 2];
        s3 += data[enter + 3] - data[leave + 3];
      }
    }
    for (let x = 0; x < w; x++) {
      const first = x * 4;
      let s0 = tmp[first] * (r + 1);
      let s1 = tmp[first + 1] * (r + 1);
      let s2 = tmp[first + 2] * (r + 1);
      let s3 = tmp[first + 3] * (r + 1);
      for (let k = 1; k <= r; k++) {
        const idx = (Math.min(h - 1, k) * w + x) * 4;
        s0 += tmp[idx];
        s1 += tmp[idx + 1];
        s2 += tmp[idx + 2];
        s3 += tmp[idx + 3];
      }
      for (let y = 0; y < h; y++) {
        const out = (y * w + x) * 4;
        data[out] = s0 * inv;
        data[out + 1] = s1 * inv;
        data[out + 2] = s2 * inv;
        data[out + 3] = s3 * inv;
        const leave = (Math.max(0, y - r) * w + x) * 4;
        const enter = (Math.min(h - 1, y + r + 1) * w + x) * 4;
        s0 += tmp[enter] - tmp[leave];
        s1 += tmp[enter + 1] - tmp[leave + 1];
        s2 += tmp[enter + 2] - tmp[leave + 2];
        s3 += tmp[enter + 3] - tmp[leave + 3];
      }
    }
  }
}

export function boxBlur1(data, w, h, radius, passes = 2) {
  const r = Math.max(0, Math.round(radius));
  if (!r || w <= 1 || h <= 1) return;
  const inv = 1 / (r * 2 + 1);
  const tmp = new Float32Array(data.length);
  for (let p = 0; p < passes; p++) {
    for (let y = 0; y < h; y++) {
      const row = y * w;
      let sum = data[row] * (r + 1);
      for (let k = 1; k <= r; k++) sum += data[row + Math.min(w - 1, k)];
      for (let x = 0; x < w; x++) {
        tmp[row + x] = sum * inv;
        sum += data[row + Math.min(w - 1, x + r + 1)] - data[row + Math.max(0, x - r)];
      }
    }
    for (let x = 0; x < w; x++) {
      let sum = tmp[x] * (r + 1);
      for (let k = 1; k <= r; k++) sum += tmp[Math.min(h - 1, k) * w + x];
      for (let y = 0; y < h; y++) {
        data[y * w + x] = sum * inv;
        sum += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
      }
    }
  }
}

export function blurRgb(d, w, h, r, passes = 2) {
  const buf = new Float32Array(Math.max(w, h) * 3);
  const size = r * 2 + 1;
  for (let p = 0; p < passes; p++) {
    for (const horizontal of [true, false]) {
      const len = horizontal ? w : h;
      const lines = horizontal ? h : w;
      const step = horizontal ? 4 : w * 4;
      const stride = horizontal ? w * 4 : 4;
      for (let l = 0; l < lines; l++) {
        const base = l * stride;
        let sr = 0;
        let sg = 0;
        let sb = 0;
        for (let k = -r; k <= r; k++) {
          const o = base + Math.min(len - 1, Math.max(0, k)) * step;
          sr += d[o];
          sg += d[o + 1];
          sb += d[o + 2];
        }
        for (let i = 0; i < len; i++) {
          buf[i * 3] = sr / size;
          buf[i * 3 + 1] = sg / size;
          buf[i * 3 + 2] = sb / size;
          const add = base + Math.min(len - 1, i + r + 1) * step;
          const sub = base + Math.max(0, i - r) * step;
          sr += d[add] - d[sub];
          sg += d[add + 1] - d[sub + 1];
          sb += d[add + 2] - d[sub + 2];
        }
        for (let i = 0; i < len; i++) {
          const o = base + i * step;
          d[o] = buf[i * 3];
          d[o + 1] = buf[i * 3 + 1];
          d[o + 2] = buf[i * 3 + 2];
        }
      }
    }
  }
}

export function makeMap(canvas, w, h, r, passes = 3) {
  const c = createCanvas(w, h);
  const x = c.getContext("2d");
  x.imageSmoothingQuality = "high";
  x.drawImage(canvas, 0, 0, w, h);
  const data = Float32Array.from(x.getImageData(0, 0, w, h).data);
  blurRgb(data, w, h, r, passes);
  return { data, w, h };
}

export function sampleMap(m, u, v, out) {
  const fx = clamp(u) * (m.w - 1);
  const fy = clamp(v) * (m.h - 1);
  const ix = Math.min(m.w - 2, fx | 0);
  const iy = Math.min(m.h - 2, fy | 0);
  const tx = fx - ix;
  const ty = fy - iy;
  const a = (iy * m.w + ix) * 4;
  const b = a + m.w * 4;
  const d = m.data;
  for (let k = 0; k < 3; k++) {
    out[k] = (d[a + k] * (1 - tx) + d[a + 4 + k] * tx) * (1 - ty) + (d[b + k] * (1 - tx) + d[b + 4 + k] * tx) * ty;
  }
}

export function hasAlpha(img) {
  const c = createCanvas(64, 64).getContext("2d");
  c.drawImage(img, 0, 0, 64, 64);
  const d = c.getImageData(0, 0, 64, 64).data;
  let n = 0;
  for (let i = 3; i < d.length; i += 4) if (d[i] < 245) n++;
  return n > 64 * 64 * 0.02;
}

export function alphaBox(img, { w = 200, alphaThresh = 128, minCoverage = 0.02 } = {}) {
  const h = Math.max(2, Math.round((img.height / img.width) * w));
  const c = createCanvas(w, h).getContext("2d");
  c.drawImage(img, 0, 0, w, h);
  const d = c.getImageData(0, 0, w, h).data;
  let x0 = w;
  let y0 = h;
  let x1 = -1;
  let y1 = -1;
  let n = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (d[(y * w + x) * 4 + 3] <= alphaThresh) continue;
      n++;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (x1 < 0 || n < w * h * minCoverage) return null;
  return { x0: x0 / w, y0: y0 / h, x1: (x1 + 1) / w, y1: (y1 + 1) / h };
}

export function cleanEdge(canvas) {
  const { width: w, height: h } = canvas;
  const ctx = canvas.getContext("2d");
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  const r = Math.max(1, Math.round(w / 720));
  const rows = new Uint8ClampedArray(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let a = d[(y * w + x) * 4 + 3];
      for (let k = -r; k <= r && a; k++) a = Math.min(a, d[(y * w + Math.max(0, Math.min(w - 1, x + k))) * 4 + 3]);
      rows[y * w + x] = a;
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let a = rows[y * w + x];
      for (let k = -r; k <= r && a; k++) a = Math.min(a, rows[Math.max(0, Math.min(h - 1, y + k)) * w + x]);
      d[(y * w + x) * 4 + 3] = ((a - 40) * 255) / 190;
    }
  }
  ctx.putImageData(img, 0, 0);
}

export function ellipsize(ctx, text, maxW) {
  if (ctx.measureText(text).width <= maxW) return text;
  let s = text;
  while (s.length > 1 && ctx.measureText(`${s}…`).width > maxW) s = s.slice(0, -1);
  return `${s.trimEnd()}…`;
}

export function fitText(ctx, text, x, y, maxW, size, bold, color, align = "left") {
  if (maxW < 40) return null;
  ctx.textAlign = align;
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = color;
  let px = size;
  ctx.font = fontCss(px, bold);
  while (px > size * 0.72 && ctx.measureText(text).width > maxW) ctx.font = fontCss(--px, bold);
  const shown = ellipsize(ctx, text, maxW);
  const w = ctx.measureText(shown).width;
  ctx.fillText(shown, x, y);
  return align === "right" ? [x - w, x] : align === "center" ? [x - w / 2, x + w / 2] : [x, x + w];
}

export function twoLines(ctx, text, maxW, size) {
  ctx.font = fontCss(size, true);
  if (ctx.measureText(text).width <= maxW) return [text];
  const words = text.split(/\s+/);
  let first = words.shift();
  while (words.length && ctx.measureText(`${first} ${words[0]}`).width <= maxW) first += ` ${words.shift()}`;
  return words.length ? [first, words.join(" ")] : [first];
}

export const timeDot = (s) => `${Math.floor(s / 60)}.${String(Math.floor(s % 60)).padStart(2, "0")}`;
export const timeColon = (s) => `${Math.floor(s / 60)}:${String(Math.max(0, Math.floor(s)) % 60).padStart(2, "0")}`;

export function bar(ctx, x, y, w, h, color) {
  ctx.fillStyle = color;
  roundRect(ctx, x, y, w, h, h / 2);
  ctx.fill();
}

export function triangle(ctx, cx, cy, w, h, dir, stroke = false) {
  ctx.beginPath();
  ctx.moveTo(cx + (dir * w) / 2, cy);
  ctx.lineTo(cx - (dir * w) / 2, cy - h / 2);
  ctx.lineTo(cx - (dir * w) / 2, cy + h / 2);
  ctx.closePath();
  if (stroke) {
    ctx.lineJoin = "round";
    ctx.lineWidth = 6;
    ctx.stroke();
  }
  ctx.fill();
}

export function skipIcon(ctx, cx, cy, s, dir, color) {
  ctx.fillStyle = color;
  triangle(ctx, cx - s * 0.46, cy, s, s * 1.05, dir);
  triangle(ctx, cx + s * 0.46, cy, s, s * 1.05, dir);
}

export function pauseIcon(ctx, cx, cy, h, color) {
  const w = h * 0.26;
  ctx.fillStyle = color;
  for (const x of [cx - w * 1.55, cx + w * 0.55]) {
    roundRect(ctx, x, cy - h / 2, w, h, w * 0.22);
    ctx.fill();
  }
}

export function speakerIcon(ctx, x, y, s, waves, color) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(s, s);
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.lineWidth = 3;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(-12, -6);
  ctx.lineTo(-5, -6);
  ctx.lineTo(4, -14);
  ctx.lineTo(4, 14);
  ctx.lineTo(-5, 6);
  ctx.lineTo(-12, 6);
  ctx.closePath();
  ctx.fill();
  for (let i = 1; i <= waves; i++) {
    ctx.beginPath();
    ctx.arc(2, 0, 6 + i * 6, -0.85, 0.85);
    ctx.stroke();
  }
  ctx.restore();
}

export function airplayIcon(ctx, x, y, r, color) {
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = r * 0.15;
  for (const k of [1, 0.6, 0.22]) {
    ctx.beginPath();
    ctx.arc(x, y, r * k, Math.PI * 0.75, Math.PI * 2.25);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.moveTo(x, y + r * 0.15);
  ctx.lineTo(x + r * 0.7, y + r);
  ctx.lineTo(x - r * 0.7, y + r);
  ctx.closePath();
  ctx.fill();
}

export function noteGlyph(ctx, cx, cy, s, doubleBar = false) {
  ctx.beginPath();
  ctx.ellipse(cx - s * 0.32, cy + s * 0.42, s * 0.26, s * 0.2, -0.4, 0, Math.PI * 2);
  if (doubleBar) ctx.ellipse(cx + s * 0.38, cy + s * 0.3, s * 0.26, s * 0.2, -0.4, 0, Math.PI * 2);
  ctx.fill();
  if (doubleBar) {
    ctx.fillRect(cx - s * 0.12, cy - s * 0.5, s * 0.07, s * 0.95);
    ctx.fillRect(cx + s * 0.58, cy - s * 0.62, s * 0.07, s * 0.95);
    ctx.beginPath();
    ctx.moveTo(cx - s * 0.12, cy - s * 0.5);
    ctx.lineTo(cx + s * 0.65, cy - s * 0.62);
    ctx.lineTo(cx + s * 0.65, cy - s * 0.38);
    ctx.lineTo(cx - s * 0.12, cy - s * 0.26);
    ctx.closePath();
    ctx.fill();
  } else {
    ctx.fillRect(cx - s * 0.12, cy - s * 0.55, s * 0.08, s * 0.98);
    ctx.fillRect(cx - s * 0.12, cy - s * 0.55, s * 0.55, s * 0.18);
  }
}

export function drawArt(ctx, track, x, y, w, h, radius) {
  ctx.save();
  roundRect(ctx, x, y, w, h, radius);
  ctx.clip();
  if (track.art) {
    const k = Math.max(w / track.art.width, h / track.art.height);
    ctx.drawImage(track.art, x + (w - track.art.width * k) / 2, y + (h - track.art.height * k) / 2, track.art.width * k, track.art.height * k);
  } else {
    const g = ctx.createLinearGradient(x, y, x + w, y + h);
    g.addColorStop(0, `rgb(${track.tint.map((v) => Math.round(v * 1.2)).join(",")})`);
    g.addColorStop(1, "#14141a");
    ctx.fillStyle = g;
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = white(0.75);
    noteGlyph(ctx, x + w / 2, y + h / 2, Math.min(w, h) * 0.3);
  }
  ctx.restore();
}

export function squareToQuad([[x0, y0], [x1, y1], [x2, y2], [x3, y3]]) {
  const dx1 = x1 - x2;
  const dx2 = x3 - x2;
  const dx3 = x0 - x1 + x2 - x3;
  const dy1 = y1 - y2;
  const dy2 = y3 - y2;
  const dy3 = y0 - y1 + y2 - y3;
  const den = dx1 * dy2 - dx2 * dy1;
  const g = (dx3 * dy2 - dx2 * dy3) / den;
  const h = (dx1 * dy3 - dx3 * dy1) / den;
  return [x1 - x0 + g * x1, x3 - x0 + h * x3, x0, y1 - y0 + g * y1, y3 - y0 + h * y3, y0, g, h, 1];
}

export function invert3([a, b, c, d, e, f, g, h, i]) {
  const A = e * i - f * h;
  const B = f * g - d * i;
  const C = d * h - e * g;
  const det = a * A + b * B + c * C;
  return [A, c * h - b * i, b * f - c * e, B, a * i - c * g, c * d - a * f, C, b * g - a * h, a * e - b * d].map((v) => v / det);
}

export function readScene(canvas) {
  const w = 72;
  const h = 128;
  const n = w * h;
  const small = createCanvas(w, h);
  const sc = small.getContext("2d");
  sc.imageSmoothingQuality = "high";
  sc.drawImage(canvas, 0, 0, w, h);
  const raw = sc.getImageData(0, 0, w, h).data;
  const lums = new Float32Array(n);
  const sats = new Float32Array(n);
  let sumLum = 0;
  let sumWarm = 0;
  let darkN = 0;
  let skyL = 0;
  let skyN = 0;
  let gndL = 0;
  let gndN = 0;
  let aw = 0;
  let ar = 0;
  let ag = 0;
  let ab = 0;

  for (let i = 0; i < n; i++) {
    const r = raw[i * 4];
    const g = raw[i * 4 + 1];
    const b = raw[i * 4 + 2];
    const y = lumaOf(r, g, b);
    const mx = Math.max(r, g, b);
    const mn = Math.min(r, g, b);
    const l = (mx + mn) / 510;
    const s = mx === mn ? 0 : Math.min(1, (mx - mn) / 255 / (1 - Math.abs(2 * l - 1) || 1));
    const py = Math.floor(i / w) / (h - 1);
    lums[i] = y;
    sats[i] = s;
    sumLum += y;
    sumWarm += (r - b) / 255;
    if (y < 55) darkN++;
    if (py < 0.3) {
      skyL += y;
      skyN++;
    }
    if (py > 0.58) {
      gndL += y;
      gndN++;
    }
    const wt = Math.pow(s, 1.8) * (0.25 + 0.75 * Math.sin(clamp(l, 0.08, 0.92) * Math.PI));
    if (wt > 0.04) {
      aw += wt;
      ar += r * wt;
      ag += g * wt;
      ab += b * wt;
    }
  }

  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => lums[a] - lums[b]);
  const sortedSat = Float32Array.from(sats).sort();
  const at = (p) => lums[order[Math.min(n - 1, Math.floor(n * p))]];
  const p10 = at(0.1);
  const p50 = at(0.5);
  const p88 = at(0.88);
  const p90 = at(0.9);
  const p85Sat = sortedSat[Math.floor(n * 0.85)];
  const avgLum = sumLum / n;
  const colorOf = (from, to) => {
    const c = [0, 0, 0];
    for (let k = from; k < to; k++) for (let m = 0; m < 3; m++) c[m] += raw[order[k] * 4 + m];
    return c.map((v) => v / Math.max(1, to - from));
  };
  const light = colorOf(n - Math.max(12, Math.round(n * 0.1)), n);
  const dark = colorOf(0, Math.max(12, Math.round(n * 0.18)));
  const accent = aw > 0.5 ? [ar / aw, ag / aw, ab / aw] : light;

  const hi = Math.max(p88, avgLum + 20);
  let wx = 0;
  let wy = 0;
  let ws = 0;
  for (let i = 0; i < n; i++) {
    if (lums[i] <= hi) continue;
    const k = Math.pow((lums[i] - hi) / Math.max(12, 255 - hi), 1.5);
    wx += ((i % w) / (w - 1)) * k;
    wy += (Math.floor(i / w) / (h - 1)) * k;
    ws += k;
  }
  const lightX = ws > 0.05 ? clamp(wx / ws, 0.06, 0.94) : 0.5;
  const lightY = ws > 0.05 ? clamp(wy / ws, 0.04, 0.88) : 0.14;
  let spread = 0.45;
  if (ws > 0.05) {
    spread = 0;
    for (let i = 0; i < n; i++) {
      if (lums[i] <= hi) continue;
      const k = Math.pow((lums[i] - hi) / Math.max(12, 255 - hi), 1.5);
      spread += Math.hypot((i % w) / (w - 1) - lightX, Math.floor(i / w) / (h - 1) - lightY) * k;
    }
    spread /= ws;
  }
  const lightFocus = clamp((0.42 - spread) / 0.28);
  let vx = (lightX - 0.5) * 2.4;
  let vy = (lightY - 0.5) * 2.4 - 0.24;
  if (Math.hypot(vx, vy) < 0.25) {
    vx = 0.18;
    vy = -0.85;
  }
  const vl = Math.hypot(vx, vy);

  const skyLum = skyL / Math.max(1, skyN);
  const groundLum = gndL / Math.max(1, gndN);
  const highlightWarmth = clamp((light[0] - light[2]) / 255, -1, 1);
  const overallWarmth = clamp((sumWarm / n) * 2.4, -1, 1);
  const mono = clamp(1 - (p85Sat - 0.08) / 0.14);
  const night = clamp((98 - p50) / 56) * clamp((darkN / n - 0.18) / 0.46);
  const highKey = clamp((p50 - 152) / 56);
  const outdoorSky = clamp((skyLum - groundLum - 10) / 72) * clamp((skyLum - 118) / 84) * (1 - night * 0.72);
  const golden = clamp((highlightWarmth * 0.7 + overallWarmth * 0.3 - 0.05) / 0.26) * (1 - mono);
  const cool = clamp((-highlightWarmth * 0.7 - overallWarmth * 0.3 - 0.04) / 0.24) * (1 - mono);
  const neon = clamp((p85Sat - 0.52) / 0.34) * clamp(night * 0.82 + (1 - outdoorSky) * 0.38) * (1 - mono);
  const flat = clamp((118 - (p90 - p10)) / 68);
  const exposure = clamp(p50 / 158, 0.22, 1.2);

  let tint = mixRgb([255, 255, 255], light, 0.65);
  if (golden > 0.2) tint = mixRgb(tint, [255, 214, 152], golden * 0.55);
  else if (cool > 0.2) tint = mixRgb(tint, [175, 212, 255], cool * 0.48);
  else if (neon > 0.25) tint = mixRgb(tint, accent, neon * 0.42);
  const tl = lumaOf(...tint);
  tint = mixRgb(tint, [tl, tl, tl], mono);

  return {
    light,
    dark,
    accent,
    tint,
    lx: vx / vl,
    ly: vy / vl,
    lightX,
    lightY,
    lightFocus,
    avgLum,
    p10,
    p50,
    p90,
    p85Sat,
    mono,
    night,
    highKey,
    outdoorSky,
    golden,
    cool,
    neon,
    flat,
    exposure,
  };
}

export function shadeBackground(canvas, look) {
  const W = canvas.width;
  const H = canvas.height;
  const ctx = canvas.getContext("2d");
  const img = ctx.getImageData(0, 0, W, H);
  const d = img.data;
  const keep = 1 - look.mono;
  const darkL = Math.max(1, lumaOf(...look.dark));
  const hiL = Math.max(1, lumaOf(...look.light));
  const shadowTint = [0, 1, 2].map((n) => clamp((look.dark[n] / darkL - 1) * 18, -10, 12) * keep * (1 - look.night * 0.25));
  const highTint = [0, 1, 2].map((n) => clamp((look.light[n] / hiL - 1) * 20, -12, 16) * keep);
  const power = mix(0.14, 0.34, look.flat) * (1 - look.night * 0.32);
  const curve = new Float32Array(256);
  for (let v = 0; v < 256; v++) {
    let t = v / 255;
    t += (t * t * (3 - 2 * t) - t) * power;
    if (look.highKey > 0.2) t -= Math.max(0, t - 0.78) * look.highKey * 0.14;
    curve[v] = clamp(t * 255, 0, 255);
  }
  const vib = mix(0.2, 0.05, clamp(look.p85Sat / 0.85)) * keep;
  const at = (v) => curve[v < 0 ? 0 : v > 255 ? 255 : v | 0];

  for (let i = 0; i < d.length; i += 4) {
    const r = d[i];
    const g = d[i + 1];
    const b = d[i + 2];
    const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const mx = r > g ? (r > b ? r : b) : g > b ? g : b;
    const mn = r < g ? (r < b ? r : b) : g < b ? g : b;
    const sat = mx > 1 ? (mx - mn) / mx : 0;
    const skin =
      r > g && g > b && r - b > 14
        ? clamp(1 - Math.abs((g - b) / Math.max(1, r - b) - 0.45) * 2.1) * clamp((l - 52) / 58) * clamp((236 - l) / 54)
        : 0;
    const sm = 1 + vib * (1 - sat * 0.72) * (1 - skin * 0.68);
    const t = l / 255;
    const sw = (1 - t) * (1 - t);
    const hw = t * t;
    d[i] = at(l + (r - l) * sm) + shadowTint[0] * sw + highTint[0] * hw;
    d[i + 1] = at(l + (g - l) * sm) + shadowTint[1] * sw + highTint[1] * hw;
    d[i + 2] = at(l + (b - l) * sm) + shadowTint[2] * sw + highTint[2] * hw;
  }
  ctx.putImageData(img, 0, 0);

  const bw = 135;
  const bh = 240;
  const probe = createCanvas(bw, bh);
  const pc = probe.getContext("2d");
  pc.imageSmoothingQuality = "high";
  pc.drawImage(canvas, 0, 0, bw, bh);
  const pd = pc.getImageData(0, 0, bw, bh);
  const q = pd.data;
  const threshold = clamp(Math.max(mix(178, 128, look.night * 0.75 + look.neon * 0.35), look.p90 * 0.92), 118, 232);
  const inv = 1 / Math.max(20, 255 - threshold);
  for (let i = 0; i < q.length; i += 4) {
    const m = clamp((lumaOf(q[i], q[i + 1], q[i + 2]) - threshold) * inv);
    const k = m * Math.sqrt(m);
    q[i] *= k;
    q[i + 1] *= k;
    q[i + 2] *= k;
    q[i + 3] = 255;
  }
  const wideCanvas = createCanvas(bw, bh);
  const wc = wideCanvas.getContext("2d");
  const wide = wc.createImageData(bw, bh);
  wide.data.set(q);
  blurRgb(q, bw, bh, 3, 2);
  blurRgb(wide.data, bw, bh, 9, 3);
  pc.putImageData(pd, 0, 0);
  wc.putImageData(wide, 0, 0);

  const tightPow = mix(0.28, 0.44, look.night * 0.6 + look.neon * 0.45 + look.highKey * 0.25);
  const widePow = mix(0.32, 0.56, look.night * 0.55 + look.neon * 0.5 + look.golden * 0.2);
  const haloPow = mix(0.14, 0.44, look.outdoorSky * 0.65 + look.lightFocus * 0.5) * (1 - look.night * 0.45);
  const vigPow = mix(0.46, 0.26, look.night * 0.75);

  ctx.save();
  ctx.imageSmoothingQuality = "high";
  ctx.globalCompositeOperation = "screen";
  ctx.globalAlpha = tightPow;
  ctx.drawImage(probe, 0, 0, W, H);
  ctx.globalAlpha = widePow;
  ctx.drawImage(wideCanvas, 0, 0, W, H);
  ctx.globalAlpha = 1;
  const hx = look.lightX * W;
  const hy = (look.outdoorSky > 0.3 ? mix(look.lightY, Math.min(look.lightY, 0.08), look.outdoorSky * 0.7) : look.lightY) * H;
  const halo = ctx.createRadialGradient(hx, hy, 0, hx, hy, H * 0.62);
  const ha = haloPow * clamp(look.exposure + 0.25, 0.35, 1) * 0.8;
  halo.addColorStop(0, rgba(look.tint, ha));
  halo.addColorStop(0.45, rgba(look.tint, ha * 0.28));
  halo.addColorStop(1, rgba(look.tint, 0));
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, W, H);
  ctx.restore();

  ctx.save();
  ctx.translate(W / 2, H / 2);
  ctx.scale(W / H, 1);
  const vig = ctx.createRadialGradient(0, 0, H * 0.3, 0, 0, H * 0.72);
  vig.addColorStop(0, rgba(look.dark, 0));
  vig.addColorStop(1, rgba(mixRgb(look.dark, [0, 0, 0], 0.6), vigPow * 0.78));
  ctx.fillStyle = vig;
  ctx.fillRect(-H, -H, H * 2, H * 2);
  ctx.restore();
}

export function harmonizeSubject(subject, look) {
  const W = subject.width;
  const H = subject.height;
  const ctx = subject.getContext("2d");
  const env = createCanvas(72, 128);
  const ec = env.getContext("2d");
  const data = ec.createImageData(72, 128);
  for (let i = 0; i < data.data.length; i++) data.data[i] = look.env.data[i];
  ec.putImageData(data, 0, 0);
  ctx.save();
  ctx.globalCompositeOperation = "source-atop";
  ctx.imageSmoothingQuality = "high";
  ctx.globalAlpha = 0.16;
  ctx.drawImage(env, 0, 0, W, H);
  ctx.globalAlpha = 1;
  const fade = ctx.createLinearGradient(0, H * 0.74, 0, H);
  fade.addColorStop(0, rgba(look.dark, 0));
  fade.addColorStop(1, rgba(mixRgb(look.dark, [0, 0, 0], 0.5), 0.34));
  ctx.fillStyle = fade;
  ctx.fillRect(0, H * 0.7, W, H * 0.3);
  ctx.restore();
}

export function makeFx() {
  const tiles = [];
  for (let n = 0; n < 4; n++) {
    const c = createCanvas(256, 256);
    const x = c.getContext("2d");
    const img = x.createImageData(256, 256);
    for (let i = 0; i < img.data.length; i += 4) {
      const v = 128 + (Math.random() + Math.random() + Math.random() - 1.5) * 90;
      img.data[i] = v;
      img.data[i + 1] = v;
      img.data[i + 2] = v;
      img.data[i + 3] = 255;
    }
    x.putImageData(img, 0, 0);
    tiles.push(c);
  }
  return { tiles, probe: createCanvas(90, 160) };
}

export function finishPostFrame(ctx, scene, frame, e, grain = true, quality = "high") {
  const { W, H, look, fx } = scene;
  const pc = fx.probe.getContext("2d");
  pc.imageSmoothingQuality = quality;
  pc.drawImage(ctx.canvas, 0, 0, 90, 160);
  const img = pc.getImageData(0, 0, 90, 160);
  const q = img.data;
  const thresh = mix(148, 184, clamp(look.exposure));
  const inv = 1 / Math.max(30, 255 - thresh);
  for (let i = 0; i < q.length; i += 4) {
    const k = Math.pow(clamp((lumaOf(q[i], q[i + 1], q[i + 2]) - thresh) * inv), 1.45);
    q[i] *= k;
    q[i + 1] *= k;
    q[i + 2] *= k;
  }
  blurRgb(q, 90, 160, 2, 3);
  pc.putImageData(img, 0, 0);
  const glow =
    mix(0.3, 0.5, look.night * 0.55 + look.golden * 0.25 + look.neon * 0.35) *
    (1 - look.highKey * 0.55) *
    (1 + (e || 0) * 0.35);

  ctx.save();
  ctx.imageSmoothingQuality = quality;
  ctx.globalCompositeOperation = "screen";
  ctx.globalAlpha = clamp(glow, 0, 0.8);
  ctx.drawImage(fx.probe, 0, 0, W, H);
  if (grain) {
    const ox = (frame * 97) % 256;
    const oy = (frame * 61) % 256;
    ctx.globalCompositeOperation = "overlay";
    ctx.globalAlpha = mix(0.085, 0.05, clamp(look.exposure));
    ctx.translate(ox, oy);
    ctx.fillStyle = ctx.createPattern(fx.tiles[frame % 4], "repeat");
    ctx.fillRect(-ox, -oy, W, H);
  }
  ctx.restore();
}

export async function videoInfo(file) {
  const log = await runFfmpeg(["-hide_banner", "-i", file], true);
  const d = log.match(/Duration:\s*(\d+):(\d+):([\d.]+)/);
  return {
    seconds: d ? Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]) : 0,
    hasAudio: /Stream #.*Audio:/.test(log),
  };
}

export async function audioEnergy(file, duration, fps = 24) {
  const chunks = [];
  await new Promise((resolve, reject) => {
    const ff = spawn(
      FFMPEG_BIN,
      ["-v", "error", "-i", file, "-t", String(duration), "-ac", "1", "-ar", "8000", "-f", "s16le", "pipe:1"],
      { stdio: ["ignore", "pipe", "ignore"], windowsHide: true }
    );
    ff.stdout.on("data", (d) => chunks.push(d));
    ff.on("error", reject);
    ff.on("close", resolve);
  });
  const pcm = Buffer.concat(chunks);
  const frames = Math.max(1, Math.ceil(duration * fps));
  const per = 8000 / fps;
  const raw = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    let sum = 0;
    let n = 0;
    for (let i = Math.floor(f * per); i < Math.floor((f + 1) * per) && i * 2 + 1 < pcm.length; i++, n++) {
      const v = pcm.readInt16LE(i * 2) / 32768;
      sum += v * v;
    }
    raw[f] = n ? Math.sqrt(sum / n) : 0;
  }
  const sorted = Float32Array.from(raw).sort();
  const top = sorted[Math.floor(frames * 0.95)] || sorted[frames - 1];
  if (!(top > 0.003)) return null;
  const out = new Float32Array(frames);
  let level = 0;
  for (let f = 0; f < frames; f++) {
    const v = clamp(raw[f] / top);
    level += (v - level) * (v > level ? 0.6 : 0.16);
    out[f] = level;
  }
  return out;
}

export async function resolveVideoAudioPath({ tmpDir, tracks, audioIdx, originalAudio, inputPath, inputHasAudio }) {
  const chosen = tracks[audioIdx]?.previewUrl ? tracks[audioIdx] : tracks.find((t) => t.previewUrl);
  let audioPath = null;
  let audioTrack = null;
  if (!(originalAudio && inputHasAudio) && chosen) {
    try {
      const buf = await grab(chosen.previewUrl, 15000);
      if (buf.length > 4096) {
        audioPath = path.join(tmpDir, "preview.m4a");
        await fs.writeFile(audioPath, buf);
        audioTrack = chosen;
      }
    } catch {}
  }
  if (!audioPath && inputHasAudio) audioPath = inputPath;
  return { audioPath, audioTrack };
}

export async function pipeRawVideoToMp4({
  width,
  height,
  fps,
  duration,
  audioPath,
  outPath,
  extraVf = "",
  renderNextFrame,
}) {
  const args = ["-y", "-hide_banner", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgba", "-s", `${width}x${height}`, "-r", String(fps), "-i", "pipe:0"];
  if (audioPath) args.push("-i", audioPath, "-map", "0:v:0", "-map", "1:a:0");
  if (extraVf) args.push("-vf", extraVf);
  args.push("-t", String(duration), "-c:v", "libx264", "-preset", "veryfast", "-crf", "21", "-pix_fmt", "yuv420p", "-movflags", "+faststart");
  if (audioPath) {
    const fadeAt = Math.max(0, duration - 1).toFixed(2);
    args.push("-af", `afade=t=in:st=0:d=0.3,afade=t=out:st=${fadeAt}:d=1,apad`, "-c:a", "aac", "-b:a", "128k", "-ar", "44100", "-ac", "2");
  } else {
    args.push("-an");
  }
  args.push(outPath);

  const ff = spawn(FFMPEG_BIN, args, { stdio: ["pipe", "ignore", "pipe"], windowsHide: true });
  let ffErr = "";
  ff.stderr.on("data", (d) => {
    ffErr = (ffErr + d.toString()).slice(-800);
  });
  ff.stdin.on("error", () => {});
  let closed = false;
  const done = new Promise((resolve, reject) => {
    ff.on("error", (e) => {
      closed = true;
      reject(e.code === "ENOENT" ? new Error("FFmpeg tidak ditemukan di server bot.") : e);
    });
    ff.on("close", (code) => {
      closed = true;
      code === 0 ? resolve() : reject(new Error(`FFmpeg gagal (code ${code}): ${ffErr.trim().slice(-400)}`));
    });
  });
  done.catch(() => {});

  const totalFrames = Math.round(duration * fps);
  for (let f = 0; f < totalFrames && !closed; f++) {
    const rgbaBuf = await renderNextFrame(f);
    if (!ff.stdin.write(rgbaBuf)) {
      await Promise.race([new Promise((r) => ff.stdin.once("drain", r)), done]);
    }
    await tickYield();
  }
  if (!closed) ff.stdin.end();
  await done;
  return fs.readFile(outPath);
}

export async function cutVideoFrames(dir, frameFiles, indices, workers = 3) {
  const outFiles = new Array(indices.length).fill(null);
  const one = async (n) => {
    const out = await cutoutStrict(await fs.readFile(path.join(dir, frameFiles[indices[n]])));
    const file = path.join(dir, `m${String(n).padStart(4, "0")}.png`);
    await fs.writeFile(file, out);
    outFiles[n] = file;
  };
  await one(0);

  let next = 1;
  let failed = 0;
  let streak = 0;
  const worker = async () => {
    while (next < indices.length && streak < 6) {
      const n = next++;
      try {
        await one(n);
        streak = 0;
      } catch {
        failed++;
        streak++;
      }
    }
  };
  await Promise.all(Array.from({ length: workers }, worker));
  if (streak >= 6 || failed > indices.length * 0.2) {
    throw new Error("Server remove bg menolak terlalu banyak frame. Coba lagi sebentar atau pakai video lebih pendek.");
  }

  let prev = outFiles[0];
  return outFiles.map((f) => (prev = f || prev));
}

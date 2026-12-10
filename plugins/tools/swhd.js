import axios from "axios";
import * as cheerio from "cheerio";
import FormData from "form-data";
import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import ffmpegInstaller from "@ffmpeg-installer/ffmpeg";
import { downloadContentFromMessage } from "baileys";
import DATA_PATHS from "../../src/paths.js";
import { res } from "../../src/response.js";
import { assertSafePublicUrl } from "../../src/utils.js";

const FFMPEG_BIN = ffmpegInstaller.path || "ffmpeg";
const DEFAULT_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const FFMPEG_TIMEOUT_MS = Number(process.env.SWHD_FFMPEG_TIMEOUT || 10 * 60 * 1000);
const MAX_URL_SIZE = 100 * 1024 * 1024;
const MAX_DOC_SIZE = 100 * 1024 * 1024;
const MAX_IMAGE_DIM = 4096;
const VIDEO_EXT_RE = /\.(mp4|mov|m4v|webm|mkv|flv|avi|wmv|ts|3gp|mpeg|mpg)$/i;

function fmtBytes(bytes) {
  const b = Number(bytes) || 0;
  if (b >= 1073741824) return `${(b / 1073741824).toFixed(2)} GB`;
  if (b >= 1048576) return `${(b / 1048576).toFixed(2)} MB`;
  return `${(b / 1024).toFixed(2)} KB`;
}

function fmtMmss(seconds) {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  const mm = String(Math.floor(s / 60)).padStart(2, "0");
  const ss = String(s % 60).padStart(2, "0");
  return `${mm}:${ss}`;
}

function findFfprobe() {
  if (process.env.FFPROBE_PATH && fs.existsSync(process.env.FFPROBE_PATH)) return process.env.FFPROBE_PATH;
  try {
    const w = spawnSync(process.platform === "win32" ? "where" : "which", ["ffprobe"], {
      encoding: "utf8",
      windowsHide: true,
    });
    const hit = (w.stdout || "")
      .split(/\r?\n/)
      .map((s) => s.trim())
      .find((s) => s && fs.existsSync(s));
    if (hit) return hit;
  } catch {}
  return null;
}

function parseMp4Fallback(file) {
  try {
    const buf = fs.readFileSync(file);
    const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    const be32 = (o) => view.getUint32(o, false);
    const be64 = (o) => Number(view.getBigUint64(o, false));
    const type = (o) => String.fromCharCode(buf[o], buf[o + 1], buf[o + 2], buf[o + 3]);
    const out = {};

    const find = (boot, want, end) => {
      let p = boot;
      while (p + 8 <= end) {
        const size = be32(p);
        const t = type(p + 4);
        if (size <= 1) break;
        if (t === want) return p;
        p += size;
      }
      return -1;
    };

    const moov = find(0, "moov", buf.length);
    if (moov < 0) return null;
    const moovEnd = moov + be32(moov);

    const mvhd = find(moov + 8, "mvhd", moovEnd);
    if (mvhd >= 0) {
      const ver = buf[mvhd + 8];
      if (ver === 0) {
        out.timescale = be32(mvhd + 20);
        out.duration = be32(mvhd + 24);
      } else {
        out.timescale = be32(mvhd + 28);
        out.duration = be64(mvhd + 32);
      }
    }

    let p = moov + 8;
    while (p + 8 <= moovEnd) {
      const size = be32(p);
      if (size <= 0) break;
      if (type(p + 4) === "trak") {
        const trakEnd = p + size;
        const hdlr = find(p + 8, "hdlr", trakEnd);
        const tkhd = find(p + 8, "tkhd", trakEnd);
        const handlerType = hdlr >= 0 ? buf.subarray(hdlr + 16, hdlr + 20).toString("latin1") : "";
        if (handlerType === "vide" && tkhd >= 0) {
          const tkhdSize = be32(tkhd);
          if (tkhd + tkhdSize <= trakEnd) {
            out.width = Math.round(be32(tkhd + tkhdSize - 8) / 65536);
            out.height = Math.round(be32(tkhd + tkhdSize - 4) / 65536);
          }
        } else if (handlerType === "soun") {
          out.hasAudio = true;
        }
        p = trakEnd;
        continue;
      }
      p += size;
    }

    if (!out.width || !out.height) return null;
    return {
      width: out.width,
      height: out.height,
      duration: out.duration && out.timescale ? out.duration / out.timescale : 0,
      audio: Boolean(out.hasAudio),
    };
  } catch {
    return null;
  }
}

function probeViaFfmpegStderr(file) {
  return new Promise((resolve) => {
    const child = spawn(FFMPEG_BIN, ["-hide_banner", "-i", file], { windowsHide: true });
    let err = "";
    child.stderr.on("data", (d) => (err += d.toString()));
    child.on("error", () => resolve(null));
    child.on("close", () => {
      const dimMatch = err.match(/Video:.*?,\s*(\d{2,5})x(\d{2,5})(?:\s|,|\[)/i);
      const durMatch = err.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/i);
      const hasAudio = /Stream\s+#\d+:\d+.*?Audio:/i.test(err);
      if (!dimMatch) return resolve(null);
      const duration = durMatch
        ? parseInt(durMatch[1], 10) * 3600 + parseInt(durMatch[2], 10) * 60 + parseFloat(durMatch[3])
        : 0;
      resolve({
        width: parseInt(dimMatch[1], 10),
        height: parseInt(dimMatch[2], 10),
        duration,
        audio: hasAudio,
      });
    });
  });
}

async function probeVideo(file) {
  const ffprobeBin = findFfprobe();
  if (ffprobeBin) {
    try {
      const parsed = await new Promise((resolve, reject) => {
        const child = spawn(
          ffprobeBin,
          ["-v", "error", "-show_entries", "stream=codec_type,width,height,duration", "-show_entries", "format=duration", "-of", "json", file],
          { windowsHide: true }
        );
        let out = "";
        child.stdout.on("data", (d) => (out += d));
        child.on("error", reject);
        child.on("close", () => {
          try {
            const j = JSON.parse(out || "{}");
            const streams = j.streams || [];
            const v = streams.find((s) => s.codec_type === "video");
            if (!v?.width || !v?.height) return reject(new Error("no video stream"));
            resolve({
              width: Number(v.width),
              height: Number(v.height),
              duration: Number(v.duration || j.format?.duration || 0),
              audio: streams.some((s) => s.codec_type === "audio"),
            });
          } catch (e) {
            reject(e);
          }
        });
      });
      if (parsed) return parsed;
    } catch {}
  }

  return parseMp4Fallback(file) || (await probeViaFfmpegStderr(file)) || { width: 0, height: 0, duration: 0, audio: true };
}

function runFfmpegFilter(inputPath, outPath, filter, hasAudio) {
  return new Promise((resolve, reject) => {
    const args = [
      "-y",
      "-hide_banner",
      "-nostdin",
      "-loglevel", "warning",
      "-i", inputPath,
      "-vf", filter,
      "-c:v", "libx264",
      "-preset", "fast",
      "-crf", "18",
      "-pix_fmt", "yuv420p",
      ...(hasAudio ? ["-c:a", "aac", "-b:a", "192k"] : ["-an"]),
      "-movflags", "+faststart",
      outPath,
    ];

    const child = spawn(FFMPEG_BIN, args, { windowsHide: true });
    let err = "";
    const kill = setTimeout(() => {
      try { child.kill("SIGKILL"); } catch {}
      reject(new Error(`FFmpeg timeout (${Math.round(FFMPEG_TIMEOUT_MS / 1000)}s)`));
    }, FFMPEG_TIMEOUT_MS);

    child.stderr.on("data", (d) => {
      err += d.toString();
      if (err.length > 4000) err = err.slice(-4000);
    });
    child.on("error", (e) => {
      clearTimeout(kill);
      reject(e);
    });
    child.on("close", (code) => {
      clearTimeout(kill);
      if (code === 0 && fs.existsSync(outPath) && fs.statSync(outPath).size > 1024) {
        resolve();
      } else {
        reject(new Error(`FFmpeg exit ${code}: ${err.slice(-240).trim()}`));
      }
    });
  });
}

async function extractVideoThumb(videoPath, thumbPath) {
  return new Promise((resolve) => {
    const child = spawn(
      FFMPEG_BIN,
      ["-y", "-hide_banner", "-loglevel", "error", "-ss", "0.5", "-i", videoPath, "-frames:v", "1", thumbPath],
      { windowsHide: true }
    );
    child.on("error", () => resolve(null));
    child.on("close", async (code) => {
      if (code !== 0 || !fs.existsSync(thumbPath)) return resolve(null);
      try {
        const buf = await sharp(thumbPath)
          .resize(240, 240, { fit: "inside", withoutEnlargement: true })
          .jpeg({ quality: 75 })
          .toBuffer();
        resolve(buf);
      } catch {
        resolve(null);
      }
    });
  });
}

export async function enhanceVideo2x(inputPath, outPath) {
  const meta = await probeVideo(inputPath);
  const scaleExpr =
    meta.width > 0 && meta.height > 0 && Math.max(meta.width, meta.height) * 2 > 1920
      ? "scale='if(gt(iw,ih),min(1920,iw*2),-2)':'if(gt(iw,ih),-2,min(1920,ih*2))'"
      : "scale=trunc(iw*2/2)*2:trunc(ih*2/2)*2";

  const chains = [
    `${scaleExpr}:flags=lanczos,hqdn3d=1:0.8:6:6,unsharp=5:5:0.8:5:5:0.4,eq=contrast=1.06:saturation=1.10:brightness=0.02`,
    `${scaleExpr}:flags=lanczos,unsharp=5:5:0.8:5:5:0.4`,
    `${scaleExpr}:flags=bicubic`,
  ];

  let lastErr = null;
  for (const chain of chains) {
    try {
      await runFfmpegFilter(inputPath, outPath, chain, meta.audio);
      const outMeta = await probeVideo(outPath);
      return { inMeta: meta, outMeta };
    } catch (e) {
      lastErr = e;
      if (fs.existsSync(outPath)) {
        try { fs.unlinkSync(outPath); } catch {}
      }
    }
  }
  throw lastErr || new Error("Semua filter FFmpeg gagal.");
}

async function tryIloveImgUpscale(jpegBuffer, scale = 2) {
  const { data } = await axios.get("https://www.iloveimg.com/upscale-image", {
    headers: { "User-Agent": DEFAULT_UA },
    timeout: 10000,
  });

  const $ = cheerio.load(data);
  let configJson = null;
  let taskId = null;

  $("script").each((_, el) => {
    const txt = $(el).html() || "";
    if (txt.includes("var ilovepdfConfig =")) {
      const jsonStr = txt.split("var ilovepdfConfig =")[1].split(";\n")[0].split(";")[0];
      try {
        configJson = JSON.parse(jsonStr);
      } catch {}
    }
    const match = txt.match(/ilovepdfConfig\.taskId\s*=\s*'([^']+)'/);
    if (match) taskId = match[1];
  });

  const csrf = $('meta[name="csrf-token"]').attr("content");
  if (!configJson?.token || !taskId) throw new Error("Konfigurasi iLoveIMG tidak ditemukan.");

  const headers = {
    Authorization: `Bearer ${configJson.token}`,
    Origin: "https://www.iloveimg.com",
    Cookie: csrf ? `_csrf=${csrf}` : "",
    "User-Agent": DEFAULT_UA,
  };

  const servers = Array.isArray(configJson.servers) && configJson.servers.length
    ? configJson.servers
    : ["api1g", "api2g", "api8g", "api11g"];
  const picked = [...servers].sort(() => 0.5 - Math.random()).slice(0, 2);

  let lastErr = null;
  for (const server of picked) {
    try {
      const upForm = new FormData();
      upForm.append("name", "swhd.jpg");
      upForm.append("chunk", "0");
      upForm.append("chunks", "1");
      upForm.append("task", taskId);
      upForm.append("preview", "1");
      upForm.append("file", jpegBuffer, { filename: "swhd.jpg", contentType: "image/jpeg" });

      const { data: upData } = await axios.post(`https://${server}.iloveimg.com/v1/upload`, upForm, {
        headers: { ...headers, ...upForm.getHeaders() },
        timeout: 15000,
      });
      if (!upData?.server_filename) throw new Error("Upload iLoveIMG gagal.");

      const form = new FormData();
      form.append("task", taskId);
      form.append("server_filename", upData.server_filename);
      form.append("scale", String(scale));

      const resData = await axios.post(`https://${server}.iloveimg.com/v1/upscale`, form, {
        headers: { ...headers, ...form.getHeaders() },
        responseType: "arraybuffer",
        timeout: 22000,
      });

      const buf = Buffer.from(resData.data);
      if (buf.length > 1024) return buf;
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error("iLoveIMG upscale gagal.");
}

export async function enhanceImageHD(inputBuffer, { scale = 2, preferPng = false } = {}) {
  const rotated = sharp(inputBuffer).rotate();
  const inMeta = await rotated.metadata();
  const inW = inMeta.width || 0;
  const inH = inMeta.height || 0;
  if (!inW || !inH) throw new Error("Gagal membaca dimensi gambar.");

  const hasAlpha = Boolean(inMeta.hasAlpha);
  const usePng = preferPng || hasAlpha;

  let targetW = Math.round(inW * scale);
  let targetH = Math.round(inH * scale);
  const maxSide = Math.max(targetW, targetH);
  if (maxSide > MAX_IMAGE_DIM) {
    const ratio = MAX_IMAGE_DIM / maxSide;
    targetW = Math.round(targetW * ratio);
    targetH = Math.round(targetH * ratio);
  }

  let enhancedBuffer = null;
  let engine = "Sharp Lanczos3 HD";

  // Coba AI Upscaler (iLoveIMG) dulu untuk gambar opaque yang ukurannya wajar
  if (!hasAlpha && Math.max(inW, inH) <= 2048) {
    try {
      const prepJpeg = await sharp(inputBuffer)
        .rotate()
        .flatten({ background: "#ffffff" })
        .jpeg({ quality: 95 })
        .toBuffer();
      const aiBuf = await Promise.race([
        tryIloveImgUpscale(prepJpeg, scale === 4 ? 4 : 2),
        new Promise((_, reject) => setTimeout(() => reject(new Error("AI timeout")), 24000)),
      ]);
      if (aiBuf?.length) {
        const aiMeta = await sharp(aiBuf).metadata();
        if ((aiMeta.width || 0) >= inW) {
          enhancedBuffer = aiBuf;
          engine = "iLoveIMG AI Upscaler";
        }
      }
    } catch {}
  }

  // Fallback lokal super tajam menggunakan Sharp Lanczos3 + Unsharp Mask
  if (!enhancedBuffer) {
    const base = sharp(inputBuffer)
      .rotate()
      .resize(targetW, targetH, { kernel: sharp.kernel.lanczos3, fit: "fill" })
      .sharpen({ sigma: 1.0, m1: 1.0, m2: 1.8 })
      .modulate({ saturation: 1.05 });

    enhancedBuffer = usePng
      ? await base.png({ compressionLevel: 6, adaptiveFiltering: true }).toBuffer()
      : await base.jpeg({ quality: 96, chromaSubsampling: "4:4:4", mozjpeg: true }).toBuffer();
  } else if (usePng) {
    enhancedBuffer = await sharp(enhancedBuffer).png({ compressionLevel: 6 }).toBuffer();
  } else {
    enhancedBuffer = await sharp(enhancedBuffer)
      .jpeg({ quality: 96, chromaSubsampling: "4:4:4", mozjpeg: true })
      .toBuffer();
  }

  const outMeta = await sharp(enhancedBuffer).metadata();
  const jpegThumbnail = await sharp(enhancedBuffer)
    .resize(240, 240, { fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 75 })
    .toBuffer()
    .catch(() => null);

  return {
    buffer: enhancedBuffer,
    mimetype: usePng ? "image/png" : "image/jpeg",
    ext: usePng ? "png" : "jpg",
    inMeta: { width: inW, height: inH },
    outMeta: { width: outMeta.width || targetW, height: outMeta.height || targetH },
    engine,
    jpegThumbnail,
  };
}

function getTargetMedia(m) {
  const candidates = [m.quoted, m].filter(Boolean);
  for (const target of candidates) {
    const msgObj = target.msg || target;
    const mime = msgObj.mimetype || target.mimetype || "";
    const type = target.type || target.mtype || "";

    if (/^image\//i.test(mime) || type === "imageMessage") {
      return { target, kind: "image", mime: mime || "image/jpeg" };
    }
    if (/^video\//i.test(mime) || type === "videoMessage") {
      return { target, kind: "video", mime: mime || "video/mp4" };
    }
    if (type === "documentMessage" || msgObj.documentMessage) {
      const docMime = msgObj.mimetype || msgObj.documentMessage?.mimetype || mime;
      if (/^image\//i.test(docMime)) return { target, kind: "image", mime: docMime, isDoc: true };
      if (/^video\//i.test(docMime)) return { target, kind: "video", mime: docMime, isDoc: true };
    }
  }
  return null;
}

async function downloadMediaBuffer(target, kind, isDoc = false) {
  if (typeof target.download === "function") {
    const buf = await target.download();
    if (Buffer.isBuffer(buf) && buf.length) return buf;
  }
  const msgKey = isDoc ? "documentMessage" : kind === "video" ? "videoMessage" : "imageMessage";
  const mediaMsg = target.msg?.[msgKey] || target.message?.[msgKey] || target.msg;
  if (!mediaMsg) throw new Error(`Struktur pesan ${kind} tidak ditemukan.`);
  const stream = await downloadContentFromMessage(mediaMsg, isDoc ? "document" : kind);
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  const buf = Buffer.concat(chunks);
  if (!buf.length) throw new Error(`Gagal mengunduh media ${kind}.`);
  return buf;
}

const swhd = {
  cmd: ["swhd", "uphd", "hddoc"],
  category: "tools",
  desc: "HD-kan foto atau video (2x/4x) lalu kirim balik dalam format dokumen agar tidak pecah",
  exec: async (m, { sock, args, text, query, command }) => {
    const pfx = m.prefix ?? ".";
    const rawText = (query || text || "").trim();
    const tokens = (args?.length ? args : rawText.split(/\s+/)).filter(Boolean);

    const urlArg = tokens.find((t) => /^https?:\/\//i.test(t)) || "";
    const lowerTokens = tokens.map((t) => t.toLowerCase());
    const scale = lowerTokens.some((t) => ["4", "4x", "ultra"].includes(t)) ? 4 : 2;
    const preferPng = lowerTokens.includes("png");

    const media = getTargetMedia(m);

    if (!media && !urlArg) {
      return m.reply(
        res.format(
          pfx,
          `${command || "swhd"} [2x|4x|png] [url]`,
          [
            "(kirim/reply foto)",
            "(kirim/reply video)",
            "4x (reply foto untuk upscale 4x)",
            "png (reply foto untuk hasil dokumen PNG)",
          ],
          "Kirim atau reply *foto* maupun *video* (bisa juga kirim dokumen media atau URL publik). Hasil HD dikirim balik sebagai *Dokumen* agar kualitas tetap tajam & tidak dikompres WhatsApp.",
          "HD Foto & Video (Kirim Dokumen Anti-Pecah)"
        )
      );
    }

    const started = Date.now();
    await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } }).catch(() => {});

    let kind = media?.kind || null;
    let rawBuffer = null;

    const jobId = `swhd_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
    fs.mkdirSync(DATA_PATHS.tmpDir, { recursive: true });
    let inputPath = "";
    let outPath = "";
    let thumbPath = "";
    let statusMsg = null;

    try {
      if (media) {
        statusMsg = await m.reply(
          kind === "video"
            ? "⏳ _Sedang meningkatkan kualitas video ke HD (2x) & menyiapkan dokumen anti-pecah..._"
            : `⏳ _Sedang meningkatkan kualitas foto ke HD (${scale}x) & menyiapkan dokumen anti-pecah..._`
        );
        rawBuffer = await downloadMediaBuffer(media.target, media.kind, media.isDoc);
      } else {
        const safeUrl = await assertSafePublicUrl(urlArg);
        statusMsg = await m.reply("⏳ _Mengunduh media dari URL & meningkatkan kualitas ke HD..._");
        const resp = await axios.get(safeUrl, {
          responseType: "arraybuffer",
          timeout: 180000,
          maxContentLength: MAX_URL_SIZE,
          headers: { "User-Agent": DEFAULT_UA },
        });
        const ct = String(resp.headers["content-type"] || "").toLowerCase();
        rawBuffer = Buffer.from(resp.data);
        if (rawBuffer.length < 512) throw new Error("Media dari URL kosong atau terlalu kecil.");

        if (ct.startsWith("video/") || VIDEO_EXT_RE.test(new URL(safeUrl).pathname)) {
          kind = "video";
        } else if (ct.startsWith("image/")) {
          kind = "image";
        } else {
          // Deteksi fallback lewat Sharp
          try {
            await sharp(rawBuffer).metadata();
            kind = "image";
          } catch {
            kind = "video";
          }
        }
      }

      const tsTag = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);

      if (kind === "image") {
        const inSize = rawBuffer.length;
        const result = await enhanceImageHD(rawBuffer, { scale, preferPng });
        const outSize = result.buffer.length;
        if (outSize > MAX_DOC_SIZE) throw new Error("Ukuran hasil dokumen melebihi batas 100 MB.");

        const actualScale = result.inMeta.width
          ? `${(result.outMeta.width / result.inMeta.width).toFixed(2).replace(/\.00$/, "")}x`
          : `${scale}x`;
        const elapsed = `${((Date.now() - started) / 1000).toFixed(1)}s`;
        const fileName = `SWHD_Foto_${tsTag}.${result.ext}`;

        const caption =
          `*✨ SWHD — FOTO HD (DOKUMEN)*\n\n` +
          `> *Resolusi:* ${result.inMeta.width}x${result.inMeta.height} ➔ ${result.outMeta.width}x${result.outMeta.height} (${actualScale})\n` +
          `> *Ukuran:* ${fmtBytes(inSize)} ➔ ${fmtBytes(outSize)}\n` +
          `> *Engine:* ${result.engine}\n` +
          `> *Waktu:* ${elapsed}\n\n` +
          `_Dikirim dalam format dokumen agar tidak dikompres & tidak pecah saat diunggah ke SW._`;

        await sock.sendMessage(
          m.from,
          {
            document: result.buffer,
            mimetype: result.mimetype,
            fileName,
            caption,
            ...(result.jpegThumbnail ? { jpegThumbnail: result.jpegThumbnail } : {}),
          },
          { quoted: m }
        );
      } else {
        inputPath = path.join(DATA_PATHS.tmpDir, `${jobId}_in.mp4`);
        outPath = path.join(DATA_PATHS.tmpDir, `${jobId}_hd.mp4`);
        thumbPath = path.join(DATA_PATHS.tmpDir, `${jobId}_thumb.jpg`);

        fs.writeFileSync(inputPath, rawBuffer);
        const inSize = fs.statSync(inputPath).size;
        const { inMeta, outMeta } = await enhanceVideo2x(inputPath, outPath);
        const outSize = fs.statSync(outPath).size;
        if (outSize > MAX_DOC_SIZE) throw new Error("Ukuran video HD melebihi batas 100 MB.");

        const jpegThumbnail = await extractVideoThumb(outPath, thumbPath);
        const scaleFactor = inMeta.width
          ? `${(outMeta.width / inMeta.width).toFixed(2).replace(/\.00$/, "")}x`
          : "2x";
        const elapsed = `${((Date.now() - started) / 1000).toFixed(1)}s`;
        const fileName = `SWHD_Video_${tsTag}.mp4`;

        const caption =
          `*✨ SWHD — VIDEO HD (DOKUMEN)*\n\n` +
          `> *Resolusi:* ${inMeta.width}x${inMeta.height} ➔ ${outMeta.width}x${outMeta.height} (${scaleFactor})\n` +
          `> *Ukuran:* ${fmtBytes(inSize)} ➔ ${fmtBytes(outSize)}\n` +
          `> *Durasi:* ${fmtMmss(outMeta.duration || inMeta.duration)}\n` +
          `> *Engine:* FFmpeg Lanczos 2x HD (CRF 18)\n` +
          `> *Waktu:* ${elapsed}\n\n` +
          `_Dikirim dalam format dokumen agar tidak dikompres & tidak pecah saat diunggah ke SW._`;

        await sock.sendMessage(
          m.from,
          {
            document: { url: outPath },
            mimetype: "video/mp4",
            fileName,
            caption,
            ...(jpegThumbnail ? { jpegThumbnail } : {}),
          },
          { quoted: m }
        );
      }

      if (statusMsg?.key) {
        await sock.sendMessage(m.from, { delete: statusMsg.key }).catch(() => {});
      }
      await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } }).catch(() => {});
    } catch (err) {
      console.error("[SWHD_ERR]", err);
      if (statusMsg?.key) {
        await sock.sendMessage(m.from, { delete: statusMsg.key }).catch(() => {});
      }
      await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } }).catch(() => {});
      return m.reply(res.error(`Gagal memproses HD: ${err?.message || err}`));
    } finally {
      for (const p of [inputPath, outPath, thumbPath]) {
        if (p && fs.existsSync(p)) {
          try { fs.unlinkSync(p); } catch {}
        }
      }
    }
  },
};

export default swhd;

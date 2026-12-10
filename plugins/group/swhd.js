import axios from "axios";
import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import ffmpegInstaller from "@ffmpeg-installer/ffmpeg";
import { downloadContentFromMessage, generateWAMessageContent } from "baileys";
import { config } from "../../src/config.js";
import DATA_PATHS from "../../src/paths.js";
import { res } from "../../src/response.js";
import { assertSafePublicUrl } from "../../src/utils.js";

const FFMPEG_BIN = ffmpegInstaller.path || "ffmpeg";
const DEFAULT_STATUS_NAME = config.botName || "Lysia";
const DEFAULT_STATUS_EMOJI = "✨";
const DEFAULT_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

const FFMPEG_TIMEOUT_MS = Number(process.env.SWHD_FFMPEG_TIMEOUT || 10 * 60 * 1000);
const MAX_URL_SIZE = 150 * 1024 * 1024;
const VIDEO_EXT_RE = /\.(mp4|mov|m4v|webm|mkv|flv|avi|wmv|ts|3gp|mpeg|mpg)$/i;
const EMOJI_RE = /^\p{Extended_Pictographic}/u;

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
      "-crf", "20",
      "-pix_fmt", "yuv420p",
      ...(hasAudio ? ["-c:a", "aac", "-b:a", "128k"] : ["-an"]),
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

export async function enhanceVideo2x(inputPath, outPath) {
  const meta = await probeVideo(inputPath);
  // Upscale 2x namun batasi sisi terpanjang maks 1920px agar stabil & ramah WA Status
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

async function downloadQuotedVideo(target) {
  if (typeof target.download === "function") {
    const buf = await target.download();
    if (Buffer.isBuffer(buf) && buf.length) return buf;
  }
  const vidMsg = target.msg?.videoMessage || target.message?.videoMessage || target.msg;
  if (!vidMsg) throw new Error("Struktur pesan video tidak ditemukan.");
  const stream = await downloadContentFromMessage(vidMsg, "video");
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  const buf = Buffer.concat(chunks);
  if (!buf.length) throw new Error("Gagal mengunduh media video.");
  return buf;
}

const statusContext = (listName, listEmoji) => ({
  expiration: 86400,
  disappearingMode: { initiator: 0 },
  featureEligibilities: {
    cannotBeRanked: false,
    canBeReshared: true,
    canReceiveMultiReact: true,
  },
  statusSourceType: 4,
  statusAttributions: [{ type: 10 }],
  isGroupStatus: true,
  statusAudienceMetadata: {
    audienceType: 2,
    listName,
    listEmoji,
  },
});

const swhd = {
  cmd: ["swhd", "swgchd", "uphd"],
  category: "admin",
  desc: "Upscale video ke HD (2x) lalu unggah ke Status Grup WhatsApp (SWGC)",
  exec: async (m, { sock, text, query, command }) => {
    const pfx = m.prefix ?? ".";
    const rawText = (query || text || "").trim();
    const quoted = m.quoted || m;
    const mime = (quoted.msg || quoted).mimetype || quoted.mimetype || "";
    const hasVideo = /video/i.test(mime);

    const parts = rawText
      .split("|")
      .map((v) => v.trim())
      .filter(Boolean);

    let videoUrl = "";
    let target = "";
    let emoji = "";
    const plainTexts = [];

    for (const v of parts) {
      if (/chat\.whatsapp\.com\//i.test(v) || /@g\.us$/.test(v) || /^\d{10,}$/.test(v)) {
        target = v;
      } else if (/^https?:\/\//i.test(v) && !videoUrl) {
        videoUrl = v;
      } else if (!emoji && EMOJI_RE.test(v)) {
        emoji = v;
      } else {
        plainTexts.push(v);
      }
    }

    if (!hasVideo && !videoUrl) {
      return m.reply(
        res.format(
          pfx,
          `${command || "swhd"} [caption | emoji | nama | linkgrup]`,
          [
            "(reply video)",
            "Caption status | ✨ | Lysia",
            "https://example.com/video.mp4 | Caption | ✨ | Lysia",
          ],
          "Kirim atau reply video, atau sertakan URL video publik. Khusus Admin Grup / Owner.",
          "Upload Video HD (2x Upscale) ke Status Grup"
        )
      );
    }

    let targetJid = m.from;
    if (target) {
      if (!m.isOwner) return m.reply(res.owner("Menentukan grup tujuan lain lewat link/ID hanya untuk Owner."));
      if (/chat\.whatsapp\.com\//i.test(target)) {
        const code = target.split("chat.whatsapp.com/")[1].split(/[?\s]/)[0];
        try {
          const info = await sock.groupGetInviteInfo(code);
          targetJid = info.id;
        } catch {
          return m.reply(res.error("Link grup tidak valid atau bot belum bergabung ke grup tersebut."));
        }
      } else {
        targetJid = /^\d+$/.test(target) ? `${target}@g.us` : target;
      }
    } else {
      if (!m.isGroup) return m.reply(res.group);
      if (!m.isOwner && !m.isAdmin) return m.reply(res.admin);
    }

    if (!targetJid.endsWith("@g.us")) {
      return m.reply(res.warn("Perintah ini hanya bisa digunakan di dalam grup atau dengan link/ID grup tujuan."));
    }

    const quotedCaption = (quoted.msg || quoted).caption || quoted.caption || "";
    let captionPart = "";
    let statusName = "";
    if (plainTexts.length >= 2) {
      captionPart = plainTexts[0];
      statusName = plainTexts[1];
    } else if (plainTexts.length === 1) {
      if (quotedCaption) statusName = plainTexts[0];
      else captionPart = plainTexts[0];
    }

    const caption = captionPart || quotedCaption || "";
    const finalEmoji = emoji || DEFAULT_STATUS_EMOJI;
    const finalName = statusName || DEFAULT_STATUS_NAME;

    const jobId = `swhd_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
    fs.mkdirSync(DATA_PATHS.tmpDir, { recursive: true });
    let inputPath = path.join(DATA_PATHS.tmpDir, `${jobId}_in.mp4`);
    const outPath = path.join(DATA_PATHS.tmpDir, `${jobId}_hd.mp4`);

    const started = Date.now();
    await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } }).catch(() => {});
    const statusMsg = await m.reply("⏳ _Sedang meningkatkan kualitas video ke HD (2x upscale) dan mengunggah ke Status Grup..._");

    try {
      if (hasVideo) {
        const buf = await downloadQuotedVideo(quoted);
        fs.writeFileSync(inputPath, buf);
      } else {
        const safeUrl = await assertSafePublicUrl(videoUrl);
        const urlObj = new URL(safeUrl);
        let fname = path.basename(urlObj.pathname).split("?")[0] || "video.mp4";
        if (!VIDEO_EXT_RE.test(fname)) fname = `${fname}.mp4`;
        inputPath = path.join(DATA_PATHS.tmpDir, `${jobId}_${fname.replace(/[^a-zA-Z0-9._-]/g, "_")}`);

        const resp = await axios.get(safeUrl, {
          responseType: "arraybuffer",
          timeout: 180000,
          maxContentLength: MAX_URL_SIZE,
          headers: { "User-Agent": DEFAULT_UA },
        });
        const buf = Buffer.from(resp.data);
        if (buf.length < 4096) throw new Error("File video dari URL kosong atau terlalu kecil.");
        fs.writeFileSync(inputPath, buf);
      }

      const inSize = fs.statSync(inputPath).size;
      const { inMeta, outMeta } = await enhanceVideo2x(inputPath, outPath);
      const outSize = fs.statSync(outPath).size;

      const contextInfo = statusContext(finalName, finalEmoji);
      const msgId = crypto.randomBytes(16).toString("hex").toUpperCase();
      const messageContextInfo = { messageSecret: crypto.randomBytes(32) };

      const content = await generateWAMessageContent(
        { video: { url: outPath }, caption },
        { upload: sock.waUploadToServer }
      );
      const videoMessage = content.videoMessage;
      videoMessage.contextInfo = { ...(videoMessage.contextInfo || {}), ...contextInfo };

      await sock.relayMessage(
        targetJid,
        { videoMessage, messageContextInfo },
        {
          messageId: msgId,
          additionalNodes: [{ tag: "meta", attrs: { is_group_status: "true" } }],
        }
      );

      if (statusMsg?.key) {
        await sock.sendMessage(m.from, { delete: statusMsg.key }).catch(() => {});
      }
      await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } }).catch(() => {});

      const scaleFactor = inMeta.width ? `${(outMeta.width / inMeta.width).toFixed(2).replace(/\.00$/, "")}x` : "2x";
      const elapsed = `${((Date.now() - started) / 1000).toFixed(1)}s`;
      return m.reply(
        `*✅ Sukses Upload Status Grup HD!*\n\n` +
        `> *Group:* ${targetJid}\n` +
        `> *Resolusi:* ${inMeta.width}x${inMeta.height} ➔ ${outMeta.width}x${outMeta.height} (${scaleFactor})\n` +
        `> *Ukuran:* ${fmtBytes(inSize)} ➔ ${fmtBytes(outSize)}\n` +
        `> *Durasi:* ${fmtMmss(outMeta.duration || inMeta.duration)}\n` +
        `> *Waktu Proses:* ${elapsed}`
      );
    } catch (err) {
      console.error("[SWHD_ERR]", err);
      await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } }).catch(() => {});
      return m.reply(res.error(`Gagal upload status HD: ${err?.message || err}`));
    } finally {
      try {
        if (inputPath && fs.existsSync(inputPath)) fs.unlinkSync(inputPath);
        if (outPath && fs.existsSync(outPath)) fs.unlinkSync(outPath);
      } catch {}
    }
  },
};

export default swhd;

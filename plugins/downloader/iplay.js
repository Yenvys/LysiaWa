// iPod Music Player - Rich HTML bergaya iPod Classic (Multi-Engine Fallback)
// Command: .iplay <judul lagu>
// Adapted for Lysia from claudev/farhan

import axios from "axios";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import ffmpegInstaller from "@ffmpeg-installer/ffmpeg";
import sharp from "sharp";
import yts from "yt-search";
import { generateWAMessageFromContent } from "baileys";
import { OmDownloader } from "../../src/omdown.js";
import DATA_PATHS from "../../src/paths.js";
import { res } from "../../src/response.js";
import { ytDlpDownload } from "../../src/scrape/ytdlp.js";
import ytMusic from "../../src/scrape/ytmusic.js";

const FFMPEG_BIN = ffmpegInstaller.path || "ffmpeg";
const omDownloader = new OmDownloader();

const OPUS_MIME = "audio/webm;codecs=opus";
const OPUS_BITRATE = "24k";
const OPUS_FALLBACKS = ["24k", "22k", "20k", "18k", "16k", "14k", "12k"];
const MAX_AUDIO_B64 = 880000;
const MAX_RAW_AUDIO_SIZE = 30 * 1024 * 1024;
const CACHE_MAX_ITEMS = 25;
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const iplayCache = new Map();
const UA =
  "Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36";

function getCachedTrack(key) {
  const hit = iplayCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.ts > CACHE_TTL_MS) {
    iplayCache.delete(key);
    return null;
  }
  // Refresh LRU order
  iplayCache.delete(key);
  iplayCache.set(key, hit);
  return hit;
}

function setCachedTrack(key, value) {
  iplayCache.set(key, { ...value, ts: Date.now() });
  if (iplayCache.size > CACHE_MAX_ITEMS) {
    const oldest = iplayCache.keys().next().value;
    iplayCache.delete(oldest);
  }
}

function withTimeout(promise, ms, label = "Timeout") {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(`${label} (${ms}ms)`)), ms)),
  ]);
}

function extractVideoId(url) {
  const match = String(url || "").match(
    /(?:youtu\.be\/|youtube\.com\/(?:shorts\/|watch\?v=|embed\/))([a-zA-Z0-9_-]{11})/
  );
  return match ? match[1] : null;
}

function sniffAudio(buf) {
  if (!buf || buf.length < 16) return null;
  const h4 = buf.subarray(0, 4).toString("latin1");
  if (buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) return "mp3";
  if (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0) return "mp3";
  if (buf.subarray(4, 8).toString("latin1") === "ftyp") return "m4a";
  if (h4 === "OggS") return "ogg";
  if (h4 === "RIFF") return "wav";
  if (h4 === "fLaC") return "flac";
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return "webm";
  return null;
}

const SAVETUBE_KEY = Buffer.from("C5D58EF67A7584E4A29F6C35BBC4EB12", "hex");

async function downloadSaveTubeFallback(youtubeUrl) {
  const videoId = extractVideoId(youtubeUrl);
  if (!videoId) throw new Error("URL YouTube tidak valid");
  const H = {
    "Content-Type": "application/json",
    Origin: "https://yt.savetube.me",
    Referer: "https://yt.savetube.me/",
    "User-Agent": UA,
  };

  const cdn = (await axios.get("https://media.savetube.vip/api/random-cdn", { headers: H, timeout: 12000 })).data?.cdn;
  if (!cdn) throw new Error("CDN kosong");

  const info = (
    await axios.post(
      `https://${cdn}/v2/info`,
      { url: `https://www.youtube.com/watch?v=${videoId}` },
      { headers: H, timeout: 20000 }
    )
  ).data;
  if (!info?.data) throw new Error("Metadata SaveTube kosong");

  const enc = Buffer.from(info.data, "base64");
  const dec = crypto.createDecipheriv("aes-128-cbc", SAVETUBE_KEY, enc.subarray(0, 16));
  const meta = JSON.parse(Buffer.concat([dec.update(enc.subarray(16)), dec.final()]).toString("utf8"));
  if (!meta?.key) throw new Error("Key SaveTube kosong");

  const dl = (
    await axios.post(
      `https://${cdn}/download`,
      { id: meta.id || videoId, downloadType: "audio", quality: "128", key: meta.key },
      { headers: H, timeout: 30000 }
    )
  ).data;

  const link = dl?.data?.downloadUrl || dl?.data?.url;
  if (!link) throw new Error(dl?.message || "Link unduhan kosong");

  const resp = await axios.get(link, {
    responseType: "arraybuffer",
    timeout: 45000,
    maxContentLength: MAX_RAW_AUDIO_SIZE,
    headers: { "User-Agent": UA },
  });
  const buf = Buffer.from(resp.data);
  if (!sniffAudio(buf)) throw new Error("Respons SaveTube bukan audio valid");
  return buf;
}

async function resolveAudioBuffer(youtubeUrl) {
  const errors = [];

  // 1. Race dua engine tercepat secara paralel (OmDownloader vs YTMusic Innertube)
  const tryOm = (async () => {
    const data = await withTimeout(omDownloader.resolve(youtubeUrl), 12000, "OmDownloader resolve");
    const audioFmt = data.formats?.find((f) => f.kind === "audio" && f.dl);
    if (!audioFmt?.dl) throw new Error("Format audio kosong");
    const buf = await withTimeout(
      omDownloader.downloadBuffer(audioFmt.dl, { cookies: data.sessionCookies }),
      20000,
      "OmDownloader download"
    );
    if (buf.length > 0 && buf.length <= MAX_RAW_AUDIO_SIZE && sniffAudio(buf)) return buf;
    throw new Error("Buffer audio tidak valid");
  })();

  const tryYtm = (async () => {
    const ytm = await withTimeout(ytMusic.download(youtubeUrl, { format: "mp3", buffer: true }), 22000, "YTMusic");
    if (ytm?.buffer?.length > 0 && ytm.buffer.length <= MAX_RAW_AUDIO_SIZE) return ytm.buffer;
    throw new Error("Buffer YTMusic kosong");
  })();

  try {
    return await Promise.any([tryOm, tryYtm]);
  } catch (agg) {
    const errs = agg?.errors || [agg];
    for (const e of errs) errors.push(e?.message || String(e));
  }

  // 2. yt-dlp lokal
  try {
    const dl = await withTimeout(ytDlpDownload(youtubeUrl, "mp3"), 28000, "yt-dlp");
    try {
      const buf = fsSync.readFileSync(dl.filePath);
      if (buf.length > 0 && buf.length <= MAX_RAW_AUDIO_SIZE) return buf;
    } finally {
      dl.cleanup();
    }
  } catch (e) {
    errors.push(`yt-dlp: ${e.message}`);
  }

  // 3. SaveTube cadangan
  try {
    return await downloadSaveTubeFallback(youtubeUrl);
  } catch (e) {
    errors.push(`SaveTube: ${e.message}`);
  }

  throw new Error(`Semua engine audio gagal:\n${errors.slice(0, 4).join("\n")}`);
}

const fmtTime = (sec) => {
  const s = Math.max(0, Math.floor(sec));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
};

const toDataUri = (buf) => {
  if (!buf || buf.length < 4) return "";
  if (buf[0] === 0x89 && buf[1] === 0x50) return `data:image/png;base64,${buf.toString("base64")}`;
  return `data:image/jpeg;base64,${buf.toString("base64")}`;
};

async function fetchThumb(url) {
  try {
    const { data } = await axios.get(url, { responseType: "arraybuffer", timeout: 10000 });
    const raw = Buffer.from(data);
    return await sharp(raw).resize(300, 300, { fit: "cover" }).jpeg({ quality: 75 }).toBuffer();
  } catch {
    return null;
  }
}

function encodeOpusFromFile(inPath, outPath, bitrate, maxDuration) {
  return new Promise((resolve, reject) => {
    const args = [
      "-y",
      "-hide_banner",
      "-loglevel", "error",
      "-i", inPath,
      "-t", String(maxDuration),
      "-vn",
      "-ac", "1",
      "-ar", "24000",
      "-c:a", "libopus",
      "-b:a", bitrate,
      "-vbr", "on",
      "-application", "audio",
      "-frame_duration", "40",
      "-compression_level", "5",
      outPath,
    ];

    const ff = spawn(FFMPEG_BIN, args, { windowsHide: true });
    let stderr = "";
    ff.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
      if (stderr.length > 2000) stderr = stderr.slice(-2000);
    });
    ff.on("error", reject);
    ff.on("close", async (code) => {
      if (code !== 0) {
        await fs.unlink(outPath).catch(() => {});
        return reject(new Error(`FFmpeg opus error (code ${code}): ${stderr.slice(-200)}`));
      }
      try {
        const outBuf = await fs.readFile(outPath);
        await fs.unlink(outPath).catch(() => {});
        resolve(outBuf);
      } catch (e) {
        reject(e);
      }
    });
  });
}

function pickOptimalBitrates(totalDurationSec) {
  const maxDuration = Math.min(270, Math.max(30, Number(totalDurationSec) || 180));
  // Hitung bitrate maksimal aman agar base64 muat di MAX_AUDIO_B64 dalam 1x pass FFmpeg
  const safeMaxBytes = Math.floor(MAX_AUDIO_B64 * 0.72);
  const estKbps = Math.floor((safeMaxBytes * 8) / (maxDuration * 1000));
  const startIdx = OPUS_FALLBACKS.findIndex((b) => parseInt(b, 10) <= estKbps);
  return {
    maxDuration,
    candidates: startIdx >= 0 ? OPUS_FALLBACKS.slice(startIdx) : [OPUS_FALLBACKS[OPUS_FALLBACKS.length - 1]],
  };
}

export async function compressOpusSmart(inputBuffer, totalDurationSec = 0) {
  const tmpDir = DATA_PATHS.tmpDir;
  fsSync.mkdirSync(tmpDir, { recursive: true });
  const tag = `${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
  const inPath = path.join(tmpDir, `iplay_in_${tag}.tmp`);
  const outPath = path.join(tmpDir, `iplay_out_${tag}.webm`);

  const { maxDuration, candidates } = pickOptimalBitrates(totalDurationSec);
  await fs.writeFile(inPath, inputBuffer);

  try {
    let audioDataUri = "";
    let usedBitrate = candidates[0];
    for (const br of candidates) {
      const compressed = await encodeOpusFromFile(inPath, outPath, br, maxDuration);
      usedBitrate = br;
      audioDataUri = `data:${OPUS_MIME};base64,${compressed.toString("base64")}`;
      if (audioDataUri.length <= MAX_AUDIO_B64) {
        return { audioDataUri, usedBitrate };
      }
    }
    return { audioDataUri, usedBitrate };
  } finally {
    await fs.unlink(inPath).catch(() => {});
    await fs.unlink(outPath).catch(() => {});
  }
}

export async function compressOpusJernih(inputBuffer, bitrate = OPUS_BITRATE, totalDurationSec = 0) {
  const tmpDir = DATA_PATHS.tmpDir;
  fsSync.mkdirSync(tmpDir, { recursive: true });
  const tag = `${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
  const inPath = path.join(tmpDir, `iplay_in_${tag}.tmp`);
  const outPath = path.join(tmpDir, `iplay_out_${tag}.webm`);
  const maxDuration = Math.min(270, totalDurationSec || 180);
  await fs.writeFile(inPath, inputBuffer);
  try {
    return await encodeOpusFromFile(inPath, outPath, bitrate, maxDuration);
  } finally {
    await fs.unlink(inPath).catch(() => {});
    await fs.unlink(outPath).catch(() => {});
  }
}

async function sendRichHtml(sock, jid, html) {
  const payload = {
    __typename: "GenAIUnifiedResponse",
    response_id: crypto.randomUUID(),
    sections: [
      {
        __typename: "GenAIUnifiedResponseSection",
        view_model: {
          __typename: "GenAISingleLayoutViewModel",
          primitive: { __typename: "FOAHtmlPrimitiveDemoDONOTUSE", payload: String(html).trim() },
        },
      },
    ],
  };

  const msg = generateWAMessageFromContent(
    jid,
    {
      botForwardedMessage: {
        message: {
          richResponseMessage: {
            messageType: 1,
            unifiedResponse: { data: Buffer.from(JSON.stringify(payload)).toString("base64") },
            contextInfo: { isForwarded: true, forwardOrigin: 4 },
          },
        },
      },
    },
    {}
  );

  return sock.relayMessage(jid, msg.message, { messageId: msg.key.id });
}

async function searchYouTube(q) {
  const search = await yts(q);
  if (!search?.videos?.length) return [];
  return search.videos.slice(0, 10).map((v) => ({
    url: v.url,
    title: v.title,
    duration: v.timestamp,
    duration_seconds: v.duration?.seconds || v.seconds || 180,
    thumbnail: v.thumbnail,
    views: v.views,
    author: { name: v.author?.name || "YouTube" },
  }));
}

const escHtml = (s = "") =>
  String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");

async function accentFrom(buf) {
  try {
    if (!buf) return "30,215,96";
    const { data } = await sharp(buf).resize(10, 10, { fit: "cover" }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    let r = 0;
    let g = 0;
    let b = 0;
    let wsum = 0;
    for (let i = 0; i + 2 < data.length; i += 3) {
      const mx = Math.max(data[i], data[i + 1], data[i + 2]);
      const mn = Math.min(data[i], data[i + 1], data[i + 2]);
      const w = mx - mn + 8;
      r += data[i] * w;
      g += data[i + 1] * w;
      b += data[i + 2] * w;
      wsum += w;
    }
    r /= wsum;
    g /= wsum;
    b /= wsum;
    const mx = Math.max(r, g, b) || 1;
    const k = mx < 150 ? 150 / mx : 1;
    const cl = (v) => Math.max(0, Math.min(255, Math.round(v * k)));
    return `${cl(r)},${cl(g)},${cl(b)}`;
  } catch {
    return "30,215,96";
  }
}

export function buildPlayerHtml(
  track,
  { thumb = "", audioDataUri = "", totalSec = 0, accent = "30,215,96", info = {}, bitrate = OPUS_BITRATE } = {}
) {
  const total = totalSec || 180;
  const coverHtml = thumb
    ? `<img class="cover" id="cover" src="${thumb}">`
    : `<div class="cover ph"><svg viewBox="0 0 24 24"><path d="M12 3v10.55A4 4 0 1 0 14 17V7h4V3h-6z"/></svg></div>`;
  const audioHtml = audioDataUri ? `<audio id="audio-src" src="${audioDataUri}" style="display:none"></audio>` : "";

  return `
<style>
*{box-sizing:border-box;margin:0;padding:0;font-family:-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;-webkit-tap-highlight-color:transparent;user-select:none;-webkit-user-select:none}
:root{--rgb:${accent};--ac:rgb(${accent})}
body{background:transparent;display:flex;justify-content:center;width:100%;color:#1b1c20}
.pl{position:relative;width:100%;max-width:400px;border-radius:30px;padding:16px 16px 14px;background:linear-gradient(180deg,#f8f8fa 0%,#e3e4e8 50%,#cdced3 100%);border:1px solid #b4b5ba;box-shadow:0 14px 34px rgba(0,0,0,.55),inset 0 1px 0 #fff;overflow:hidden}
.scr{position:relative;border-radius:14px;background:#0f1216;padding:6px;box-shadow:inset 0 2px 6px rgba(0,0,0,.7),0 1px 0 #fff,0 0 0 1px #9b9ca2,0 5px 12px rgba(0,0,0,.18)}
.lcd{position:relative;border-radius:8px;overflow:hidden;background:linear-gradient(180deg,#f1f5f7 0%,#d1dce3 100%);color:#10161a;box-shadow:inset 0 0 0 1px rgba(0,0,0,.25)}
.lcd:after{content:"";position:absolute;left:0;right:0;top:0;height:40%;background:linear-gradient(180deg,rgba(255,255,255,.35),rgba(255,255,255,0));pointer-events:none}
.hd{display:flex;align-items:center;gap:7px;height:27px;padding:0 10px;background:linear-gradient(180deg,rgba(var(--rgb),1),rgba(var(--rgb),.62));color:#fff;font-size:12px;font-weight:800;letter-spacing:.3px;text-shadow:0 1px 1px rgba(0,0,0,.45);border-bottom:1px solid rgba(0,0,0,.3);position:relative;z-index:2}
.hd svg.pi{width:11px;height:11px;fill:#fff;flex:none;filter:drop-shadow(0 1px 1px rgba(0,0,0,.4))}
.hd .t{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.hd .bd{font-size:9.5px;letter-spacing:.8px;flex:none}
.bat{width:19px;height:10px;border:1.5px solid #fff;border-radius:2px;position:relative;flex:none;margin-right:3px;box-shadow:0 1px 1px rgba(0,0,0,.35)}
.bat:before{content:"";position:absolute;left:1.5px;top:1.5px;bottom:1.5px;width:70%;background:#fff;border-radius:1px}
.bat:after{content:"";position:absolute;right:-4px;top:2px;width:2px;height:4px;background:#fff;border-radius:0 1px 1px 0}
.eq{display:flex;align-items:center;justify-content:space-between;width:16px;height:12px;flex:none}
.eq i{display:block;width:3px;height:12px;border-radius:2px;background:#fff;transform:scaleY(.3)}
.eq i:nth-child(1){transform:scaleY(.5)}.eq i:nth-child(2){transform:scaleY(.9)}.eq i:nth-child(3){transform:scaleY(.6)}.eq i:nth-child(4){transform:scaleY(.35)}
.on .eq i{animation:eqb .9s ease-in-out infinite alternate}
.on .eq i:nth-child(2){animation-duration:.7s;animation-delay:.1s}.on .eq i:nth-child(3){animation-duration:1.1s;animation-delay:.2s}.on .eq i:nth-child(4){animation-duration:.8s;animation-delay:.3s}
@keyframes eqb{from{transform:scaleY(.2)}to{transform:scaleY(1)}}
.stage{position:relative;width:170px;height:126px;margin:14px auto 0}
.disc{position:absolute;left:44px;top:3px;width:120px;height:120px;border-radius:50%;background:repeating-radial-gradient(circle at 50% 50%,#101312 0,#101312 2px,#1c211e 3px,#101312 4px);box-shadow:0 6px 14px rgba(0,0,0,.5);transition:transform .8s cubic-bezier(.3,.8,.3,1)}
.disc:after{content:"";position:absolute;left:50%;top:50%;width:32%;height:32%;border-radius:50%;transform:translate(-50%,-50%);background:rgba(var(--rgb),.95);box-shadow:0 0 0 4px #0b0e0d}
.on .disc{transform:translateX(0)}
.disc .sp{position:absolute;inset:0;border-radius:50%}
.on .disc .sp{animation:spin 6s linear infinite}
@keyframes spin{to{transform:rotate(360deg)}}
.disc .sp:before{content:"";position:absolute;inset:0;border-radius:50%;background:conic-gradient(from 0deg,rgba(255,255,255,0),rgba(255,255,255,.12) 10%,rgba(255,255,255,0) 22%,rgba(255,255,255,0) 50%,rgba(255,255,255,.09) 60%,rgba(255,255,255,0) 72%)}
.cw{position:absolute;left:0;top:3px;width:120px;height:120px;overflow:hidden;border-radius:10px;box-shadow:0 8px 18px rgba(0,0,0,.5),0 0 0 1px rgba(0,0,0,.4);cursor:pointer;transition:transform .8s cubic-bezier(.3,.8,.3,1)}
.on .cw{transform:translateX(-6px)}
.cover{width:100%;height:100%;object-fit:cover;display:block;background:#1d2622}
.cover.ph{display:flex;align-items:center;justify-content:center}.cover.ph svg{width:52px;height:52px;fill:rgba(var(--rgb),.9)}
.cover.tap{animation:ctap .42s ease}
@keyframes ctap{0%{transform:scale(1)}40%{transform:scale(.9)}100%{transform:scale(1)}}
.rip{position:absolute;left:50%;top:50%;width:56px;height:56px;margin:-28px;border-radius:50%;background:rgba(255,255,255,.45);pointer-events:none;animation:rip .6s ease-out forwards}
@keyframes rip{from{transform:scale(.3);opacity:.9}to{transform:scale(3);opacity:0}}
.cg{position:absolute;left:50%;top:50%;width:56px;height:56px;margin:-28px;border-radius:50%;background:rgba(8,12,10,.62);display:flex;align-items:center;justify-content:center;pointer-events:none;animation:cgp .7s ease forwards}
.cg svg{width:26px;height:26px;fill:#fff}
@keyframes cgp{0%{transform:scale(.6);opacity:0}25%{transform:scale(1.08);opacity:1}100%{transform:scale(1);opacity:0}}
.tt{padding:12px 14px 0;text-align:center;position:relative;z-index:2}
.mq{overflow:hidden;white-space:nowrap;-webkit-mask-image:linear-gradient(90deg,transparent,#000 5%,#000 95%,transparent);mask-image:linear-gradient(90deg,transparent,#000 5%,#000 95%,transparent)}
.mi{display:inline-block;white-space:nowrap}
.mi span{display:inline-block;font-size:18px;font-weight:800;line-height:1.3;padding-right:46px}
.mi span:first-child{padding-right:0}
.mq.go .mi span:first-child{padding-right:46px}
.mi span+span{display:none}
.mq.go .mi span+span{display:inline-block;padding-right:0}
.mq.go .mi{animation:mq var(--d,10s) linear infinite}
@keyframes mq{from{transform:translateX(0)}to{transform:translateX(-50%)}}
.ar{font-size:13px;font-weight:600;color:#3e4d57;margin-top:1px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.wv{position:relative;z-index:8;margin:10px 14px 0;height:40px;touch-action:none}
.wv canvas{width:100%;height:100%;display:block}
.tip{position:absolute;top:-28px;z-index:9;transform:translateX(-50%);background:#10161a;color:#fff;font-size:12px;font-weight:800;padding:3px 9px;border-radius:9px;display:none;white-space:nowrap;box-shadow:0 3px 10px rgba(0,0,0,.4)}
.tm{display:flex;justify-content:space-between;font-size:11.5px;font-weight:800;color:#33414b;padding:2px 14px 10px;font-variant-numeric:tabular-nums;position:relative;z-index:2}
.inf{position:absolute;left:6px;right:6px;top:6px;bottom:6px;z-index:20;border-radius:8px;overflow:hidden;background:linear-gradient(180deg,#f1f5f7,#d1dce3);display:none;flex-direction:column;color:#10161a;box-shadow:inset 0 0 0 1px rgba(0,0,0,.25)}
.inf.show{display:flex}
.inf .hd{justify-content:center}
.inf .rows{flex:1;display:flex;flex-direction:column;justify-content:space-evenly}
.rw{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:0 12px;flex:1;font-size:13px;border-bottom:1px solid rgba(0,0,0,.09)}
.rw:last-child{border-bottom:0}
.rw span:first-child{font-weight:600;color:#3e4d57;flex:none}
.rw span:last-child{font-weight:800;text-align:right;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.rw.sel{background:linear-gradient(180deg,rgba(var(--rgb),1),rgba(var(--rgb),.7));color:#fff;text-shadow:0 1px 1px rgba(0,0,0,.4)}
.rw.sel span:first-child{color:#fff}
.inf small{display:block;text-align:center;font-size:10.5px;font-weight:700;color:#5e626b;padding:5px 0 6px;letter-spacing:.3px}
.tools{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:14px;position:relative}
.heart,.rep,.fx,.tmr{height:36px;border-radius:18px;border:1px solid #adaeb4;background:linear-gradient(180deg,#ffffff,#d9dade);box-shadow:0 2px 4px rgba(0,0,0,.18),inset 0 1px 0 #fff;color:#3a3d44;display:flex;align-items:center;justify-content:center;padding:0;transition:transform .12s,background .2s,color .2s}
.heart,.rep{width:44px;flex:none}
.fx{width:54px;flex:none;font-size:12px;font-weight:900;letter-spacing:1px}
.tmr{flex:1;min-width:0;font-size:11px;font-weight:900;letter-spacing:.6px;white-space:nowrap}
.heart:active,.rep:active,.fx:active,.tmr:active{transform:scale(.93)}
.heart svg.hi{width:20px;height:20px;fill:none;stroke:#3a3d44;stroke-width:2;stroke-linejoin:round;stroke-linecap:round;transition:fill .2s,stroke .2s}
.heart{position:relative;overflow:visible}
.heart.on2{background:linear-gradient(180deg,rgba(var(--rgb),.35),rgba(var(--rgb),.15));border-color:rgba(var(--rgb),.9)}
.heart.on2 svg.hi{fill:var(--ac);stroke:var(--ac)}
.heart.pop:after{content:"";position:absolute;left:0;top:0;right:0;bottom:0;border-radius:18px;border:2px solid var(--ac);animation:hring .65s ease-out forwards;pointer-events:none}
@keyframes hring{from{transform:scale(.9);opacity:.9}to{transform:scale(1.8);opacity:0}}
.heart.pop svg.hi{animation:hpop .5s cubic-bezier(.2,1.6,.4,1)}
@keyframes hpop{0%{transform:scale(1)}35%{transform:scale(1.5)}70%{transform:scale(.88)}100%{transform:scale(1)}}
.heart .hb{position:absolute;left:50%;top:50%;width:9px;height:9px;margin:-4.5px;fill:var(--ac);stroke:none;pointer-events:none;animation:hbs .75s ease-out forwards}
@keyframes hbs{from{transform:translate(0,0) scale(.5);opacity:1}to{transform:translate(var(--dx),var(--dy)) scale(1.1);opacity:0}}
.rep svg{width:20px;height:20px;fill:currentColor}
.rep.act{background:var(--ac);color:#fff;border-color:transparent}
.rep.spin svg{animation:rspin .55s ease}
@keyframes rspin{from{transform:rotate(0)}to{transform:rotate(360deg)}}
.fx.act,.tmr.act{background:var(--ac);color:#fff;border-color:transparent}
.fxw{position:relative;flex:none}
.fxp{position:absolute;left:50%;bottom:calc(100% + 8px);transform:translateX(-50%);z-index:30;width:176px;background:#1b2026;border:1px solid rgba(var(--rgb),.6);border-radius:14px;padding:8px;display:none;flex-direction:column;gap:6px;box-shadow:0 10px 24px rgba(0,0,0,.5)}
.fxp.show{display:flex}
.fxp button{height:32px;border-radius:16px;border:1px solid rgba(255,255,255,.18);background:transparent;color:#e4eae6;font-size:11px;font-weight:800;letter-spacing:.8px;padding:0 14px;text-align:left}
.fxp button.act{background:var(--ac);color:#fff;border-color:var(--ac)}
.wheel{position:relative;width:min(272px,78%);aspect-ratio:1;margin:18px auto 0;border-radius:50%;background:radial-gradient(circle at 50% 30%,#ffffff 0%,#ececef 55%,#d2d3d8 100%);box-shadow:0 10px 22px rgba(0,0,0,.28),0 1px 0 #fff inset,0 -4px 8px rgba(0,0,0,.12) inset,0 0 0 1px rgba(0,0,0,.12)}
.wb{position:absolute;width:64px;height:48px;border:0;background:transparent;color:#6c6f78;font-size:12px;font-weight:900;letter-spacing:1.2px;display:flex;align-items:center;justify-content:center;flex-direction:column;border-radius:12px;padding:0;transition:transform .12s,color .2s}
.wb svg{width:24px;height:24px;fill:currentColor}
.wb b{font-size:9.5px;font-weight:900;letter-spacing:0;margin-top:-1px;color:#9a9da6}
#inb{left:calc(50% - 32px);top:6%}
#spd{left:calc(50% - 32px);bottom:6%}
#rw{left:3%;top:calc(50% - 24px)}
#ff{right:3%;top:calc(50% - 24px)}
.wb:active{transform:scale(.86)}
#spd.act,#inb.act{color:var(--ac)}
.cen{position:absolute;left:50%;top:50%;width:38%;aspect-ratio:1;transform:translate(-50%,-50%)}
.cen svg.rg{position:absolute;inset:0;width:100%;height:100%;transform:rotate(-90deg)}
.cbtn{position:absolute;left:9%;top:9%;right:9%;bottom:9%;border-radius:50%;border:0;background:radial-gradient(circle at 50% 30%,#fbfbfc,#c9cacf);box-shadow:0 2px 5px rgba(0,0,0,.3),inset 0 1px 0 #fff;display:flex;align-items:center;justify-content:center;padding:0;transition:transform .12s}
.cbtn:active{transform:scale(.93)}.cbtn:disabled{opacity:.55}
.cbtn svg{width:34%;height:34%;fill:#4a4d55}
.vol{display:flex;align-items:center;gap:10px;margin-top:18px;padding:0 4px}
.vol button{width:30px;height:30px;border:0;background:transparent;color:#555961;display:flex;align-items:center;justify-content:center;border-radius:50%;padding:0;flex:none}
.vol button svg{width:20px;height:20px;fill:currentColor}
.vol input{flex:1;min-width:0;-webkit-appearance:none;appearance:none;height:6px;border-radius:3px;outline:none;background:linear-gradient(90deg,var(--ac) var(--p,100%),rgba(0,0,0,.18) var(--p,100%));box-shadow:inset 0 1px 2px rgba(0,0,0,.25)}
.vol input::-webkit-slider-thumb{-webkit-appearance:none;width:18px;height:18px;border-radius:50%;background:radial-gradient(circle at 50% 30%,#fff,#cfd0d5);box-shadow:0 2px 5px rgba(0,0,0,.4)}
.br{display:block;text-align:center;margin-top:10px;font-size:10px;letter-spacing:4px;font-weight:800;color:#8c8f98}
</style>

<div class="pl" id="pl">
${audioHtml}
<div class="scr">
  <div class="lcd">
    <div class="hd"><svg class="pi" viewBox="0 0 24 24"><path d="M8 5.14v14l11-7-11-7z"/></svg><span class="t" id="st">Memuat audio...</span><div class="eq"><i></i><i></i><i></i><i></i></div><span class="bd">OPUS ${String(bitrate).toUpperCase()}</span><div class="bat"></div></div>
    <div class="stage" id="stage"><div class="disc"><div class="sp"></div></div><div class="cw" id="cw">${coverHtml}</div></div>
    <div class="tt"><div class="mq" id="mq"><div class="mi"><span id="mqs">${escHtml(track.title)}</span><span>${escHtml(track.title)}</span></div></div><div class="ar">${escHtml(track.artist)}</div></div>
    <div class="wv" id="wv"><div class="tip" id="tip">0:00</div><canvas id="cv"></canvas></div>
    <div class="tm"><span id="ct">00:00</span><span id="td">${fmtTime(total)}</span></div>
  </div>
  <div class="inf" id="inf"><div class="hd"><span class="t" style="text-align:center">Info Lagu</span></div>
    <div class="rows">
      <div class="rw sel"><span>Judul</span><span>${escHtml(track.title)}</span></div>
      <div class="rw"><span>Artis</span><span>${escHtml(track.artist)}</span></div>
      <div class="rw"><span>Durasi</span><span>${fmtTime(total)}</span></div>
      <div class="rw"><span>Dilihat</span><span>${escHtml(String(info.views ?? "-"))}</span></div>
      <div class="rw"><span>Audio</span><span>Opus ${bitrate} mono 24 kHz</span></div>
      <div class="rw"><span>Sumber</span><span>YouTube</span></div>
    </div>
    <small>Ketuk untuk menutup</small></div>
</div>
<div class="tools">
  <button class="ib heart" id="ht"><svg class="hi" viewBox="0 0 24 24"><path d="M12 20.8l-1.2-1.1C5.8 15.2 2.8 12.5 2.8 9c0-2.8 2.2-5 5-5 1.6 0 3.1.7 4.2 1.9C13.1 4.7 14.6 4 16.2 4c2.8 0 5 2.2 5 5 0 3.5-3 6.2-8 10.7L12 20.8z"/></svg></button>
  <button class="ib rep" id="rp"><svg viewBox="0 0 24 24"><path d="M7 7h10v3l4-4-4-4v3H5v6h2V7zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2v4z"/></svg></button>
  <div class="fxw"><button class="fx" id="fx">FX</button><div class="fxp" id="fxp"><button id="f1">BASS BOOST</button><button id="f2">SUARA JERNIH</button><button id="f3">8D SPASIAL</button></div></div>
  <button class="tmr" id="tmr">TIMER TIDUR</button>
</div>
<div class="wheel">
  <button class="wb" id="inb">INFO</button>
  <button class="wb" id="rw"><svg viewBox="0 0 24 24"><path d="M12.5 8c-2.65 0-5.05.99-6.9 2.6L2 7v9h9l-3.62-3.62c1.39-1.2 3.16-1.88 5.12-1.88 3.54 0 6.55 2.31 7.6 5.5l2.37-.78C21.08 11.03 17.15 8 12.5 8z"/></svg><b>10</b></button>
  <button class="wb" id="ff"><svg viewBox="0 0 24 24"><path d="M11.5 8c2.65 0 5.05.99 6.9 2.6L22 7v9h-9l3.62-3.62c-1.39-1.2-3.16-1.88-5.12-1.88-3.54 0-6.55 2.31-7.6 5.5l-2.37-.78C2.92 11.03 6.85 8 11.5 8z"/></svg><b>10</b></button>
  <button class="wb" id="spd">1x</button>
  <div class="cen"><svg class="rg" viewBox="0 0 74 74"><circle cx="37" cy="37" r="34" fill="none" stroke="rgba(0,0,0,.12)" stroke-width="3"/><circle id="ring" cx="37" cy="37" r="34" fill="none" stroke="var(--ac)" stroke-width="3" stroke-linecap="round" stroke-dasharray="213.6" stroke-dashoffset="213.6"/></svg>
    <button class="cbtn" id="pp" disabled><svg id="ip" viewBox="0 0 24 24"><path d="M8 5.14v14l11-7-11-7z"/></svg><svg id="ia" viewBox="0 0 24 24" style="display:none"><path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/></svg></button></div>
</div>
<div class="vol"><button id="mu"><svg id="iv" viewBox="0 0 24 24"><path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3A4.5 4.5 0 0 0 14 8v8a4.5 4.5 0 0 0 2.5-4z"/></svg></button><input id="vl" type="range" min="0" max="100" value="100"></div>
<span class="br">iPLAY</span>
</div>

<script>
(function(){
  var TOTAL=${total};
  var $=function(i){return document.getElementById(i)};
  var pl=$('pl'),elSrc=$('audio-src'),pp=$('pp'),st=$('st'),cv=$('cv'),g=cv.getContext('2d');
  var ctx=null,buf=null,src=null,nodes={},playing=false,baseOff=0,startedAt=0,rate=1,loop=false,peaks=null,dragging=false,dragT=0,vol=1,muted=false,sleepAt=0,sleepIdx=0,fx={bass:false,treb:false,s8d:false};
  var dpr=Math.min(2,window.devicePixelRatio||1),BARS=46;
  function fmt(s){s=Math.max(0,Math.floor(s));var m=Math.floor(s/60),r=s%60;return(m<10?'0':'')+m+':'+(r<10?'0':'')+r}
  function dur(){return buf?buf.duration:TOTAL}
  function pos(){if(!buf)return 0;if(!playing)return baseOff;var p=baseOff+(ctx.currentTime-startedAt)*rate;if(loop)p=p%buf.duration;return Math.min(p,buf.duration)}
  function dataUriToBuf(uri){var b=atob(uri.split(',')[1]),n=b.length,u=new Uint8Array(n);for(var i=0;i<n;i++)u[i]=b.charCodeAt(i);return u.buffer}
  function mkCtx(){if(ctx)return ctx;var C=window.AudioContext||window.webkitAudioContext;if(!C)return null;ctx=new C();
    nodes.bass=ctx.createBiquadFilter();nodes.bass.type='lowshelf';nodes.bass.frequency.value=140;nodes.bass.gain.value=0;
    nodes.treb=ctx.createBiquadFilter();nodes.treb.type='highshelf';nodes.treb.frequency.value=5500;nodes.treb.gain.value=0;
    nodes.gain=ctx.createGain();nodes.gain.gain.value=vol;
    nodes.pan=ctx.createStereoPanner?ctx.createStereoPanner():null;
    nodes.bass.connect(nodes.treb);if(nodes.pan){nodes.treb.connect(nodes.pan);nodes.pan.connect(nodes.gain)}else nodes.treb.connect(nodes.gain);nodes.gain.connect(ctx.destination);return ctx}
  function makePeaks(b){var d=b.getChannelData(0),n=d.length,seg=Math.floor(n/BARS),out=[],mx=0,i,j;for(i=0;i<BARS;i++){var s=0,c=0;for(j=i*seg;j<(i+1)*seg;j+=Math.max(1,seg>>7)){s+=d[j]*d[j];c++}var v=Math.sqrt(s/Math.max(1,c));out.push(v);if(v>mx)mx=v}
    for(i=0;i<BARS;i++)out[i]=.14+.86*Math.pow(out[i]/(mx||1),.7);return out}
  function fake(){var o=[],i;for(i=0;i<BARS;i++)o.push(.25+.55*Math.abs(Math.sin(i*.63)*Math.cos(i*.21)));return o}
  peaks=fake();
  function setUI(){pl.className='pl'+(playing?' on':'')+(pl.className.indexOf('mini')>-1?' mini':'');
    $('ip').style.display=playing?'none':'block';$('ia').style.display=playing?'block':'none';
    st.textContent=!buf?'Memuat audio...':(playing?'Memutar sekarang':'Dijeda')}
  function start(off){if(!ctx||!buf)return;if(ctx.state==='suspended'){try{ctx.resume()}catch(e){}}
    stop();src=ctx.createBufferSource();src.buffer=buf;src.playbackRate.value=rate;src.loop=loop;src.connect(nodes.bass);
    off=Math.max(0,Math.min(off,buf.duration-.05));src.onended=function(){if(src===this&&playing&&!loop&&pos()>=buf.duration-.3){playing=false;baseOff=0;setUI()}};
    src.start(0,off);baseOff=off;startedAt=ctx.currentTime;playing=true;setUI()}
  function stop(){if(src){try{src.onended=null;src.stop()}catch(e){}src=null}}
  function pause(){if(!playing)return;baseOff=pos();stop();playing=false;setUI()}
  function seek(t){t=Math.max(0,Math.min(dur()-.05,t));if(playing)start(t);else baseOff=t}
  if(elSrc){var c0=mkCtx();if(c0){try{c0.decodeAudioData(dataUriToBuf(elSrc.src),function(b){buf=b;peaks=makePeaks(b);$('td').textContent=fmt(b.duration);pp.disabled=false;setUI()},function(){st.textContent='Audio gagal dimuat'})}catch(e){st.textContent='Audio gagal dimuat'}}}else{st.textContent='Audio tidak tersedia'}
  pp.onclick=function(){if(!buf)return;if(playing)pause();else{if(baseOff>=buf.duration-.3)baseOff=0;start(baseOff)}};
  $('rw').onclick=function(){seek(pos()-10)};$('ff').onclick=function(){seek(pos()+10)};
  var SP=[1,1.25,1.5,.75];var si=0;$('spd').onclick=function(){si=(si+1)%SP.length;rate=SP[si];this.textContent=(rate===1?'1':String(rate).replace(/^0/,''))+'x';this.className='wb'+(rate!==1?' act':'');if(playing)start(pos())};
  var ft=0;function flash(m){st.textContent=m;clearTimeout(ft);ft=setTimeout(setUI,1700)}
  $('rp').onclick=function(){loop=!loop;this.classList.toggle('act',loop);this.classList.remove('spin');void this.offsetWidth;this.classList.add('spin');if(src)src.loop=loop;flash(loop?'Ulangi lagu: aktif':'Ulangi lagu: mati')};
  var NS='http://www.w3.org/2000/svg',HP='M12 20.8l-1.2-1.1C5.8 15.2 2.8 12.5 2.8 9c0-2.8 2.2-5 5-5 1.6 0 3.1.7 4.2 1.9C13.1 4.7 14.6 4 16.2 4c2.8 0 5 2.2 5 5 0 3.5-3 6.2-8 10.7L12 20.8z';
  var PLAYG='<svg viewBox="0 0 24 24"><path d="M8 5.14v14l11-7-11-7z"/></svg>',PAUSEG='<svg viewBox="0 0 24 24"><path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/></svg>';
  $('cw').onclick=function(){if(!buf)return;var box=this,cv0=box.querySelector('.cover');
    cv0.classList.remove('tap');void cv0.offsetWidth;cv0.classList.add('tap');
    var r=document.createElement('div');r.className='rip';box.appendChild(r);
    pp.onclick();
    var gl=document.createElement('div');gl.className='cg';gl.innerHTML=playing?PLAYG:PAUSEG;box.appendChild(gl);
    setTimeout(function(){if(r.parentNode)r.parentNode.removeChild(r);if(gl.parentNode)gl.parentNode.removeChild(gl)},750)};
  $('ht').onclick=function(){var btn=this,on=btn.classList.toggle('on2');btn.classList.remove('pop');void btn.offsetWidth;btn.classList.add('pop');
    if(on){for(var i=0;i<7;i++){(function(i){var h=document.createElementNS(NS,'svg');h.setAttribute('viewBox','0 0 24 24');h.setAttribute('class','hb');var pa=document.createElementNS(NS,'path');pa.setAttribute('d',HP);h.appendChild(pa);var a=i/7*6.283;h.style.setProperty('--dx',Math.round(Math.cos(a)*28)+'px');h.style.setProperty('--dy',Math.round(Math.sin(a)*28)+'px');btn.appendChild(h);setTimeout(function(){if(h.parentNode)h.parentNode.removeChild(h)},800)})(i)}}
    flash(on?'Ditambahkan ke favorit':'Dihapus dari favorit')};
  function applyVol(){var v=muted?0:vol;if(nodes.gain)nodes.gain.gain.value=v;var p=Math.round(v*100);$('vl').style.setProperty('--p',p+'%');$('iv').innerHTML=v===0?'<path d="M16.5 12A4.5 4.5 0 0 0 14 8v2.2l2.4 2.4c.1-.2.1-.4.1-.6zM19 12c0 .9-.2 1.8-.5 2.6l1.5 1.5A9 9 0 0 0 21 12c0-4.3-3-7.9-7-8.8v2.1c2.9.9 5 3.5 5 6.7zM4.3 3 3 4.3 7.7 9H3v6h4l5 5v-6.7l4.2 4.2c-.7.5-1.4.9-2.2 1.1v2.1a9 9 0 0 0 3.7-1.8l2 2 1.3-1.3L4.3 3zM12 4 9.9 6.1 12 8.2V4z"/>':'<path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3A4.5 4.5 0 0 0 14 8v8a4.5 4.5 0 0 0 2.5-4z"/>'}
  $('vl').oninput=function(){vol=this.value/100;muted=false;applyVol()};$('mu').onclick=function(){muted=!muted;applyVol()};applyVol();
  $('fx').onclick=function(){var p=$('fxp');var s=p.className.indexOf('show')>-1;p.className='fxp'+(s?'':' show');this.className='fx'+(s?'':' act')};
  function fxSet(){if(!ctx)return;nodes.bass.gain.value=fx.bass?9:0;nodes.treb.gain.value=fx.treb?6:0;if(nodes.pan&&!fx.s8d)nodes.pan.pan.value=0}
  function tg(id,k){$(id).onclick=function(){fx[k]=!fx[k];this.className=fx[k]?'act':'';fxSet()}}tg('f1','bass');tg('f2','treb');tg('f3','s8d');
  var TM=[0,5,10,15,30],lastTl='';
  function tmrLabel(){var t='TIMER TIDUR';if(sleepAt){t='TIDUR '+fmt(Math.max(0,(sleepAt-Date.now())/1000))}if(t!==lastTl){lastTl=t;$('tmr').textContent=t}$('tmr').className='tmr'+(sleepAt?' act':'')}
  $('tmr').onclick=function(){sleepIdx=(sleepIdx+1)%TM.length;sleepAt=TM[sleepIdx]?Date.now()+TM[sleepIdx]*60000:0;tmrLabel();flash(TM[sleepIdx]?('Musik berhenti otomatis dalam '+TM[sleepIdx]+' menit'):'Timer tidur dimatikan')};
  $('inb').onclick=function(){$('inf').className='inf show'};$('inf').onclick=function(){this.className='inf'};
  function sizeCv(){var w=cv.clientWidth,h=cv.clientHeight;if(cv.width!==w*dpr){cv.width=w*dpr;cv.height=h*dpr}}
  var sv=0;
  function draw(){sizeCv();var w=cv.width,h=cv.height,bw=w/BARS,gap=bw*.38,p=sv,i;g.clearRect(0,0,w,h);
    for(i=0;i<BARS;i++){var bh=Math.max(4*dpr,peaks[i]*h*.92),x=i*bw+gap/2,y=(h-bh)/2,on=(i+.5)/BARS<=p;g.fillStyle=on?'rgb(${accent})':'rgba(16,22,26,.24)';
      g.beginPath();var r=Math.min(bw-gap,6*dpr)/2;g.moveTo(x+r,y);g.arcTo(x+bw-gap,y,x+bw-gap,y+bh,r);g.arcTo(x+bw-gap,y+bh,x,y+bh,r);g.arcTo(x,y+bh,x,y,r);g.arcTo(x,y,x+bw-gap,y,r);g.closePath();g.fill()}
    g.fillStyle='#10161a';g.fillRect(Math.max(0,Math.min(w-2*dpr,p*w-dpr)),0,2*dpr,h)}
  function tPos(e){var r=cv.getBoundingClientRect();return Math.max(0,Math.min(1,(e.clientX-r.left)/r.width))*dur()}
  var wv=$('wv'),tip=$('tip');
  wv.addEventListener('pointerdown',function(e){dragging=true;try{wv.setPointerCapture(e.pointerId)}catch(x){}dragT=tPos(e);tip.style.display='block'});
  wv.addEventListener('pointermove',function(e){if(!dragging)return;dragT=tPos(e);tip.textContent=fmt(dragT);tip.style.left=(dragT/dur()*100)+'%'});
  function endDrag(){if(!dragging)return;dragging=false;tip.style.display='none';seek(dragT)}
  wv.addEventListener('pointerup',endDrag);wv.addEventListener('pointercancel',endDrag);
  function chkMq(){var m=$('mq'),s=$('mqs');m.className='mq';if(s.offsetWidth-46>m.clientWidth+2){m.style.setProperty('--d',Math.max(7,s.offsetWidth/42)+'s');m.className='mq go'}}
  setTimeout(chkMq,150);
  var circ=213.6;
  var lt=performance.now(),svInit=true;
  function smooth(){var now=performance.now(),dt=Math.min(.1,(now-lt)/1000);lt=now;var d=dur()||1,tg=Math.max(0,Math.min(1,(dragging?dragT:pos())/d));
    if(svInit){sv=tg;svInit=false;return}
    sv+=(tg-sv)*(1-Math.exp(-dt*(dragging?35:8)));if(Math.abs(tg-sv)<.0004)sv=tg}
  function tick(){var p=pos(),d=dur();if(!dragging){$('ct').textContent=fmt(p)}else{$('ct').textContent=fmt(dragT)}
    smooth();
    $('ring').style.strokeDashoffset=String(circ*(1-sv));
    if(fx.s8d&&nodes.pan&&ctx)nodes.pan.pan.value=Math.sin(ctx.currentTime*.9)*.9;
    tmrLabel();if(sleepAt&&Date.now()>=sleepAt){sleepAt=0;sleepIdx=0;tmrLabel();flash('Timer tidur selesai, musik dihentikan');if(playing){if(nodes.gain){nodes.gain.gain.setTargetAtTime(0,ctx.currentTime,.4)}setTimeout(function(){pause();applyVol()},1500)}}
    draw();requestAnimationFrame(tick)}
  tick();setUI();
})();
</script>`;
}

const iplay = {
  cmd: ["iplay", "ipod"],
  category: "downloader",
  desc: "Putar lagu YouTube dalam tampilan interaktif iPod Classic (Rich HTML)",
  exec: async (m, { sock, query, text, command }) => {
    const pfx = m.prefix ?? ".";
    const q = (query || text || m.quoted?.text || m.quoted?.caption || "").trim();

    const react = async (emoji) => {
      try {
        await sock.sendMessage(m.from, { react: { text: emoji, key: m.key } });
      } catch {}
    };

    if (!q) {
      return m.reply(
        res.format(
          pfx,
          `${command || "iplay"} <judul lagu>`,
          ["asmalibrasi", "nina feast"],
          "Memutar lagu YouTube di dalam player interaktif bergaya iPod Classic (Rich HTML).",
          "iPod Music Player"
        )
      );
    }

    await react("⏳");

    try {
      const videos = await searchYouTube(q);
      if (!videos.length) throw new Error("Lagu tidak ditemukan di YouTube.");

      const video = videos[0];
      const videoId = extractVideoId(video.url) || video.url;
      const durationSec = video.duration_seconds || 180;
      const cleanTitle = (video.title || "Music")
        .replace(/\(Official.*?\)|\[Official.*?\]|\(Lyric.*?\)|\[Lyric.*?\]/gi, "")
        .trim();
      const cleanArtist = (video.author?.name || "YouTube").replace(/VEVO|Topic/gi, "").trim();

      // Cek cache memori dulu (instan < 1 detik untuk lagu yang sudah pernah diputar)
      const cached = getCachedTrack(videoId);
      if (cached) {
        const html = buildPlayerHtml(
          { title: cached.cleanTitle, artist: cached.cleanArtist },
          {
            thumb: cached.thumbDataUri,
            audioDataUri: cached.audioDataUri,
            totalSec: cached.durationSec,
            accent: cached.accent,
            info: { views: video.views },
            bitrate: cached.usedBitrate,
          }
        );
        await react("▶️");
        await sendRichHtml(sock, m.from, html);
        await react("✅");
        return;
      }

      // Jalankan unduh audio, unduh thumbnail, & kirim kartu preview secara PARALEL
      const audioPromise = resolveAudioBuffer(video.url);
      const thumbPromise = fetchThumb(video.thumbnail).then(async (thumbBuf) => {
        const shortTitle = String(video.title || "").replace(/\s+/g, " ").trim().slice(0, 70);
        const accentPromise = accentFrom(thumbBuf);
        // Kirim kartu pratinjau non-blocking agar tidak menghambat proses audio
        (async () => {
          try {
            let jt = thumbBuf;
            if (jt && jt.length > 30000) {
              jt = await sharp(jt).resize(260, 260, { fit: "cover" }).jpeg({ quality: 60 }).toBuffer().catch(() => jt);
            }
            await sock.sendMessage(
              m.from,
              {
                location: {
                  degreesLatitude: 0,
                  degreesLongitude: 0,
                  name: shortTitle,
                  address: `${video.author?.name || "YouTube"} • ${video.duration || "-"} • Sedang menyiapkan player...`,
                  ...(jt ? { jpegThumbnail: jt } : {}),
                },
              },
              { quoted: m }
            );
          } catch {}
        })();
        return { thumbBuf, accent: await accentPromise };
      });

      await react("⏬");
      const [rawAudio, { thumbBuf: thumb, accent }] = await Promise.all([audioPromise, thumbPromise]);

      const { audioDataUri, usedBitrate } = await compressOpusSmart(rawAudio, durationSec);

      if (!audioDataUri || audioDataUri.length > MAX_AUDIO_B64) {
        throw new Error("Durasi lagu terlalu panjang untuk disematkan ke dalam Rich HTML player.");
      }

      const thumbDataUri = toDataUri(thumb);
      setCachedTrack(videoId, {
        audioDataUri,
        usedBitrate,
        thumbDataUri,
        accent,
        cleanTitle,
        cleanArtist,
        durationSec,
      });

      const html = buildPlayerHtml(
        { title: cleanTitle, artist: cleanArtist },
        {
          thumb: thumbDataUri,
          audioDataUri,
          totalSec: durationSec,
          accent,
          info: { views: video.views },
          bitrate: usedBitrate,
        }
      );

      await react("▶️");
      await sendRichHtml(sock, m.from, html);
      await react("✅");
    } catch (err) {
      console.error("[IPLAY_ERR]", err);
      await react("❌");
      return m.reply(res.error(`Gagal memproses iPod Player: ${err.message || err}`));
    }
  },
};

export default iplay;

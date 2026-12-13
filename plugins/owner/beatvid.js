import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { downloadMediaMessage } from "baileys";
import yts from "yt-search";
import { albumCache, getAlbumMessages } from "../../src/helper.js";
import {
  BV_MAX_DURATION,
  BV_MIN_DURATION,
  BV_STYLES,
  BV_STYLE_ALIASES,
  renderBeatVid,
  resolveBeatStyle,
} from "../../src/lib/beatvid.js";
import { clamp, grab, lookupTrack, runFfmpeg, videoInfo } from "../../src/lib/postermusic/shared.js";
import { OmDownloader } from "../../src/omdown.js";
import DATA_PATHS from "../../src/paths.js";
import { res } from "../../src/response.js";
import { ytDlpDownload } from "../../src/scrape/ytdlp.js";
import ytMusic from "../../src/scrape/ytmusic.js";

const omDownloader = new OmDownloader();
const MAX_PHOTOS = 10;
const MAX_AUDIO_BYTES = 25 * 1024 * 1024;
const activeLocks = new Set();

function parseTimeSec(raw) {
  if (!raw) return null;
  const s = String(raw).trim();
  const mmss = s.match(/^(\d{1,2}):(\d{2})$/);
  if (mmss) return Number(mmss[1]) * 60 + Number(mmss[2]);
  const n = Number(s.replace(/[^\d.]/g, ""));
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export function parseBeatVidInput(rawText) {
  let raw = String(rawText || "").trim();
  const opts = { style: "beat", ratio: "9:16", duration: 15, start: 0 };

  const flagRe = /(?:^|\s|\|)(gaya|style|tema|mode|ratio|rasio|durasi|dur|duration|start|mulai)\s*[:=]\s*("[^"]*"|'[^']*'|[^\s|]+)/gi;
  raw = raw.replace(flagRe, (_, k, v) => {
    const key = k.toLowerCase();
    const val = v.replace(/^["']|["']$/g, "").trim();
    if (key === "gaya" || key === "style" || key === "tema" || key === "mode") opts.style = val;
    else if (key === "ratio" || key === "rasio") opts.ratio = val === "1:1" || val === "square" ? "1:1" : "9:16";
    else if (key === "durasi" || key === "dur" || key === "duration") opts.duration = parseTimeSec(val) || 15;
    else if (key === "start" || key === "mulai") opts.start = parseTimeSec(val) || 0;
    return " ";
  });

  const kept = [];
  for (const seg of raw.split("|").map((s) => s.trim()).filter(Boolean)) {
    const norm = seg.toLowerCase().replace(/[^a-z0-9]/g, "");
    if (BV_STYLES[norm] || BV_STYLE_ALIASES[norm]) {
      opts.style = norm;
      continue;
    }
    if (seg === "1:1" || seg === "9:16") {
      opts.ratio = seg;
      continue;
    }
    const durShort = seg.match(/^(\d{1,2})\s*(?:s|sec|dtk|detik)$/i);
    if (durShort) {
      opts.duration = Number(durShort[1]);
      continue;
    }
    kept.push(seg);
  }

  return { opts, songQuery: kept.join(" ").trim() };
}

async function downloadMsgBuffer(sock, msgObj) {
  if (!msgObj) return null;
  if (typeof msgObj.download === "function") {
    const b = await msgObj.download().catch(() => null);
    if (Buffer.isBuffer(b) && b.length) return b;
  }
  const real = msgObj.fakeObj || (msgObj.message ? msgObj : { message: msgObj.msg || msgObj, key: msgObj.key || {} });
  return downloadMediaMessage(
    real,
    "buffer",
    {},
    {
      reuploadRequest: sock?.updateMediaMessage,
      logger: { info: () => {}, error: () => {}, warn: () => {}, debug: () => {} },
    }
  ).catch(() => null);
}

async function collectPhotoBuffers(m, sock) {
  const targets = [];

  if (m.quoted) {
    const qId = m.quoted.id || m.quoted.key?.id;
    const cached = qId ? albumCache?.get?.(qId) || global.albumCache?.get?.(qId) : null;
    const detected = getAlbumMessages(m.from, qId, m.quoted);
    if (detected?.length > 1) {
      targets.push(...detected);
    } else if (cached?.messages?.length > 1) {
      targets.push(...cached.messages);
    } else {
      const mime = (m.quoted.msg || m.quoted).mimetype || "";
      if (/^image\//i.test(mime) || m.quoted.type === "imageMessage") {
        targets.push(m.quoted);
      }
    }
  } else {
    const mime = (m.msg || m).mimetype || "";
    if (/^image\//i.test(mime) || m.type === "imageMessage") {
      targets.push(m);
    }
  }

  const buffers = [];
  for (const t of targets.slice(0, MAX_PHOTOS)) {
    const msg = t.message || t.msg || t;
    const isImg = Boolean(msg?.imageMessage) || /^image\//i.test(t.mimetype || t.msg?.mimetype || "");
    if (!isImg) continue;
    const buf = await downloadMsgBuffer(sock, t);
    if (buf?.length) buffers.push(buf);
  }
  return buffers;
}

async function fetchSongAudio(query, tmpDir) {
  let ytUrl = "";
  let title = query;
  try {
    const ytm = await ytMusic.search(query, { filter: "songs", limit: 1 });
    const hit = (Array.isArray(ytm) ? ytm : ytm?.results || ytm?.songs || [])[0];
    if (hit && (hit.videoId || hit.url)) {
      title = hit.title || hit.name || query;
      ytUrl = hit.url || `https://www.youtube.com/watch?v=${hit.videoId}`;
    }
  } catch {}

  if (!ytUrl) {
    try {
      const s = await yts(query);
      if (s?.videos?.[0]?.url) {
        title = s.videos[0].title || query;
        ytUrl = s.videos[0].url;
      }
    } catch {}
  }

  if (ytUrl) {
    const outPath = path.join(tmpDir, "bv-song.audio");
    try {
      const data = await omDownloader.resolve(ytUrl);
      const fmt = data.formats?.find((f) => f.kind === "audio" && f.dl);
      if (fmt?.dl) {
        const buf = await omDownloader.downloadBuffer(fmt.dl, { cookies: data.sessionCookies });
        if (buf.length > 4096 && buf.length <= MAX_AUDIO_BYTES) {
          await fs.writeFile(outPath, buf);
          return { audioPath: outPath, title };
        }
      }
    } catch {}
    try {
      const ytm = await ytMusic.download(ytUrl, { format: "mp3", buffer: true });
      if (ytm?.buffer?.length > 4096 && ytm.buffer.length <= MAX_AUDIO_BYTES) {
        await fs.writeFile(outPath, ytm.buffer);
        return { audioPath: outPath, title };
      }
    } catch {}
    try {
      const dl = await ytDlpDownload(ytUrl, "mp3");
      if (dl?.buffer?.length > 4096 && dl.buffer.length <= MAX_AUDIO_BYTES) {
        await fs.writeFile(outPath, dl.buffer);
        return { audioPath: outPath, title };
      }
    } catch {}
  }

  const itunes = await lookupTrack(query, { needArt: false });
  if (itunes?.previewUrl) {
    const buf = await grab(itunes.previewUrl, 15000);
    if (buf.length > 4096) {
      const outPath = path.join(tmpDir, "bv-preview.m4a");
      await fs.writeFile(outPath, buf);
      return { audioPath: outPath, title: itunes.title || title };
    }
  }
  return { audioPath: null, title };
}

async function editStatus(sock, from, msg, text) {
  if (!msg?.key) return;
  try {
    await sock.sendMessage(from, { text, edit: msg.key });
  } catch {}
}

export default {
  cmd: ["beatvid", "dump", "bv"],
  category: "owner",
  desc: "Buat video template foto beat-sync otomatis dari album/foto + lagu (khusus owner / calon premium)",
  exec: async (m, { sock, query, isOwner }) => {
    // shortcut: owner-only guard, swap to premium check when premium tier is added
    if (!isOwner) {
      return m.reply(res.error("Fitur *BeatVid* saat ini khusus Owner (akan dibuka untuk Premium nanti)."));
    }

    const photos = await collectPhotoBuffers(m, sock);
    if (!photos.length) {
      return m.reply(
        res.format(
          m.prefix,
          "beatvid <judul lagu> [| gaya]",
          [
            "Hindia - Evaluasi | beat (reply album 2-10 foto)",
            "Coldplay Yellow | polaroid | 1:1",
            "Lana Del Rey | soft durasi=20",
          ],
          "Kirim/reply 1 foto atau album 2–10 foto. Gaya: `beat` (1), `soft` (2), `polaroid` (3), `slide` (4). Opsi: `durasi=5..25`, `start=0:45`, `ratio=9:16|1:1`.",
          "Template Video Foto Beat-Sync Lokal (Khusus Owner)"
        )
      );
    }

    const lockKey = m.sender || m.from;
    if (activeLocks.has(lockKey)) {
      return m.reply(res.warn("Render BeatVid kamu sebelumnya masih berjalan. Tunggu sebentar ya."));
    }

    const { opts, songQuery } = parseBeatVidInput(query);
    const style = resolveBeatStyle(opts.style);
    const duration = clamp(opts.duration || 15, BV_MIN_DURATION, BV_MAX_DURATION);

    activeLocks.add(lockKey);
    const tmpDir = path.join(DATA_PATHS.tmpDir, `bv-${Date.now().toString(36)}-${crypto.randomBytes(3).toString("hex")}`);
    let statusMsg = null;

    try {
      await fs.mkdir(tmpDir, { recursive: true });
      statusMsg = await m.reply(res.wait(`Menyiapkan ${photos.length} foto & audio (${style.label})...`));

      let clipAudioPath = null;
      let trackTitle = songQuery || "Tanpa Audio";

      if (songQuery) {
        const song = await fetchSongAudio(songQuery, tmpDir);
        trackTitle = song.title || songQuery;
        if (song.audioPath) {
          const info = await videoInfo(song.audioPath);
          const totalSec = info.seconds > 0 ? info.seconds : duration;
          const startSec = totalSec > duration + 0.5 ? clamp(opts.start || 0, 0, Math.max(0, totalSec - duration)) : 0;
          clipAudioPath = path.join(tmpDir, "clip.m4a");
          await runFfmpeg([
            "-y", "-hide_banner", "-loglevel", "error",
            "-ss", String(startSec.toFixed(2)),
            "-i", song.audioPath,
            "-t", String(duration.toFixed(2)),
            "-vn", "-c:a", "aac", "-b:a", "128k", "-ar", "44100", "-ac", "2",
            clipAudioPath,
          ]);
        }
      }

      await editStatus(
        sock,
        m.from,
        statusMsg,
        res.wait(`Merender BeatVid (${style.id}, ${photos.length} foto, ${duration}s, ${opts.ratio})...`)
      );

      const videoBuf = await renderBeatVid({
        photoBuffers: photos,
        audioPath: clipAudioPath,
        styleKey: style.id,
        ratio: opts.ratio,
        duration,
        tmpDir,
      });

      const caption = [
        `*BEATVID* — ${style.label}`,
        `> Foto: ${photos.length} • Rasio: ${opts.ratio} • Durasi: ${duration}s`,
        `> Lagu: ${trackTitle}`,
      ].join("\n");

      await sock.sendMessage(m.from, { video: videoBuf, mimetype: "video/mp4", caption }, { quoted: m });
      await editStatus(sock, m.from, statusMsg, res.success("Video BeatVid selesai dikirim!"));
    } catch (err) {
      console.error("[BEATVID_ERR]", err);
      const errText = res.error(`Gagal membuat BeatVid: ${err?.message || err}`);
      if (statusMsg) await editStatus(sock, m.from, statusMsg, errText);
      else await m.reply(errText);
    } finally {
      activeLocks.delete(lockKey);
      await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  },
};

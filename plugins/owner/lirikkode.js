import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { downloadContentFromMessage } from "baileys";
import yts from "yt-search";
import {
  buildProportionalTimings,
  chooseAiCropWindow,
  fetchLrclibLyrics,
  filterSingableLines,
  findBestBeatWindow,
  formatTimedLinesAsLrc,
  generateSyncedLyricsWithAi,
  identifyAudioTrackWithAi,
  LK_FPS,
  LK_MAX_DURATION,
  LK_MIN_DURATION,
  matchLrclibLinesBySnippet,
  parseLrc,
  refineTimingsToBeat,
  renderLirikKodeVideo,
  resolveTheme,
  sliceLrcWindow,
  THEME_ALIASES,
  THEMES,
} from "../../src/lib/lirikkode.js";
import { loadRouterConfig } from "../../src/lib/aiRouter.js";
import { audioEnergy, clamp, grab, lookupTrack, runFfmpeg, splitSongQuery, videoInfo } from "../../src/lib/postermusic/shared.js";
import { OmDownloader } from "../../src/omdown.js";
import DATA_PATHS from "../../src/paths.js";
import { res } from "../../src/response.js";
import { ytDlpDownload } from "../../src/scrape/ytdlp.js";
import ytMusic from "../../src/scrape/ytmusic.js";

const omDownloader = new OmDownloader();
const MAX_AUDIO_BYTES = 25 * 1024 * 1024;
const activeLocks = new Set();

function parseTimeSec(raw) {
  if (raw == null || raw === "") return null;
  const s = String(raw).trim();
  const mmss = s.match(/^(\d{1,2}):(\d{2})(?:[.,](\d{1,3}))?$/);
  if (mmss) return Number(mmss[1]) * 60 + Number(mmss[2]) + Number((mmss[3] || "0").padEnd(3, "0")) / 1000;
  const n = Number(s.replace(/[^\d.]/g, ""));
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export function parseLirikKodeInput(rawText) {
  const lines = String(rawText || "").replace(/\r\n/g, "\n").split("\n");
  let header = (lines[0] || "").trim();
  const bodyLines = lines.slice(1).map((l) => l.trim()).filter(Boolean);

  const opts = {
    theme: "sinematik",
    duration: null,
    start: null,
    title: "",
    sync: "auto",
    lrcOnly: false,
    aiMode: false,
  };

  // Detect `-ai` / `--ai` / `-beat` / `--beat` flag anywhere in header
  header = header.replace(/(?:^|\s|\|)(?:--?(?:ai|beat|aibeat))(?=$|\s|\|)/gi, () => {
    opts.aiMode = true;
    return " ";
  });

  // Extract key=value flags from header (supports quoted values)
  const flagRe = /(?:^|\s|\|)(tema|theme|mode|durasi|dur|duration|start|mulai|judul|title|sync)\s*[:=]\s*("[^"]*"|'[^']*'|[^\s|]+)/gi;
  header = header.replace(flagRe, (_, k, v) => {
    const key = k.toLowerCase();
    const val = v.replace(/^["']|["']$/g, "").trim();
    if (key === "tema" || key === "theme" || key === "mode") opts.theme = val;
    else if (key === "durasi" || key === "dur" || key === "duration") opts.duration = parseTimeSec(val);
    else if (key === "start" || key === "mulai") opts.start = parseTimeSec(val);
    else if (key === "judul" || key === "title") opts.title = val;
    else if (key === "sync") opts.sync = val.toLowerCase();
    return " ";
  });

  // Also support shorthand segments separated by `|` (e.g. `.lk Evaluasi | daun | 25s`)
  // and leading theme keyword/number (e.g. `.lk daun Evaluasi` or `.lk 2` when replying audio)
  const keptParts = [];
  for (const seg of header.split("|").map((s) => s.trim()).filter(Boolean)) {
    const norm = seg.toLowerCase().replace(/[^a-z0-9]/g, "");
    if (THEMES[norm] || THEME_ALIASES[norm]) {
      opts.theme = norm;
      continue;
    }
    const durShort = seg.match(/^(\d{1,2})\s*(?:s|sec|dtk|detik)$/i);
    if (durShort) {
      opts.duration = Number(durShort[1]);
      continue;
    }
    keptParts.push(seg);
  }

  let headerClean = keptParts.join(" ").trim();
  const lrcLead = headerClean.match(/^(?:lrc|synclrc|buatlrc|sync)(?:\s+([\s\S]*))?$/i);
  if (lrcLead) {
    opts.lrcOnly = true;
    opts.sync = "ai";
    headerClean = (lrcLead[1] || "").trim();
  }

  const leadMatch = headerClean.match(/^([^\s]+)(?:\s+([\s\S]*))?$/);
  if (leadMatch) {
    const firstNorm = leadMatch[1].toLowerCase().replace(/[^a-z0-9]/g, "");
    const hasRest = Boolean((leadMatch[2] || "").trim());
    // When followed by song text, only strip explicit theme IDs or 1-6 (avoid eating song titles like "Green Day" / "Pink Floyd")
    if (THEMES[firstNorm] || /^[1-6]$/.test(firstNorm) || (!hasRest && THEME_ALIASES[firstNorm])) {
      opts.theme = firstNorm;
      headerClean = (leadMatch[2] || "").trim();
    }
  }

  // If header itself contains an LRC tag, treat entire input as lyrics
  const headerIsLrc = /\[\d{1,2}:\d{2}/.test(headerClean);
  const songQuery = headerIsLrc ? "" : headerClean;
  const lyricLines = headerIsLrc ? [headerClean, ...bodyLines] : bodyLines;

  return { opts, songQuery, lyricLines };
}

function getRepliedAudioSource(m) {
  for (const target of [m.quoted, m].filter(Boolean)) {
    const msg = target.msg || target.message || {};
    const audioMsg = msg.audioMessage || target.message?.audioMessage;
    if (audioMsg) return { target, node: audioMsg, kind: "audio" };
    const videoMsg = msg.videoMessage || target.message?.videoMessage;
    if (videoMsg) return { target, node: videoMsg, kind: "video" };
    const docMsg = msg.documentMessage || target.message?.documentMessage;
    if (docMsg && /^audio\//i.test(docMsg.mimetype || "")) return { target, node: docMsg, kind: "document" };
  }
  return null;
}

async function downloadAudioSource(source) {
  if (typeof source.target?.download === "function") {
    const buf = await source.target.download();
    if (Buffer.isBuffer(buf) && buf.length) return buf;
    if (buf instanceof Uint8Array && buf.length) return Buffer.from(buf);
  }
  const stream = await downloadContentFromMessage(source.node, source.kind);
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  return Buffer.concat(chunks);
}

async function fetchSongFullAudio(query, tmpDir) {
  // 1. Search YouTube Music / YouTube for full track (aligns cleanly with LRCLIB timestamps & start=)
  let title = query;
  let artist = "";
  let ytUrl = "";

  try {
    const ytm = await ytMusic.search(query, { filter: "songs", limit: 1 });
    const list = Array.isArray(ytm) ? ytm : ytm?.results || ytm?.songs || [];
    const hit = list[0];
    if (hit && (hit.videoId || hit.url)) {
      title = hit.title || hit.name || query;
      artist = Array.isArray(hit.artists)
        ? hit.artists.map((a) => a.name || a).filter(Boolean).join(", ")
        : hit.artist || hit.author || "";
      ytUrl = hit.url || `https://www.youtube.com/watch?v=${hit.videoId}`;
    }
  } catch {}

  if (!ytUrl) {
    try {
      const s = await yts(query);
      const vid = s?.videos?.[0];
      if (vid?.url) {
        title = vid.title || query;
        artist = vid.author?.name || "";
        ytUrl = vid.url;
      }
    } catch {}
  }

  if (ytUrl) {
    const outPath = path.join(tmpDir, "song-full.audio");
    try {
      const data = await omDownloader.resolve(ytUrl);
      const fmt = data.formats?.find((f) => f.kind === "audio" && f.dl);
      if (fmt?.dl) {
        const buf = await omDownloader.downloadBuffer(fmt.dl, { cookies: data.sessionCookies });
        if (buf.length > 4096 && buf.length <= MAX_AUDIO_BYTES) {
          await fs.writeFile(outPath, buf);
          return { audioPath: outPath, title, artist, isPreview: false };
        }
      }
    } catch {}

    try {
      const ytm = await ytMusic.download(ytUrl, { format: "mp3", buffer: true });
      if (ytm?.buffer?.length > 4096 && ytm.buffer.length <= MAX_AUDIO_BYTES) {
        await fs.writeFile(outPath, ytm.buffer);
        return { audioPath: outPath, title, artist, isPreview: false };
      }
    } catch {}

    try {
      const dl = await ytDlpDownload(ytUrl, "mp3");
      if (dl?.buffer?.length > 4096 && dl.buffer.length <= MAX_AUDIO_BYTES) {
        await fs.writeFile(outPath, dl.buffer);
        return { audioPath: outPath, title, artist, isPreview: false };
      }
    } catch {}
  }

  // 2. Fallback: iTunes 30s preview
  const itunes = await lookupTrack(query, { needArt: false });
  if (itunes?.previewUrl) {
    const buf = await grab(itunes.previewUrl, 15000);
    if (buf.length > 4096) {
      const outPath = path.join(tmpDir, "song-preview.m4a");
      await fs.writeFile(outPath, buf);
      return {
        audioPath: outPath,
        title: itunes.title || title,
        artist: itunes.artist || artist,
        isPreview: true,
      };
    }
  }

  throw new Error(`Audio untuk "${query}" tidak ditemukan. Coba reply langsung ke file audio/VN.`);
}

async function editStatus(sock, from, msg, text) {
  if (!msg?.key) return;
  try {
    await sock.sendMessage(from, { text, edit: msg.key });
  } catch {}
}

export default {
  cmd: ["lirikkode", "lk", "lyriccode", "lirikcode"],
  category: "owner",
  desc: "Buat video animasi lirik gaya editor kode (khusus owner / calon fitur premium)",
  exec: async (m, { sock, isOwner, command }) => {
    // shortcut: owner-only guard, swap to premium check when premium tier is added
    if (!isOwner) {
      return m.reply(res.error("Fitur *Lirik Kode* saat ini khusus Owner (akan dibuka untuk Premium nanti)."));
    }

    const rawQuery = String(m.query || "").trim();
    const audioSource = getRepliedAudioSource(m);

    if (!rawQuery && !audioSource) {
      return m.reply(
        res.format(
          m.prefix,
          `${command} <judul / |tema / lrc>`,
          [
            "Hindia - Evaluasi | neon3d -ai (auto-crop reff & sync beat via AI)",
            "|malam -ai (reply audio/VN tanpa lirik — AI cari lirik & sync beat)",
            "lrc Hindia - Evaluasi (buat lirik sync [mm:ss.xx] via AI)",
            "senja (reply audio + tulis lirik di baris baru)",
          ],
          "Tema: sinematik (1), bawahair (2), daun (3), senja (4), malam (5), neon3d (6). Opsi: -ai (auto-crop & beat sync), durasi=20, start=1:04, sync=ai.",
          "Video Lirik Kode (Maks. 30 Detik, Khusus Owner)"
        )
      );
    }

    const lockKey = m.sender || m.from;
    if (activeLocks.has(lockKey)) {
      return m.reply(res.warn("Render Lirik Kode kamu sebelumnya masih berjalan. Tunggu sebentar ya."));
    }

    const { opts, songQuery, lyricLines } = parseLirikKodeInput(rawQuery);
    const theme = resolveTheme(opts.theme);
    let duration = opts.duration ? clamp(Math.round(opts.duration * 10) / 10, LK_MIN_DURATION, LK_MAX_DURATION) : null;

    if (!audioSource && !songQuery) {
      return m.reply(res.error("Sertakan judul lagu atau reply pesan audio/VN/video."));
    }

    activeLocks.add(lockKey);
    const tmpDir = path.join(DATA_PATHS.tmpDir, `lk-${Date.now().toString(36)}-${crypto.randomBytes(3).toString("hex")}`);
    let statusMsg = null;

    try {
      await fs.mkdir(tmpDir, { recursive: true });
      statusMsg = await m.reply(res.wait(`Menyiapkan audio & lirik (${theme.label})...`));

      // 1. Resolve audio
      let rawAudioPath = null;
      let trackTitle = opts.title || "";
      let trackArtist = "";
      let isPreview = false;

      if (audioSource) {
        const buf = await downloadAudioSource(audioSource);
        if (!buf.length) throw new Error("Gagal mengunduh media audio/video yang di-reply.");
        if (buf.length > MAX_AUDIO_BYTES) throw new Error("Ukuran audio terlalu besar (maks. 25 MB).");
        rawAudioPath = path.join(tmpDir, "input-media.bin");
        await fs.writeFile(rawAudioPath, buf);
        if (!trackTitle) {
          const split = splitSongQuery(songQuery);
          trackTitle = split.title || "LirikKode";
          trackArtist = split.artist || "";
        }
      } else {
        await editStatus(sock, m.from, statusMsg, res.wait(`Mencari lagu "${songQuery}"...`));
        const song = await fetchSongFullAudio(songQuery, tmpDir);
        rawAudioPath = song.audioPath;
        trackTitle = trackTitle || song.title || songQuery;
        trackArtist = song.artist || "";
        isPreview = song.isPreview;
      }

      const info = await videoInfo(rawAudioPath);
      if (!info.hasAudio) throw new Error("Media tidak memiliki track audio.");
      const totalAudioSec = info.seconds > 0 ? info.seconds : 30;
      const defaultDur = audioSource ? Math.min(LK_MAX_DURATION, Math.max(LK_MIN_DURATION, Math.floor(totalAudioSec))) : 20;
      duration = clamp(duration ?? defaultDur, LK_MIN_DURATION, Math.min(LK_MAX_DURATION, Math.max(LK_MIN_DURATION, totalAudioSec)));

      // 2. Resolve lyrics + timing (Hybrid: LRC -> LRCLIB -> AI Crop/Beat Sync -> AI Router -> Proportional)
      const joinedLyrics = lyricLines.join("\n");
      const userLrc = parseLrc(joinedLyrics);
      const userPlain = lyricLines.filter((l) => !/^\[\d{1,2}:\d{2}/.test(l)).slice(0, 28);
      const routerCfg = loadRouterConfig();
      const hasAudioAi = Boolean(routerCfg.gemini.apiKey || (routerCfg.openai.apiKey && routerCfg.openai.baseUrl));

      let timedLines = [];
      let syncLabel = "proporsional";
      let startSec = opts.start ?? 0;
      let lrclibSynced = [];
      let aiCropped = false;

      if (userLrc.length >= 1 && opts.sync !== "ai") {
        lrclibSynced = userLrc;
        syncLabel = "LRC manual";
      } else if (!userPlain.length && (songQuery || (trackTitle && trackTitle !== "LirikKode"))) {
        await editStatus(sock, m.from, statusMsg, res.wait(`Mencari referensi lirik untuk "${trackTitle}"...`));
        const lrcData = await fetchLrclibLyrics(trackTitle, trackArtist);
        if (lrcData?.syncedLines?.length && !isPreview && opts.sync !== "ai") {
          lrclibSynced = lrcData.syncedLines;
          syncLabel = "LRCLIB synced";
        } else if (lrcData?.plainLyrics) {
          const picked = lrcData.plainLyrics
            .split(/\r?\n/)
            .map((l) => l.trim())
            .filter(Boolean)
            .slice(0, 14);
          userPlain.push(...picked);
        }
      }

      // 2b. AI Smart Crop (`-ai`): scan full-song audio energy to pick chorus/beat-drop window
      if (opts.aiMode && opts.start === null && totalAudioSec > duration + 1.5) {
        await editStatus(sock, m.from, statusMsg, res.wait("Menganalisis beat & memilih bagian reff terbaik via AI..."));
        const fullEnergy = await audioEnergy(rawAudioPath, totalAudioSec, 8).catch(() => null);
        if (fullEnergy?.length) {
          const picked = lrclibSynced.length
            ? await chooseAiCropWindow({
                fullEnergy,
                fps: 8,
                totalSec: totalAudioSec,
                targetDur: duration,
                lrcLines: lrclibSynced,
                songLabel: [trackTitle === "LirikKode" ? "" : trackTitle, trackArtist].filter(Boolean).join(" - "),
              })
            : findBestBeatWindow(fullEnergy, 8, totalAudioSec, duration);
          startSec = picked.startSec;
          duration = picked.duration;
          aiCropped = true;
        }
      }

      if (lrclibSynced.length) {
        const requestedStart = opts.start !== null ? opts.start : aiCropped ? startSec : null;
        const sliced = sliceLrcWindow(lrclibSynced, requestedStart, duration);
        timedLines = sliced.lines;
        if (opts.start === null && !aiCropped && !audioSource && !isPreview) {
          startSec = sliced.windowStart;
        }
      }

      // Clamp startSec inside audio duration
      if (totalAudioSec > duration + 0.5) {
        startSec = clamp(startSec, 0, Math.max(0, totalAudioSec - duration));
      } else {
        startSec = 0;
      }

      // Trim audio clip to exact [startSec, startSec + duration]
      const clipAudioPath = path.join(tmpDir, "clip.m4a");
      await runFfmpeg([
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        "-ss",
        String(startSec.toFixed(2)),
        "-i",
        rawAudioPath,
        "-t",
        String(duration.toFixed(2)),
        "-vn",
        "-c:a",
        "aac",
        "-b:a",
        "128k",
        "-ar",
        "44100",
        "-ac",
        "2",
        clipAudioPath,
      ]);

      // Extract real audio energy envelope once (reused for AI Router alignment + beat snap + video render)
      const clipEnergy = await audioEnergy(clipAudioPath, duration, LK_FPS).catch(() => null);

      // 2c. Reply-audio + `-ai` without lyrics/title: identify song -> search LRCLIB synced lyrics -> align to THIS audio
      if (opts.aiMode && audioSource && !timedLines.length && !userPlain.length && hasAudioAi) {
        await editStatus(sock, m.from, statusMsg, res.wait("Mengenali lagu dari audio & mencari lirik sync (LRCLIB)..."));
        const idInfo = await identifyAudioTrackWithAi({ audioPath: clipAudioPath, duration, tmpDir });
        if (idInfo?.title) {
          if (!opts.title && (!trackTitle || trackTitle === "LirikKode")) {
            trackTitle = idInfo.title;
            if (idInfo.artist) trackArtist = idInfo.artist;
          }
          const lrcData = await fetchLrclibLyrics(idInfo.title, idInfo.artist);
          if (lrcData?.syncedLines?.length) {
            const matched = idInfo.snippet
              ? matchLrclibLinesBySnippet(lrcData.syncedLines, idInfo.snippet, duration)
              : null;
            if (matched?.lines?.length) {
              // Use exact LRCLIB text for this clip, then align/snap tightly onto the actual replied audio
              const clipTexts = matched.lines.map((l) => l.text);
              const reAligned = await generateSyncedLyricsWithAi({
                audioPath: clipAudioPath,
                title: trackTitle,
                artist: trackArtist,
                plainLines: clipTexts,
                duration,
                energy: clipEnergy,
                tmpDir,
                allowAudioAi: hasAudioAi,
              });
              timedLines = reAligned?.lines?.length ? reAligned.lines : matched.lines;
              syncLabel = reAligned?.lines?.length ? "LRCLIB + AI audio-sync" : "LRCLIB + AI beat-sync";
            } else if (totalAudioSec > 45 && lrcData.duration && Math.abs(totalAudioSec - lrcData.duration) <= 15) {
              const sliced = sliceLrcWindow(lrcData.syncedLines, startSec, duration);
              if (sliced?.lines?.length) {
                timedLines = sliced.lines;
                syncLabel = "LRCLIB + AI beat-sync";
              }
            }
          } else if (lrcData?.plainLyrics) {
            userPlain.push(
              ...lrcData.plainLyrics
                .split(/\r?\n/)
                .map((l) => l.trim())
                .filter(Boolean)
                .slice(0, 14)
            );
          }
        }
      }

      const cleanPlain = filterSingableLines(userPlain);

      // Unified AI Router synchronization & synced LRC generation:
      // Uses routeAudio (multimodal audio) first when available, then fails over seamlessly
      // across Dahl / Gemini / DeepSeek / Claude / OpenAI via routeText guided by real FFmpeg audio energy & onsets.
      if (!timedLines.length) {
        if (opts.sync !== "rata") {
          await editStatus(
            sock,
            m.from,
            statusMsg,
            res.wait(
              cleanPlain.length
                ? "Menyelaraskan lirik & nada lagu via AI Router..."
                : "Membuat lirik sync sesuai nada lagu via AI Router..."
            )
          );
          const aiSynced = await generateSyncedLyricsWithAi({
            audioPath: clipAudioPath,
            title: trackTitle === "LirikKode" ? "" : trackTitle,
            artist: trackArtist,
            plainLines: cleanPlain,
            duration,
            energy: clipEnergy,
            tmpDir,
            allowAudioAi: hasAudioAi,
          });
          if (aiSynced?.lines?.length) {
            timedLines = aiSynced.lines;
            if (!opts.title && (!trackTitle || trackTitle === "LirikKode") && aiSynced.title) {
              trackTitle = aiSynced.title;
            }
            syncLabel = aiSynced.label;
          }
        }

        if (!timedLines.length) {
          if (cleanPlain.length) {
            timedLines = buildProportionalTimings(cleanPlain, duration);
            syncLabel = "proporsional";
          } else {
            throw new Error(
              audioSource
                ? "AI Router tidak bisa mendeteksi lirik (cek API key di `.airoute` atau tulis lirik di baris baru)."
                : `Lirik untuk "${trackTitle}" tidak ditemukan dan AI Router gagal menyusunnya. Tulis lirik di baris baru setelah command ya.`
            );
          }
        }
      }

      // 2d. Beat-sync refinement when `-ai` is active (fixes YouTube intro offset + snaps lines onto beat peaks)
      if (opts.aiMode && timedLines.length && clipEnergy?.length) {
        const allowGlobalShift = syncLabel.includes("LRCLIB") || syncLabel.includes("LRC manual");
        timedLines = refineTimingsToBeat({
          timedLines,
          energy: clipEnergy,
          fps: LK_FPS,
          duration,
          allowGlobalShift,
        });
        if (!syncLabel.includes("beat-sync")) {
          syncLabel = aiCropped ? `AI crop + ${syncLabel} (beat)` : `${syncLabel} + AI beat`;
        } else if (aiCropped && !syncLabel.includes("crop")) {
          syncLabel = `AI crop + ${syncLabel}`;
        }
      }

      // Mode `.lk lrc`: kirim hasil lirik sync [mm:ss.xx] buatan AI Router tanpa render video
      if (opts.lrcOnly) {
        const lrcText = formatTimedLinesAsLrc(timedLines);
        const out = [
          `🎵 *AI SYNCED LRC*`,
          `> Judul: ${trackTitle}${trackArtist ? ` — ${trackArtist}` : ""}`,
          `> Durasi: ${duration}s • Baris: ${timedLines.length} • Sync: ${syncLabel}`,
          "",
          "```",
          lrcText,
          "```",
          "",
          `_Tip: Reply audio/lagu + tempel LRC di atas setelah \`${m.prefix ?? "."}lk malam\` untuk langsung render video!_`,
        ].join("\n");
        await editStatus(sock, m.from, statusMsg, out);
        return;
      }

      // 3. Render Canvas -> MP4
      await editStatus(
        sock,
        m.from,
        statusMsg,
        res.wait(`Merender video Lirik Kode (${theme.id}, ${duration}s, ${timedLines.length} baris)...`)
      );

      const videoBuf = await renderLirikKodeVideo({
        timedLines,
        title: trackTitle || "LirikKode",
        artist: trackArtist,
        themeKey: theme.id,
        duration,
        audioPath: clipAudioPath,
        precomputedEnergy: clipEnergy,
        tmpDir,
      });

      const caption = [
        `*LIRIK KODE* — ${theme.label}`,
        `> Judul: ${trackTitle}${trackArtist ? ` — ${trackArtist}` : ""}`,
        `> Durasi: ${duration}s • Baris: ${timedLines.length} • Sync: ${syncLabel}`,
      ].join("\n");

      await sock.sendMessage(
        m.from,
        {
          video: videoBuf,
          mimetype: "video/mp4",
          caption,
        },
        { quoted: m }
      );

      await editStatus(sock, m.from, statusMsg, res.success("Video Lirik Kode selesai dikirim!"));
    } catch (err) {
      console.error("[LIRIKKODE_ERR]", err);
      const msgText = res.error(`Gagal membuat video Lirik Kode: ${err?.message || err}`);
      if (statusMsg) await editStatus(sock, m.from, statusMsg, msgText);
      else await m.reply(msgText);
    } finally {
      activeLocks.delete(lockKey);
      await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  },
};

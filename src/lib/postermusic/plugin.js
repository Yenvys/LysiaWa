import { Worker } from "node:worker_threads";
import { clamp, downloadMediaSource, resolveMediaSource } from "./shared.js";
import { enqueueHeavy } from "../../helper.js";
import { res } from "../../response.js";

const MODE_ALIASES = {
  1: 1, m1: 1, float: 1, glass: 1,
  2: 2, m2: 2, widget: 2,
  3: 3, m3: 3, typo: 3, text: 3, teks: 3,
  4: 4, m4: 4, orbit: 4, spin: 4,
};

const MODE_LABELS = {
  1: "Mode 1 (Kartu 3D Melayang — Poster)",
  2: "Mode 2 (4 Kartu + Widget Tengah)",
  3: "Mode 3 (Poster Tipografi + Kartu)",
  4: "Mode 4 (Orbit Spotify/Apple 1–9 Lagu)",
};

const RENDER_TIMEOUT_MS = 10 * 60 * 1000;
const activeLocks = new Set();

function startRender(mode, onProgress, options) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./worker.js", import.meta.url), { workerData: { mode, options } });
    const finish = (settle, value) => {
      clearTimeout(timer);
      worker.terminate();
      settle(value);
    };
    const timer = setTimeout(() => finish(reject, new Error("Proses gambar terlalu lama, coba lagi nanti.")), RENDER_TIMEOUT_MS);

    worker.on("message", ({ progress, result }) => {
      if (progress) return onProgress(progress);
      finish(resolve, {
        ...result,
        buffer: Buffer.from(result.buffer),
        pngBuffer: result.pngBuffer && Buffer.from(result.pngBuffer),
      });
    });
    worker.on("error", (err) => finish(reject, err));
    worker.on("exit", (code) => finish(reject, new Error(`Proses gambar berhenti mendadak (kode ${code}).`)));
  });
}

// Menggambar memakai CPU penuh: di jalur utama seluruh bot ikut berhenti.
const renderInWorker = (mode, { onProgress, ...options }) => enqueueHeavy(() => startRender(mode, onProgress, options));

function parsePosterInput(rawInput, usedCmd, hasVideoSource) {
  let mode = null;
  let output = null;

  if (/1$/.test(usedCmd)) mode = 1;
  else if (/2/.test(usedCmd)) mode = 2;
  else if (/3/.test(usedCmd)) mode = 3;
  else if (/4/.test(usedCmd)) mode = 4;

  if (/img$/.test(usedCmd)) output = "image";
  else if (/vid$/.test(usedCmd)) output = "video";

  let raw = String(rawInput || "").trim();
  let duration = null;
  let durationErr = null;
  let audioIdx = null;
  let originalAudio = false;

  const applyToken = (tok) => {
    let m;
    if ((m = tok.match(/^(?:mode|style|gaya)\s*[:=]\s*([a-z0-9]+)$/i))) {
      const hit = MODE_ALIASES[m[1].toLowerCase()];
      if (hit) {
        mode = hit;
        return true;
      }
    }
    if ((m = tok.match(/^(?:float|widget|typo|orbit|m[1-4])$/i))) {
      mode = MODE_ALIASES[m[0].toLowerCase()];
      return true;
    }
    if (/^[1-4]$/.test(tok) && mode === null) {
      mode = Number(tok);
      return true;
    }
    if ((m = tok.match(/^(?:dur(?:asi)?\s*[:=]\s*)?(\d{1,3}(?:[.,]\d+)?)\s*(?:s|sec|detik|dtk)$/i))) {
      duration = Number(m[1].replace(",", "."));
      return true;
    }
    if ((m = tok.match(/^(?:#|audio\s*[:=]\s*)([1-9])$/i))) {
      audioIdx = Number(m[1]) - 1;
      return true;
    }
    if (/^(?:foto|img|gambar|poster)$/i.test(tok)) {
      output = "image";
      return true;
    }
    if (/^(?:vid|video|animasi)$/i.test(tok)) {
      output = "video";
      return true;
    }
    if (/^asli$/i.test(tok)) {
      originalAudio = true;
      return true;
    }
    return false;
  };

  // Tarik flag di awal string sebelum query utama (mendukung spasi atau `|` pemisah)
  while (raw) {
    const firstMatch = raw.match(/^([^\s|]+)(?:\s*\|\s*|\s+|$)/);
    if (!firstMatch) break;
    if (!applyToken(firstMatch[1])) break;
    raw = raw.slice(firstMatch[0].length).trim();
  }

  // Filter juga segmen terpisah oleh `|` yang murni berupa flag
  const segments = [];
  for (const seg of raw.split(/\s*[|\n]\s*/).map((s) => s.trim()).filter(Boolean)) {
    if (applyToken(seg)) continue;
    segments.push(seg.slice(0, 140));
  }

  // Fallback cerdas bila user hanya memanggil `.postermusic` / `.pm` tanpa angka mode
  if (mode === null) {
    if (segments.length > 5) mode = 4;
    else if (hasVideoSource || output === "video") mode = 2;
    else mode = 1;
  }

  if (output === null) {
    output = mode === 2 || mode === 4 ? "video" : "image";
  }
  if (mode === 1 && output === "video") {
    // Mode 1 khusus poster statis -> otomatis arahkan ke Mode 2 (tampilan kartu 3D serupa + animasi video)
    mode = 2;
  }

  const minDur = 3;
  const maxDur = mode === 2 ? 10 : 20;
  if (duration !== null) {
    if (duration < minDur || duration > maxDur) durationErr = { val: duration, minDur, maxDur };
    else duration = Math.round(duration * 10) / 10;
  } else {
    duration = mode === 2 ? 10 : mode === 3 ? 8 : 12;
  }

  return { mode, output, duration, durationErr, audioIdx, originalAudio, segments };
}

const postermusic = {
  cmd: [
    "postermusic",
    "pm",
    "postermusic1",
    "postermusic2",
    "postermusic2vid",
    "postermusic2img",
    "postermusic3",
    "postermusic3vid",
    "postermusic4",
    "postermusic4vid",
    "postermusic4img",
    "pm1",
    "pm2",
    "pm3",
    "pm4",
  ],
  category: "media",
  desc: "Membuat poster & video kartu musik 3D 4-in-1 (float, widget, typo, orbit) dengan cutout subjek otomatis",
  exec: async (m, { sock, text, query, command }) => {
    const pfx = m.prefix ?? ".";
    const usedCmd = String(command || "postermusic").toLowerCase();
    const mediaSource = resolveMediaSource(m);
    const rawInput = (query || text || (!mediaSource && m.quoted?.text ? m.quoted.text : "") || "").trim();

    const parsed = parsePosterInput(rawInput, usedCmd, mediaSource?.kind === "video");
    const { mode, output, duration, durationErr, audioIdx, originalAudio, segments } = parsed;

    if (durationErr) {
      return m.reply(
        res.warn(
          `Durasi untuk *${MODE_LABELS[mode]}* harus antara *${durationErr.minDur}–${durationErr.maxDur} detik* (kamu isi ${durationErr.val}s).`
        )
      );
    }

    if (!segments.length || (mode === 3 && segments.length < 2)) {
      return m.reply(
        res.format(
          pfx,
          `${usedCmd} [mode=1|2|3|4] [vid|img] [durasi] <lagu1 | lagu2 ...>`,
          [
            "Mata Air Hindia | Mangu | Komang | Evaluasi",
            "mode=2 8s #2 | Mata Air | Mangu | Komang | Evaluasi | Nina",
            "mode=3 Malam Yang Sunyi | Evaluasi Hindia",
            "mode=4 12s | Lagu1 | Lagu2 | Lagu3 | Lagu4 | Lagu5 | Lagu6",
          ],
          "Kirim/reply *foto* atau *video* (opsional pada mode 1, 2, 4; wajib foto pada mode 3). Background subjek otomatis dipotong agar tampil di depan kartu.\n" +
            "• `mode=1` (`.pm1`): Poster HD kartu 3D melayang (1–4 lagu)\n" +
            "• `mode=2` (`.pm2` / `.postermusic2img`): Video/Poster 4 kartu + widget tengah (1–5 lagu)\n" +
            "• `mode=3` (`.pm3` / `.postermusic3vid`): Tipografi besar + kartu kaca (`teks | lagu`)\n" +
            "• `mode=4` (`.pm4` / `.postermusic4img`): Orbit 1–9 kartu Spotify/Apple\n" +
            "• Flag tambahan: `vid` / `img`, `8s`, `#2` (pilih lagu audio), `asli` (suara video asli)",
          "Poster & Video Musik 4-in-1"
        )
      );
    }

    const lockKey = `${m.from}|${m.sender}`;
    if (activeLocks.has(lockKey)) {
      await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } }).catch(() => {});
      return m.reply(res.warn("Proses poster/video sebelumnya masih berjalan, tunggu sebentar."));
    }

    activeLocks.add(lockKey);
    const startedAt = Date.now();
    await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } }).catch(() => {});

    let statusMsg = null;
    const renderStatus = (stage) =>
      `✨ *POSTER MUSIC (${MODE_LABELS[mode]})*\n\n` +
      `> 📤 *Output:* ${output === "video" ? `Video (${duration}s)` : "Poster HD"}\n` +
      `> 🎵 *Input:* ${segments.slice(0, 4).join(" | ")}${segments.length > 4 ? ` (+${segments.length - 4})` : ""}\n\n` +
      stage;

    const editStatus = async (stage) => {
      if (!statusMsg?.key) return;
      await sock.sendMessage(m.from, { text: renderStatus(stage), edit: statusMsg.key }).catch(() => {});
    };

    try {
      statusMsg = await m.reply(renderStatus("_⏳ Menyiapkan media, cutout subjek, & metadata lagu..._"));

      let photoBuffer = null;
      let videoBuffer = null;
      if (mediaSource) {
        const mediaBuf = await downloadMediaSource(mediaSource);
        if (mediaSource.kind === "video") videoBuffer = mediaBuf;
        else photoBuffer = mediaBuf;
      }

      if (mode === 3 && videoBuffer) {
        throw new Error("Mode 3 (Poster Tipografi) hanya mendukung input foto.");
      }

      let result;
      if (mode === 1) {
        await editStatus("_⏳ Merender poster kartu 3D & pencahayaan..._");
        result = await renderInWorker(1, { queries: segments.slice(0, 4), photoBuffer });
      } else if (mode === 2) {
        await editStatus(output === "video" ? "_⏳ Merender animasi video kartu + widget..._" : "_⏳ Merender poster kartu + widget..._");
        result = await renderInWorker(2, {
          queries: segments.slice(0, 5),
          photoBuffer,
          videoBuffer,
          output,
          duration,
          audioIdx,
          originalAudio,
          onProgress: editStatus,
        });
      } else if (mode === 3) {
        await editStatus(output === "video" ? "_⏳ Merender video tipografi & kartu kaca..._" : "_⏳ Merender poster tipografi HD..._");
        result = await renderInWorker(3, {
          posterText: clamp ? segments[0].slice(0, 140) : segments[0],
          songQuery: segments.slice(1).join(" - ").slice(0, 80),
          photoBuffer,
          output,
          duration,
        });
      } else {
        await editStatus(output === "video" ? "_⏳ Merender animasi orbit Spotify/Apple..._" : "_⏳ Merender poster orbit HD..._");
        result = await renderInWorker(4, {
          queries: segments.slice(0, 9),
          photoBuffer,
          videoBuffer,
          output,
          duration,
          audioIdx,
          originalAudio,
          onProgress: editStatus,
        });
      }

      const warnNote = result.warnCutout ? "\n⚠️ _Cutout subjek dilewati (server matte sedang sibuk)._" : "";
      const tracksText = result.tracks
        .map((t, i) => `> ${i + 1}. *${t.title}* — ${t.artist}`)
        .join("\n");

      if (result.kind === "image") {
        const caption =
          `✨ *POSTER MUSIC*\n\n` +
          `${tracksText}\n\n` +
          `> 🎨 *Gaya:* ${MODE_LABELS[mode]}${result.dims ? `\n> 📐 *Resolusi:* ${result.dims}` : ""}${warnNote}`;
        await sock.sendMessage(m.from, { image: result.buffer, mimetype: "image/jpeg", caption }, { quoted: m });
        if (result.pngBuffer) {
          await sock.sendMessage(
            m.from,
            {
              document: result.pngBuffer,
              mimetype: "image/png",
              fileName: `PosterMusic3-HD-${Date.now()}.png`,
            },
            { quoted: m }
          );
        }
      } else {
        const len = Math.round((result.duration || duration) * 10) / 10;
        const caption =
          `✨ *POSTER MUSIC VIDEO*\n\n` +
          `${result.audioTrack ? `🎵 *Audio:* *${result.audioTrack.title}* — ${result.audioTrack.artist}\n` : ""}` +
          `${tracksText}\n\n` +
          `> 🎬 *Gaya:* ${MODE_LABELS[mode]}\n` +
          `> ⏱️ *Durasi:* ${len}s${result.noAudio ? "\n_(preview audio tidak ditemukan)_" : ""}${warnNote}`;
        await sock.sendMessage(
          m.from,
          { video: result.buffer, mimetype: "video/mp4", fileName: `postermusic_m${mode}.mp4`, caption },
          { quoted: m }
        );
      }

      const elapsed = ((Date.now() - startedAt) / 1000).toFixed(1);
      await editStatus(`✅ *Selesai dalam ${elapsed}s!*`);
      await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } }).catch(() => {});
    } catch (err) {
      console.error(`[POSTERMUSIC_M${mode}_ERR]`, err);
      await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } }).catch(() => {});
      const errMsg = res.error(`Gagal membuat Poster Music: ${err?.message || err}`);
      if (statusMsg?.key) {
        await sock.sendMessage(m.from, { text: errMsg, edit: statusMsg.key }).catch(() => m.reply(errMsg));
      } else {
        await m.reply(errMsg);
      }
    } finally {
      activeLocks.delete(lockKey);
    }
  },
};

export default postermusic;

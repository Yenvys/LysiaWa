import { createCanvas, GlobalFonts } from "@napi-rs/canvas";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import DATA_PATHS from "../paths.js";
import { routeAudio, routeText } from "./aiRouter.js";
import {
  audioEnergy,
  boxBlur,
  clamp,
  easeInOutSine,
  easeOutCubic,
  grab,
  loadInterFonts,
  mix,
  pipeRawVideoToMp4,
  rgba,
  roundRect,
  runFfmpeg,
  white,
} from "./postermusic/shared.js";

export const LK_WIDTH = 720;
export const LK_HEIGHT = 1280;
export const LK_FPS = 24;
export const LK_MAX_DURATION = 30;
export const LK_MIN_DURATION = 5;

const MONO_REG = "LKMonoReg";
const MONO_BOLD = "LKMonoBold";
const MONO_BASE = "https://cdn.jsdelivr.net/npm/@fontsource/jetbrains-mono@5.0.8/files/";
const MONO_SPECS = [
  { key: MONO_REG, file: "jetbrains-mono-latin-400-normal" },
  { key: MONO_BOLD, file: "jetbrains-mono-latin-700-normal" },
];

let monoFontsPromise = null;
export function loadMonoFonts() {
  if (monoFontsPromise) return monoFontsPromise;
  fsSync.mkdirSync(DATA_PATHS.tmpDir, { recursive: true });
  const loadOne = async ({ key, file }) => {
    const cachePath = path.join(DATA_PATHS.tmpDir, `lk-${file}.woff`);
    try {
      const cached = await fs.readFile(cachePath);
      if (cached.length > 8000 && GlobalFonts.register(cached, key)) return true;
    } catch { }
    for (const ext of ["woff", "woff2"]) {
      try {
        const buf = await grab(`${MONO_BASE}${file}.${ext}`, 10000);
        if (buf.length > 8000 && GlobalFonts.register(buf, key)) {
          await fs.writeFile(cachePath, buf).catch(() => { });
          return true;
        }
      } catch { }
    }
    return false;
  };
  monoFontsPromise = Promise.all([...MONO_SPECS.map(loadOne), loadInterFonts()]).then((results) => {
    if (!results[0]) monoFontsPromise = null;
    return results[0];
  });
  return monoFontsPromise;
}

const monoCss = (size, bold = false) =>
  `${bold ? "700 " : "400 "}${size}px "${bold ? MONO_BOLD : MONO_REG}", "JetBrains Mono", "Consolas", "DejaVu Sans Mono", monospace`;

const uiCss = (size, bold = false) =>
  `${bold ? "700 " : "400 "}${size}px "${bold ? "PMBold" : "PMReg"}", "Inter", Arial, sans-serif`;

export const THEMES = {
  sinematik: {
    id: "sinematik",
    label: "Sinematik",
    lang: "ts",
    langName: "TypeScript",
    langBadge: "TS",
    langBadgeColor: "#3178c6",
    ext: "ts",
    bgTop: [11, 5, 19],
    bgBot: [28, 9, 36],
    editorBg: "rgba(15, 8, 25, 0.86)",
    sidebarBg: "rgba(10, 5, 18, 0.92)",
    tabActiveBg: "rgba(26, 13, 42, 0.96)",
    tabIdleBg: "rgba(13, 6, 22, 0.72)",
    borderLine: "rgba(255, 118, 190, 0.18)",
    indentGuide: "rgba(244, 114, 182, 0.14)",
    glowA: [255, 79, 163],
    glowB: [139, 92, 246],
    accent: [255, 92, 178],
    pillBg: [255, 68, 159],
    pillBorder: [255, 176, 220],
    cursor: [255, 128, 196],
    gutter: "rgba(216,180,254,0.34)",
    gutterActive: "#ff9ed2",
    statusBarBg: "rgba(24, 10, 36, 0.9)",
    highlightStyle: "cinemaPill",
    cameraStyle: "dollySweep",
    popupStyle: "none",
    showHud: false,
    letterbox: true,
    particles: "bokeh",
    beatMode: false,
    syntax: {
      keyword: "#f472b6",
      fn: "#c084fc",
      type: "#a78bfa",
      ident: "#fae8ff",
      string: "#fda4af",
      punct: "#9e7db5",
      comment: "#86689e",
      operator: "#ff79c6",
    },
  },
  bawahair: {
    id: "bawahair",
    label: "Bawah Air",
    lang: "py",
    langName: "Python",
    langBadge: "PY",
    langBadgeColor: "#38bdf8",
    ext: "py",
    bgTop: [3, 13, 28],
    bgBot: [6, 38, 66],
    editorBg: "rgba(4, 18, 35, 0.84)",
    sidebarBg: "rgba(2, 12, 24, 0.92)",
    tabActiveBg: "rgba(8, 30, 56, 0.95)",
    tabIdleBg: "rgba(4, 15, 29, 0.72)",
    borderLine: "rgba(56, 232, 255, 0.22)",
    indentGuide: "rgba(56, 189, 248, 0.15)",
    glowA: [56, 232, 255],
    glowB: [37, 99, 235],
    accent: [56, 232, 255],
    pillBg: [14, 165, 233],
    pillBorder: [165, 243, 252],
    cursor: [103, 232, 249],
    gutter: "rgba(125,211,252,0.35)",
    gutterActive: "#67e8f9",
    statusBarBg: "rgba(4, 24, 46, 0.9)",
    highlightStyle: "bracketsBox",
    cameraStyle: "underwaterFloat",
    popupStyle: "intellisense",
    showHud: true,
    letterbox: false,
    particles: "bubbles",
    beatMode: false,
    syntax: {
      keyword: "#38bdf8",
      fn: "#67e8f9",
      type: "#7dd3fc",
      ident: "#e0f2fe",
      string: "#a5f3fc",
      punct: "#5a90b5",
      comment: "#5683a3",
      operator: "#22d3ee",
    },
  },
  daun: {
    id: "daun",
    label: "Daun",
    lang: "js",
    langName: "JavaScript",
    langBadge: "JS",
    langBadgeColor: "#eab308",
    ext: "js",
    bgTop: [5, 16, 11],
    bgBot: [14, 38, 23],
    editorBg: "rgba(8, 22, 14, 0.85)",
    sidebarBg: "rgba(5, 15, 9, 0.92)",
    tabActiveBg: "rgba(15, 39, 24, 0.95)",
    tabIdleBg: "rgba(7, 19, 12, 0.72)",
    borderLine: "rgba(74, 222, 128, 0.2)",
    indentGuide: "rgba(74, 222, 128, 0.14)",
    glowA: [74, 222, 128],
    glowB: [163, 230, 53],
    accent: [74, 222, 128],
    pillBg: [34, 197, 94],
    pillBorder: [187, 247, 208],
    cursor: [134, 239, 172],
    gutter: "rgba(134,239,172,0.34)",
    gutterActive: "#86efac",
    statusBarBg: "rgba(9, 28, 17, 0.9)",
    highlightStyle: "matchaTape",
    cameraStyle: "breezeTiltRight",
    popupStyle: "hoverHint",
    showHud: false,
    letterbox: false,
    particles: "leaves",
    beatMode: false,
    syntax: {
      keyword: "#4ade80",
      fn: "#bef264",
      type: "#86efac",
      ident: "#ecfdf5",
      string: "#fde68a",
      punct: "#68997b",
      comment: "#5b8c6d",
      operator: "#86efac",
    },
  },
  senja: {
    id: "senja",
    label: "Senja Hujan",
    lang: "rs",
    langName: "Rust",
    langBadge: "RS",
    langBadgeColor: "#f97316",
    ext: "rs",
    bgTop: [8, 6, 12],
    bgBot: [26, 13, 10],
    editorBg: "rgba(12, 8, 10, 0.86)",
    sidebarBg: "rgba(8, 5, 8, 0.93)",
    tabActiveBg: "rgba(26, 14, 10, 0.96)",
    tabIdleBg: "rgba(11, 7, 9, 0.76)",
    borderLine: "rgba(251, 146, 60, 0.24)",
    indentGuide: "rgba(251, 146, 60, 0.14)",
    glowA: [251, 146, 60],
    glowB: [217, 70, 95],
    accent: [251, 166, 76],
    pillBg: [234, 88, 12],
    pillBorder: [253, 213, 158],
    cursor: [253, 186, 116],
    gutter: "rgba(253,186,116,0.36)",
    gutterActive: "#fdba74",
    statusBarBg: "rgba(22, 11, 8, 0.92)",
    highlightStyle: "amberGlow",
    cameraStyle: "macroGlide",
    popupStyle: "none",
    showHud: false,
    letterbox: false,
    particles: "rain",
    beatMode: false,
    syntax: {
      keyword: "#fb923c",
      fn: "#fbbf24",
      type: "#fdba74",
      ident: "#fff7ed",
      string: "#fed7aa",
      punct: "#a16207",
      comment: "#9a3412",
      operator: "#f97316",
    },
  },
};

export const THEME_ALIASES = {
  1: "sinematik",
  sinematik: "sinematik",
  cinema: "sinematik",
  cinematic: "sinematik",
  cind: "sinematik",
  pink: "sinematik",
  2: "bawahair",
  bawahair: "bawahair",
  air: "bawahair",
  water: "bawahair",
  underwater: "bawahair",
  cyn: "bawahair",
  cyan: "bawahair",
  3: "daun",
  daun: "daun",
  leaf: "daun",
  leaves: "daun",
  matcha: "daun",
  green: "daun",
  teh: "daun",
  4: "senja",
  senja: "senja",
  hujan: "senja",
  rain: "senja",
  amber: "senja",
  ember: "senja",
  sunset: "senja",
  jedag: "senja",
  jedagjedug: "senja",
  jj: "senja",
  beat: "senja",
};

export function resolveTheme(raw) {
  const norm = String(raw || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  return THEMES[norm] || THEMES[THEME_ALIASES[norm]] || THEMES.sinematik;
}

/* ---------------------------------------------------------------- LRC + LRCLIB */

const LRC_TAG_RE = /\[(\d{1,2}):(\d{2})(?:[.,](\d{1,3}))?\]/g;

export function parseLrc(rawText) {
  const rows = [];
  for (const rawLine of String(rawText || "").split(/\r?\n/)) {
    const tags = [...rawLine.matchAll(LRC_TAG_RE)];
    if (!tags.length) continue;
    const text = rawLine.replace(LRC_TAG_RE, "").trim();
    if (!text) continue;
    for (const m of tags) {
      const min = Number(m[1]);
      const sec = Number(m[2]);
      const msStr = (m[3] || "0").padEnd(3, "0").slice(0, 3);
      const t = min * 60 + sec + Number(msStr) / 1000;
      if (Number.isFinite(t)) rows.push({ start: t, text });
    }
  }
  rows.sort((a, b) => a.start - b.start);
  return rows;
}

export async function fetchLrclibLyrics(query, artist = "") {
  const q = encodeURIComponent([query, artist].filter(Boolean).join(" ").trim());
  if (!q) return null;
  try {
    const raw = await grab(`https://lrclib.net/api/search?q=${q}`, 10000, {
      headers: { "User-Agent": "CelBot/1.0 (https://github.com)" },
    });
    const list = JSON.parse(raw.toString("utf8"));
    if (!Array.isArray(list) || !list.length) return null;
    const synced = list.find((item) => typeof item?.syncedLyrics === "string" && item.syncedLyrics.trim().length > 20);
    if (synced) {
      return {
        syncedLines: parseLrc(synced.syncedLyrics),
        plainLyrics: synced.plainLyrics || "",
        trackName: synced.trackName || query,
        artistName: synced.artistName || artist,
        duration: Number(synced.duration) || 0,
      };
    }
    const plain = list.find((item) => typeof item?.plainLyrics === "string" && item.plainLyrics.trim().length > 10);
    if (plain) {
      return {
        syncedLines: [],
        plainLyrics: plain.plainLyrics,
        trackName: plain.trackName || query,
        artistName: plain.artistName || artist,
        duration: Number(plain.duration) || 0,
      };
    }
  } catch { }
  return null;
}

export function sliceLrcWindow(lrcLines, requestedStart, duration) {
  if (!lrcLines.length) return { lines: [], windowStart: requestedStart || 0 };
  let windowStart = Number.isFinite(requestedStart) && requestedStart >= 0 ? requestedStart : null;

  if (windowStart === null) {
    let bestStart = Math.max(0, lrcLines[0].start - 0.4);
    let bestScore = -1;
    for (let i = 0; i < lrcLines.length; i++) {
      const s = Math.max(0, lrcLines[i].start - 0.35);
      const e = s + duration;
      let count = 0;
      let chars = 0;
      for (let j = i; j < lrcLines.length && lrcLines[j].start < e - 0.8; j++) {
        count++;
        chars += lrcLines[j].text.length;
      }
      const bonus = lrcLines[i].start >= 18 ? 1.15 : 1.0;
      const score = (count * 16 + Math.min(chars, 260)) * bonus;
      if (score > bestScore) {
        bestScore = score;
        bestStart = s;
      }
    }
    windowStart = Math.max(0, Math.round(bestStart * 10) / 10);
  }

  const endBound = windowStart + duration;
  const picked = lrcLines.filter((r) => r.start >= windowStart - 0.4 && r.start < endBound - 0.5);
  const source = picked.length >= 2 ? picked : lrcLines.slice(0, 12);
  const base = picked.length >= 2 ? windowStart : Math.max(0, source[0].start - 0.35);

  const lines = source.map((r, idx) => {
    const start = clamp(r.start - base, 0.15, Math.max(0.2, duration - 0.7));
    const nextRaw = source[idx + 1] ? source[idx + 1].start - base : duration - 0.35;
    const end = clamp(Math.min(nextRaw - 0.06, start + Math.max(2.2, r.text.length * 0.11)), start + 0.5, duration - 0.2);
    return { text: r.text, start, end };
  });

  return { lines, windowStart: base };
}

/* ---------------------------------------------------- AI Audio & Rhythm Sync */

async function encodeCompactSyncAudio(audioPath, duration, tmpDir) {
  const compactAudio = path.join(tmpDir, `sync-${Date.now().toString(36)}.mp3`);
  await runFfmpeg([
    "-y",
    "-hide_banner",
    "-loglevel",
    "error",
    "-i",
    audioPath,
    "-t",
    String(duration),
    "-ac",
    "1",
    "-ar",
    "16000",
    "-b:a",
    "32k",
    compactAudio,
  ]);
  try {
    const audioBuf = await fs.readFile(compactAudio);
    if (!audioBuf.length || audioBuf.length > 4 * 1024 * 1024) return null;
    return audioBuf;
  } finally {
    await fs.unlink(compactAudio).catch(() => {});
  }
}

/**
 * Listens directly to an audio clip (<=30s) via Gemini multimodal audio routing
 * and transcribes sung lyrics with per-phrase [start, end] timestamps.
 */
export async function transcribeTimedLyricsFromAudio({ audioPath, duration, tmpDir }) {
  if (!audioPath) return null;
  try {
    const audioBuf = await encodeCompactSyncAudio(audioPath, duration, tmpDir);
    if (!audioBuf) return null;

    const prompt = [
      `Listen carefully to the sung vocals and melody in this ${duration.toFixed(1)}-second music clip.`,
      `Transcribe EVERY sung lyric phrase in its original language (Indonesian/English/Japanese/etc.) with accurate start and end timestamps (in seconds, to 0.1s precision) matching when the singer actually sings each phrase.`,
      `Break into short natural musical phrases (3 to 8 words per line). Skip purely instrumental intro/outro silence.`,
      `Return ONLY valid JSON: {"title":"short song or phrase title","lines":[{"text":"...","start":1.2,"end":3.8}]}`,
      `Rules: 0 <= start < end <= ${duration.toFixed(2)}, strictly non-decreasing start times, no markdown fences.`,
    ].join("\n");

    const { text: rawOut, model } = await routeAudio({
      audioBuffer: audioBuf,
      mimeType: "audio/mp3",
      prompt,
      json: true,
      temperature: 0.15,
    });

    const match = rawOut.match(/\{[\s\S]*\}/);
    if (!match) return null;
    const parsed = JSON.parse(match[0]);
    const rawLines = Array.isArray(parsed?.lines) ? parsed.lines : [];
    if (!rawLines.length) return null;

    const result = [];
    let cursor = 0.05;
    for (const item of rawLines.slice(0, 24)) {
      const text = String(item?.text || "").trim();
      const sRaw = Number(item?.start);
      const eRaw = Number(item?.end);
      if (!text || !Number.isFinite(sRaw) || !Number.isFinite(eRaw)) continue;
      const start = clamp(sRaw, cursor, Math.max(cursor, duration - 0.5));
      const end = clamp(Math.max(eRaw, start + 0.45), start + 0.45, duration - 0.1);
      result.push({ text, start, end });
      cursor = Math.min(duration - 0.4, end + 0.02);
    }

    if (!result.length) return null;
    return {
      title: String(parsed?.title || "").trim(),
      lines: result,
      model,
    };
  } catch {
    return null;
  }
}

export async function alignLyricsWithGemini({ audioPath, plainLines, duration, tmpDir }) {
  if (!audioPath || !plainLines.length) return null;

  try {
    const audioBuf = await encodeCompactSyncAudio(audioPath, duration, tmpDir);
    if (!audioBuf) return null;

    const numbered = plainLines.map((line, i) => `${i}: ${line}`).join("\n");
    const prompt = [
      `Listen carefully to the vocals, melody, and pauses in this ${duration.toFixed(1)}-second music clip.`,
      `Align each numbered lyric line to the exact start and end second when the vocalist sings that phrase (respecting instrumental gaps and holds).`,
      `Return ONLY valid JSON: an array of objects [{"i":0,"start":0.5,"end":3.2}, ...] for every index 0..${plainLines.length - 1}.`,
      `Rules: 0 <= start < end <= ${duration.toFixed(2)}, strictly non-decreasing start times, no markdown fences, no commentary.`,
      `Lines:\n${numbered}`,
    ].join("\n");

    const { text: rawOut } = await routeAudio({
      audioBuffer: audioBuf,
      mimeType: "audio/mp3",
      prompt,
      json: true,
      temperature: 0.1,
    });

    const match = rawOut.match(/\[[\s\S]*\]/);
    if (!match) return null;
    const parsed = JSON.parse(match[0]);
    if (!Array.isArray(parsed) || parsed.length < Math.min(2, plainLines.length)) return null;

    const byIdx = new Map();
    for (const item of parsed) {
      const idx = Number(item?.i);
      const start = Number(item?.start);
      const end = Number(item?.end);
      if (Number.isInteger(idx) && idx >= 0 && idx < plainLines.length && Number.isFinite(start) && Number.isFinite(end)) {
        byIdx.set(idx, { start, end });
      }
    }
    if (byIdx.size < Math.ceil(plainLines.length * 0.6)) return null;

    const result = [];
    let cursor = 0.1;
    for (let i = 0; i < plainLines.length; i++) {
      const hit = byIdx.get(i);
      const remaining = plainLines.length - i;
      const fallbackSlot = Math.max(0.6, (duration - 0.3 - cursor) / remaining);
      let s = hit ? clamp(hit.start, cursor, Math.max(cursor, duration - 0.55)) : cursor;
      let e = hit ? clamp(hit.end, s + 0.4, duration - 0.15) : clamp(s + fallbackSlot * 0.9, s + 0.4, duration - 0.15);
      if (e <= s + 0.25) e = Math.min(duration - 0.1, s + 0.5);
      result.push({ text: plainLines[i], start: s, end: e });
      cursor = Math.min(duration - 0.4, e + 0.03);
    }
    return result;
  } catch {
    return null;
  }
}

/**
 * Summarizes local FFmpeg audioEnergy into compact 0.5s buckets so text LLMs
 * (Dahl / DeepSeek / Claude / Gemini) can see real silences, intros, and vocal peaks.
 */
export function summarizeAudioEnergyTimeline(energy, fps = LK_FPS) {
  if (!energy || !energy.length) return "";
  const stepFrames = Math.max(1, Math.round(fps * 0.5));
  const buckets = [];
  for (let f = 0; f < energy.length; f += stepFrames) {
    let sum = 0;
    let n = 0;
    for (let j = f; j < Math.min(energy.length, f + stepFrames); j++) {
      sum += energy[j];
      n++;
    }
    const avg = n ? sum / n : 0;
    const sec = (f / fps).toFixed(1);
    const tag = avg < 0.14 ? "quiet" : avg > 0.62 ? "peak" : "mid";
    buckets.push(`${sec}s:${avg.toFixed(2)}(${tag})`);
  }
  return buckets.join(" ");
}

/**
 * Strips non-sung section labels like [Chorus], [Verse 1], (Instrumental).
 */
export function filterSingableLines(lines) {
  return (lines || [])
    .map((l) => String(l || "").trim())
    .filter((l) => l && !/^(?:\[[^\]]{1,30}\]|\((?:intro|outro|chorus|verse|bridge|instrumental|music)\))$/i.test(l));
}

/**
 * Fallback musical rhythm estimator via active text AI Router (Dahl / Gemini / DeepSeek / Claude)
 * guided by real 0.5s FFmpeg audio energy peaks when audio-level AI is unavailable or rate-limited.
 */
export async function estimateMusicalTimingsWithAi(plainLines, duration, energy = null) {
  const cleanLines = filterSingableLines(plainLines);
  if (!cleanLines.length) return null;
  try {
    const numbered = cleanLines.map((l, i) => `${i}: ${l}`).join("\n");
    const energyMap = summarizeAudioEnergyTimeline(energy, LK_FPS);
    const prompt = [
      `Align these ${cleanLines.length} sung lyric lines neatly inside a ${duration.toFixed(1)}-second music clip.`,
      energyMap
        ? `Real audio energy envelope every 0.5s (0.00=silence, 1.00=loud vocal/beat): ${energyMap}\nSkip 'quiet' intro/outro regions and place vocal lines cleanly on 'mid'/'peak' active windows.`
        : `Estimate natural sung phrasing with syllable cadence and short breaths between lines.`,
      `Return ONLY valid JSON: {"lines":[{"i":0,"start":0.4,"end":3.1}]}`,
      `Rules: 0 <= start < end <= ${(duration - 0.15).toFixed(2)}, strictly increasing starts, no commentary.`,
      numbered,
    ].join("\n");

    const { text, provider, model } = await routeText({ prompt, json: true, temperature: 0.15, timeoutMs: 20000 });
    const match = text.match(/\{[\s\S]*\}/);
    if (!match) return null;
    const parsed = JSON.parse(match[0]);
    const list = Array.isArray(parsed?.lines) ? parsed.lines : [];
    if (list.length < Math.ceil(cleanLines.length * 0.7)) return null;

    const byIdx = new Map();
    for (const item of list) {
      const i = Number(item?.i);
      const s = Number(item?.start);
      const e = Number(item?.end);
      if (Number.isInteger(i) && i >= 0 && i < cleanLines.length && Number.isFinite(s) && Number.isFinite(e)) {
        byIdx.set(i, { s, e });
      }
    }

    const out = [];
    let cur = 0.15;
    for (let i = 0; i < cleanLines.length; i++) {
      const hit = byIdx.get(i);
      const rem = cleanLines.length - i;
      const slot = Math.max(0.5, (duration - 0.3 - cur) / rem);
      const start = hit ? clamp(hit.s, cur, Math.max(cur, duration - 0.55)) : cur;
      const end = hit ? clamp(hit.e, start + 0.4, duration - 0.12) : clamp(start + slot * 0.9, start + 0.4, duration - 0.12);
      out.push({ text: cleanLines[i], start, end });
      cur = Math.min(duration - 0.4, end + 0.03);
    }
    return { lines: out, provider, model };
  } catch {
    return null;
  }
}

/**
 * Gently nudges lyric starts off dead silence onto nearby vocal/beat energy onsets.
 */
export function snapTimingsToAudioEnergy(timedLines, energy, fps, duration) {
  if (!energy || !energy.length || !timedLines.length) return timedLines;
  return timedLines.map((line, idx) => {
    const f0 = clamp(Math.floor(line.start * fps), 0, energy.length - 1);
    if (energy[f0] >= 0.18) return line;
    const maxLook = Math.min(energy.length - 1, f0 + Math.round(fps * 0.4));
    for (let f = f0 + 1; f <= maxLook; f++) {
      if (energy[f] >= 0.22) {
        const snappedStart = f / fps;
        const nextLimit = timedLines[idx + 1] ? timedLines[idx + 1].start - 0.15 : duration - 0.2;
        if (snappedStart < line.end - 0.35 && snappedStart < nextLimit) {
          return { ...line, start: snappedStart };
        }
        break;
      }
    }
    return line;
  });
}

export function buildProportionalTimings(plainLines, duration) {
  const clean = plainLines.map((l) => String(l || "").trim()).filter(Boolean);
  if (!clean.length) return [];
  const lead = Math.min(0.45, duration * 0.04);
  const tail = Math.min(0.55, duration * 0.05);
  const usable = Math.max(1.5, duration - lead - tail);
  const weights = clean.map((l) => Math.max(6, l.length + l.split(/\s+/).length * 2.5));
  const totalW = weights.reduce((a, b) => a + b, 0);

  let cur = lead;
  return clean.map((text, idx) => {
    const slot = (weights[idx] / totalW) * usable;
    const start = cur;
    const end = Math.min(duration - 0.2, start + Math.max(0.45, slot * 0.92));
    cur += slot;
    return { text, start, end };
  });
}

/* ------------------------------------------- Multi-Language Code Formatter */

function toIdent(str, style = "camel", fallback = "laguKita") {
  const words = String(str || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9\s]/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 3);
  if (!words.length) return fallback;
  const joined =
    style === "snake"
      ? words.map((w) => w.toLowerCase()).join("_")
      : words.map((w, i) => (i === 0 ? w.toLowerCase() : w[0].toUpperCase() + w.slice(1).toLowerCase())).join("");
  return /^[a-zA-Z_]/.test(joined) ? joined : `_${joined}`;
}

function tokenizeWords(text) {
  return String(text || "").trim().split(/\s+/).filter(Boolean);
}

/**
 * Splits overly long lyric lines (> 34 chars) into two balanced timed chunks
 * so every code line fits comfortably inside the tilted editor viewport.
 */
function splitLongTimedLines(timedLines) {
  const out = [];
  for (const item of timedLines) {
    const words = tokenizeWords(item.text);
    if (!words.length) continue;
    if (item.text.length <= 34 || words.length <= 4) {
      out.push(item);
      continue;
    }
    const mid = Math.ceil(words.length / 2);
    const left = words.slice(0, mid).join(" ");
    const right = words.slice(mid).join(" ");
    const ratio = clamp(left.length / Math.max(1, left.length + right.length), 0.35, 0.65);
    const splitT = item.start + (item.end - item.start) * ratio;
    out.push({ text: left, start: item.start, end: splitT - 0.02 });
    out.push({ text: right, start: splitT, end: item.end });
  }
  return out;
}

const CODE_VERBS = ["sing", "feel", "whisper", "echo", "hold", "drift", "pulse", "fade"];
const CODE_OBJS = ["heart", "mind", "ocean", "breeze", "memory", "night", "soul", "rain"];
const POPUP_BANK = [
  "whisper", "wander", "wave", "wait", "warmth", "wonder", "without", "wish",
  "remember", "return", "rain", "reach", "rest", "release", "replay",
  "silence", "shadow", "signal", "stay", "still", "star", "spark",
  "always", "alone", "async", "await", "after", "alive",
  "forever", "fade", "feel", "falling", "flame", "float",
  "midnight", "memory", "moment", "mirror", "moon", "melody",
  "heart", "hold", "home", "horizon", "haze", "hush",
  "closer", "calling", "cloud", "cold", "const", "catch",
  "dream", "drift", "dark", "deep", "distance", "dawn",
];

function makeAutocompleteItems(word) {
  const clean = String(word || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const prefix = clean.slice(0, 2);
  const picks = [];
  if (clean) picks.push({ kind: "f", label: clean, detail: "lyric()" });
  for (const w of POPUP_BANK) {
    if (picks.length >= 4) break;
    if (w !== clean && (!prefix || w.startsWith(prefix[0]))) {
      picks.push({ kind: picks.length === 1 ? "v" : "m", label: w, detail: "str" });
    }
  }
  for (const w of POPUP_BANK) {
    if (picks.length >= 4) break;
    if (!picks.some((p) => p.label === w)) {
      picks.push({ kind: "v", label: w, detail: "var" });
    }
  }
  return picks.slice(0, 4);
}

/**
 * Generates language-specific VSCode syntax lines per theme (`ts`, `py`, `js`, `rs`)
 * so each theme genuinely looks like a different codebase & editor style.
 */
export function buildCodeDocument(timedLines, title = "LirikKode", lang = "ts") {
  const snake = lang === "py" || lang === "rs";
  const fnName = toIdent(title, snake ? "snake" : "camel", snake ? "lirik_kode" : "lirikKode");
  const normalized = splitLongTimedLines(timedLines);
  const docLines = [];

  // Language-authentic header
  if (lang === "py") {
    docLines.push({
      lineNo: 1,
      indent: 0,
      isLyric: false,
      start: 0,
      end: 0.3,
      tokens: [
        { text: "async ", kind: "keyword" },
        { text: "def ", kind: "keyword" },
        { text: fnName, kind: "fn" },
        { text: "() -> ", kind: "punct" },
        { text: "None", kind: "type" },
        { text: ":", kind: "punct" },
      ],
      wordSlots: [],
    });
  } else if (lang === "js") {
    docLines.push({
      lineNo: 1,
      indent: 0,
      isLyric: false,
      start: 0,
      end: 0.3,
      tokens: [
        { text: "export const ", kind: "keyword" },
        { text: fnName, kind: "fn" },
        { text: " = ", kind: "operator" },
        { text: "async ", kind: "keyword" },
        { text: "() => {", kind: "punct" },
      ],
      wordSlots: [],
    });
  } else if (lang === "rs") {
    docLines.push({
      lineNo: 1,
      indent: 0,
      isLyric: false,
      start: 0,
      end: 0.3,
      tokens: [
        { text: "pub fn ", kind: "keyword" },
        { text: fnName, kind: "fn" },
        { text: "() -> ", kind: "punct" },
        { text: "Pulse", kind: "type" },
        { text: " {", kind: "punct" },
      ],
      wordSlots: [],
    });
  } else {
    docLines.push({
      lineNo: 1,
      indent: 0,
      isLyric: false,
      start: 0,
      end: 0.3,
      tokens: [
        { text: "async function ", kind: "keyword" },
        { text: fnName, kind: "fn" },
        { text: "(): ", kind: "punct" },
        { text: "Promise", kind: "type" },
        { text: "<void> {", kind: "punct" },
      ],
      wordSlots: [],
    });
  }

  normalized.forEach((item, idx) => {
    const words = tokenizeWords(item.text);
    if (!words.length) return;

    const firstWord = words[0];
    const restWords = words.slice(1);
    const varIdent = toIdent(firstWord, snake ? "snake" : "camel", `line_${idx + 1}`);
    const verb = CODE_VERBS[idx % CODE_VERBS.length];
    const obj = CODE_OBJS[idx % CODE_OBJS.length];
    const pattern = idx % 5;

    const tokens = [];
    const wordTokenIndices = [];

    const pushWords = (wordList, kind = "string", quoteChar = '"') => {
      if (quoteChar) tokens.push({ text: quoteChar, kind: "string" });
      wordList.forEach((w, wi) => {
        const tokIdx = tokens.length;
        tokens.push({ text: w, kind, isWord: true, wordText: w });
        wordTokenIndices.push(tokIdx);
        if (wi < wordList.length - 1) tokens.push({ text: " ", kind });
      });
      if (quoteChar) tokens.push({ text: quoteChar, kind: "string" });
    };

    const indentSpaces = pattern === 2 ? "    " : "  ";
    tokens.push({ text: indentSpaces, kind: "punct" });

    if (lang === "py") {
      if (pattern === 0 && restWords.length >= 1) {
        const idIdx = tokens.length;
        tokens.push({ text: varIdent, kind: "ident", isWord: true, wordText: firstWord });
        wordTokenIndices.push(idIdx);
        tokens.push({ text: " = f", kind: "operator" });
        pushWords(restWords, "string", '"');
      } else if (pattern === 1) {
        tokens.push({ text: "await ", kind: "keyword" });
        tokens.push({ text: `${obj}.${verb}`, kind: "fn" });
        tokens.push({ text: "(", kind: "punct" });
        pushWords(words, "string", '"');
        tokens.push({ text: ")", kind: "punct" });
      } else if (pattern === 2) {
        tokens.push({ text: "yield ", kind: "keyword" });
        pushWords(words, "string", '"');
      } else if (pattern === 3 && restWords.length >= 1) {
        tokens.push({ text: "if ", kind: "keyword" });
        const idIdx = tokens.length;
        tokens.push({ text: varIdent, kind: "ident", isWord: true, wordText: firstWord });
        wordTokenIndices.push(idIdx);
        tokens.push({ text: ": ", kind: "punct" });
        tokens.push({ text: "echo(", kind: "fn" });
        pushWords(restWords, "string", '"');
        tokens.push({ text: ")", kind: "punct" });
      } else {
        tokens.push({ text: "# ", kind: "comment" });
        pushWords(words, "comment", "");
      }
    } else if (lang === "rs") {
      if (pattern === 0 && restWords.length >= 1) {
        tokens.push({ text: "let mut ", kind: "keyword" });
        const idIdx = tokens.length;
        tokens.push({ text: varIdent, kind: "ident", isWord: true, wordText: firstWord });
        wordTokenIndices.push(idIdx);
        tokens.push({ text: " = ", kind: "operator" });
        pushWords(restWords, "string", '"');
        tokens.push({ text: ";", kind: "punct" });
      } else if (pattern === 1) {
        tokens.push({ text: "pulse!", kind: "fn" });
        tokens.push({ text: "(", kind: "punct" });
        pushWords(words, "string", '"');
        tokens.push({ text: ");", kind: "punct" });
      } else if (pattern === 2 && restWords.length >= 1) {
        tokens.push({ text: "match ", kind: "keyword" });
        const idIdx = tokens.length;
        tokens.push({ text: varIdent, kind: "ident", isWord: true, wordText: firstWord });
        wordTokenIndices.push(idIdx);
        tokens.push({ text: " => ", kind: "operator" });
        pushWords(restWords, "string", '"');
        tokens.push({ text: ",", kind: "punct" });
      } else if (pattern === 3) {
        tokens.push({ text: "beat::", kind: "type" });
        tokens.push({ text: verb, kind: "fn" });
        tokens.push({ text: "(", kind: "punct" });
        pushWords(words, "string", '"');
        tokens.push({ text: ");", kind: "punct" });
      } else {
        tokens.push({ text: "//! ", kind: "comment" });
        pushWords(words, "comment", "");
      }
    } else if (lang === "js") {
      if (pattern === 0 && restWords.length >= 1) {
        tokens.push({ text: "let ", kind: "keyword" });
        const idIdx = tokens.length;
        tokens.push({ text: varIdent, kind: "ident", isWord: true, wordText: firstWord });
        wordTokenIndices.push(idIdx);
        tokens.push({ text: " = ", kind: "operator" });
        pushWords(restWords, "string", "`");
        tokens.push({ text: ";", kind: "punct" });
      } else if (pattern === 1) {
        tokens.push({ text: "breeze.", kind: "ident" });
        tokens.push({ text: verb, kind: "fn" });
        tokens.push({ text: "(", kind: "punct" });
        pushWords(words, "string", "`");
        tokens.push({ text: ");", kind: "punct" });
      } else if (pattern === 2) {
        tokens.push({ text: "return ", kind: "keyword" });
        pushWords(words, "string", '"');
        tokens.push({ text: ";", kind: "punct" });
      } else if (pattern === 3 && restWords.length >= 1) {
        tokens.push({ text: "const ", kind: "keyword" });
        const idIdx = tokens.length;
        tokens.push({ text: varIdent, kind: "ident", isWord: true, wordText: firstWord });
        wordTokenIndices.push(idIdx);
        tokens.push({ text: " = () => ", kind: "operator" });
        pushWords(restWords, "string", '"');
        tokens.push({ text: ";", kind: "punct" });
      } else {
        tokens.push({ text: "/* ", kind: "comment" });
        pushWords(words, "comment", "");
        tokens.push({ text: " */", kind: "comment" });
      }
    } else {
      // TypeScript (sinematik)
      if (pattern === 0 && restWords.length >= 1) {
        tokens.push({ text: "const ", kind: "keyword" });
        const idIdx = tokens.length;
        tokens.push({ text: varIdent, kind: "ident", isWord: true, wordText: firstWord });
        wordTokenIndices.push(idIdx);
        tokens.push({ text: ": ", kind: "punct" }, { text: "string", kind: "type" }, { text: " = ", kind: "operator" });
        pushWords(restWords, "string", '"');
        tokens.push({ text: ";", kind: "punct" });
      } else if (pattern === 1) {
        tokens.push({ text: "await ", kind: "keyword" }, { text: obj, kind: "ident" }, { text: ".", kind: "punct" }, { text: verb, kind: "fn" }, { text: "(", kind: "punct" });
        pushWords(words, "string", '"');
        tokens.push({ text: ");", kind: "punct" });
      } else if (pattern === 2 && restWords.length >= 1) {
        tokens.push({ text: "if ", kind: "keyword" }, { text: "(", kind: "punct" });
        const idIdx = tokens.length;
        tokens.push({ text: varIdent, kind: "ident", isWord: true, wordText: firstWord });
        wordTokenIndices.push(idIdx);
        tokens.push({ text: ") ", kind: "punct" }, { text: "return ", kind: "keyword" });
        pushWords(restWords, "string", '"');
        tokens.push({ text: ";", kind: "punct" });
      } else if (pattern === 3) {
        tokens.push({ text: "I", kind: "ident" }, { text: ".", kind: "punct" }, { text: verb, kind: "fn" }, { text: "(", kind: "punct" });
        pushWords(words, "string", '"');
        tokens.push({ text: ");", kind: "punct" });
      } else {
        tokens.push({ text: "// ", kind: "comment" });
        pushWords(words, "comment", "");
      }
    }

    // Reserve first 12% of line duration for fast prefix code typing, then map spoken words cleanly
    const lineSpan = Math.max(0.35, item.end - item.start);
    const prefixDur = Math.min(0.18, lineSpan * 0.12);
    const wordsSpan = Math.max(0.25, lineSpan - prefixDur);
    const wWeights = wordTokenIndices.map((ti) => Math.max(2, tokens[ti].text.length + 1.4));
    const sumW = wWeights.reduce((a, b) => a + b, 0);
    let tCur = item.start + prefixDur;
    const wordSlots = wordTokenIndices.map((tokIdx, wi) => {
      const dt = (wWeights[wi] / sumW) * wordsSpan;
      const wText = tokens[tokIdx].wordText || tokens[tokIdx].text;
      const slot = {
        tokIdx,
        start: tCur,
        end: tCur + dt,
        word: wText,
        popup: makeAutocompleteItems(wText),
      };
      tCur += dt;
      return slot;
    });

    docLines.push({
      lineNo: docLines.length + 1,
      indent: indentSpaces.length,
      isLyric: true,
      start: item.start,
      end: item.end,
      prefixEnd: item.start + prefixDur,
      tokens,
      wordSlots,
    });
  });

  if (lang !== "py") {
    const lastEnd = docLines[docLines.length - 1]?.end || 5;
    docLines.push({
      lineNo: docLines.length + 1,
      indent: 0,
      isLyric: false,
      start: lastEnd + 0.05,
      end: lastEnd + 1,
      tokens: [{ text: "}", kind: "punct" }],
      wordSlots: [],
    });
  }

  return { fnName, lines: docLines };
}

/* --------------------------------------------------- Pre-rendered Line Cache */

const FONT_SIZE = 28;
const LINE_HEIGHT = 64;
const ACTIVITY_W = 54;
const GUTTER_W = 122; // includes activity bar + line number gutter
const CODE_START_X = GUTTER_W + 18;
const LINE_PAD_Y = 14;

function buildLineSprites(doc, theme) {
  const probeCtx = createCanvas(16, 16).getContext("2d");
  probeCtx.font = monoCss(FONT_SIZE, false);
  const boldProbeCtx = createCanvas(16, 16).getContext("2d");
  boldProbeCtx.font = monoCss(FONT_SIZE, true);
  const charW = probeCtx.measureText("M").width || 16.8;

  let maxLineW = 900;

  const measured = doc.lines.map((line) => {
    let x = CODE_START_X;
    let col = 1;
    const boxes = line.tokens.map((tok) => {
      const bold = tok.kind === "keyword" || tok.kind === "fn";
      const m = (bold ? boldProbeCtx : probeCtx).measureText(tok.text);
      const w = Math.max(1, m.width);
      const box = { ...tok, x, w, bold, colStart: col, charCount: tok.text.length };
      x += w;
      col += tok.text.length;
      return box;
    });
    const totalW = Math.ceil(x + 80);
    if (totalW > maxLineW) maxLineW = totalW;
    return { ...line, boxes, totalW, totalChars: col - 1 };
  });

  const sprites = measured.map((line) => {
    const cw = Math.min(2600, Math.max(960, line.totalW + 40));
    const ch = LINE_HEIGHT + LINE_PAD_Y * 2;
    const baseY = LINE_PAD_Y + LINE_HEIGHT * 0.66;

    // Pre-render code text only (gutter number drawn live so active number glows!)
    const sharpCanvas = createCanvas(cw, ch);
    const sctx = sharpCanvas.getContext("2d");
    sctx.textBaseline = "alphabetic";
    sctx.textAlign = "left";

    for (const box of line.boxes) {
      sctx.font = monoCss(FONT_SIZE, box.bold);
      sctx.fillStyle = theme.syntax[box.kind] || "#ffffff";
      sctx.fillText(box.text, box.x, baseY);
    }

    const blurCanvas = createCanvas(cw, ch);
    const bctx = blurCanvas.getContext("2d");
    bctx.drawImage(sharpCanvas, 0, 0);
    const img = bctx.getImageData(0, 0, cw, ch);
    // Subtle 1px defocus so older code/lyric lines stay readable instead of fading out
    boxBlur(img.data, cw, ch, 1, 1);
    bctx.putImageData(img, 0, 0);

    return {
      ...line,
      cw,
      ch,
      baseY,
      charW,
      sharpCanvas,
      blurCanvas,
    };
  });

  return { sprites, maxLineW, charW };
}

/* --------------------------------------------------- Particles & Decorators */

function createParticles(mode, count) {
  const list = [];
  for (let i = 0; i < count; i++) {
    const seed = (i * 1.6180339887) % 1;
    list.push({
      x: ((i * 197.3) % 1) * LK_WIDTH,
      y: ((i * 311.7) % 1) * LK_HEIGHT,
      r: mode === "bokeh" ? 32 + seed * 76 : mode === "leaves" ? 10 + seed * 16 : mode === "sparks" ? 2 + seed * 4.5 : 4 + seed * 13,
      speed: mode === "bokeh" ? 12 + seed * 18 : mode === "sparks" ? 80 + seed * 140 : 28 + seed * 50,
      phase: seed * Math.PI * 2,
      alpha: mode === "bokeh" ? 0.08 + seed * 0.13 : 0.24 + seed * 0.48,
      rot: seed * Math.PI * 2,
      rotSpeed: (seed - 0.5) * 2.1,
    });
  }
  return list;
}

function drawBackground(ctx, theme, t, beat) {
  const grad = ctx.createLinearGradient(0, 0, LK_WIDTH * 0.4, LK_HEIGHT);
  grad.addColorStop(0, rgba(theme.bgTop, 1));
  grad.addColorStop(1, rgba(theme.bgBot, 1));
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, LK_WIDTH, LK_HEIGHT);

  const pulse = theme.beatMode ? 0.14 + beat * 0.38 : 0.2 + Math.sin(t * 0.85) * 0.04;
  const g1x = LK_WIDTH * (0.25 + Math.sin(t * 0.35) * 0.12);
  const g1y = LK_HEIGHT * (0.24 + Math.cos(t * 0.28) * 0.09);
  const g1 = ctx.createRadialGradient(g1x, g1y, 10, g1x, g1y, 480);
  g1.addColorStop(0, rgba(theme.glowA, pulse));
  g1.addColorStop(1, rgba(theme.glowA, 0));
  ctx.fillStyle = g1;
  ctx.fillRect(0, 0, LK_WIDTH, LK_HEIGHT);

  const g2x = LK_WIDTH * (0.78 + Math.cos(t * 0.31) * 0.1);
  const g2y = LK_HEIGHT * (0.74 + Math.sin(t * 0.27) * 0.09);
  const g2 = ctx.createRadialGradient(g2x, g2y, 10, g2x, g2y, 500);
  g2.addColorStop(0, rgba(theme.glowB, pulse * 0.85));
  g2.addColorStop(1, rgba(theme.glowB, 0));
  ctx.fillStyle = g2;
  ctx.fillRect(0, 0, LK_WIDTH, LK_HEIGHT);

  if (theme.id === "bawahair") {
    ctx.save();
    for (let i = 0; i < 4; i++) {
      const rx = 80 + i * 195 + Math.sin(t * 0.65 + i * 1.4) * 38;
      const rw = 60 + (i % 2) * 38;
      const rg = ctx.createLinearGradient(rx, 0, rx - 150, LK_HEIGHT * 0.86);
      rg.addColorStop(0, "rgba(125, 211, 252, 0.14)");
      rg.addColorStop(1, "rgba(125, 211, 252, 0)");
      ctx.fillStyle = rg;
      ctx.beginPath();
      ctx.moveTo(rx, 0);
      ctx.lineTo(rx + rw, 0);
      ctx.lineTo(rx + rw - 175, LK_HEIGHT * 0.9);
      ctx.lineTo(rx - 175, LK_HEIGHT * 0.9);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  } else if (theme.id === "sinematik") {
    // Subtle top cinema anamorphic lens flare streak
    ctx.save();
    const fx = LK_WIDTH * (0.5 + Math.sin(t * 0.45) * 0.25);
    const fg = ctx.createLinearGradient(fx - 260, 120, fx + 260, 120);
    fg.addColorStop(0, rgba(theme.glowA, 0));
    fg.addColorStop(0.5, rgba(theme.glowA, 0.16));
    fg.addColorStop(1, rgba(theme.glowA, 0));
    ctx.fillStyle = fg;
    ctx.fillRect(0, 114, LK_WIDTH, 12);
    ctx.restore();
  }
}

function drawParticles(ctx, theme, particles, t, beat) {
  ctx.save();
  for (const p of particles) {
    if (theme.particles === "bokeh") {
      const x = (p.x + Math.sin(t * 0.42 + p.phase) * 36 + LK_WIDTH) % LK_WIDTH;
      const y = (p.y - t * p.speed + LK_HEIGHT * 4) % LK_HEIGHT;
      const g = ctx.createRadialGradient(x, y, 0, x, y, p.r);
      g.addColorStop(0, rgba(theme.glowA, p.alpha));
      g.addColorStop(1, rgba(theme.glowA, 0));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, p.r, 0, Math.PI * 2);
      ctx.fill();
    } else if (theme.particles === "bubbles") {
      const y = ((p.y - t * p.speed + LK_HEIGHT * 10) % (LK_HEIGHT + 40)) - 20;
      const x = p.x + Math.sin(t * 1.5 + p.phase) * 22;
      ctx.strokeStyle = rgba(theme.accent, p.alpha * 0.85);
      ctx.fillStyle = rgba(theme.accent, p.alpha * 0.15);
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(x, y, p.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = white(p.alpha * 0.9);
      ctx.beginPath();
      ctx.arc(x - p.r * 0.3, y - p.r * 0.3, Math.max(1.2, p.r * 0.22), 0, Math.PI * 2);
      ctx.fill();
    } else if (theme.particles === "leaves") {
      const wind = Math.sin(t * 0.9 + p.phase) * 58;
      const y = ((p.y + t * p.speed) % (LK_HEIGHT + 70)) - 35;
      const x = ((p.x + wind + t * 24) % (LK_WIDTH + 70)) - 35;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(p.rot + t * p.rotSpeed);
      ctx.fillStyle = rgba(theme.accent, p.alpha * 0.72);
      ctx.shadowColor = rgba(theme.accent, 0.55);
      ctx.shadowBlur = 10;
      ctx.beginPath();
      ctx.moveTo(0, -p.r);
      ctx.quadraticCurveTo(p.r * 0.85, 0, 0, p.r);
      ctx.quadraticCurveTo(-p.r * 0.85, 0, 0, -p.r);
      ctx.fill();
      // Center leaf vein
      ctx.shadowBlur = 0;
      ctx.strokeStyle = rgba([220, 252, 231], p.alpha * 0.55);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, -p.r * 0.75);
      ctx.lineTo(0, p.r * 0.75);
      ctx.stroke();
      ctx.restore();
    } else if (theme.particles === "rain") {
      // Moody diagonal twilight rain streaks
      const speed = 260 + (p.speed % 160);
      const len = 24 + p.r * 5;
      const y = ((p.y + t * speed) % (LK_HEIGHT + 120)) - 60;
      const x = ((p.x - t * speed * 0.22 + LK_WIDTH * 12) % (LK_WIDTH + 100)) - 50;
      const rg = ctx.createLinearGradient(x, y, x - len * 0.22, y + len);
      rg.addColorStop(0, rgba(theme.accent, 0));
      rg.addColorStop(1, rgba(theme.accent, p.alpha * 0.65));
      ctx.strokeStyle = rg;
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x - len * 0.22, y + len);
      ctx.stroke();
    }
  }
  ctx.restore();
}

function drawUnderwaterHud(ctx, theme, t, beat) {
  const now = new Date();
  const mm = now.getMonth() + 1;
  const dd = now.getDate();
  const days = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];

  ctx.save();
  ctx.translate(30, 38);
  ctx.transform(1, 0, -0.12, 1, 0, 0);

  roundRect(ctx, 0, 0, 186, 56, 8);
  ctx.fillStyle = "rgba(4, 18, 36, 0.76)";
  ctx.fill();
  ctx.strokeStyle = rgba(theme.accent, 0.58);
  ctx.lineWidth = 1.6;
  ctx.stroke();

  ctx.fillStyle = "#e0f2fe";
  ctx.font = uiCss(25, true);
  ctx.fillText(`${mm}/${dd}`, 14, 36);
  ctx.fillStyle = rgba(theme.accent, 0.95);
  ctx.font = uiCss(16, true);
  ctx.fillText(days[now.getDay()], 96, 35);

  // Mini live equalizer bars inside HUD
  for (let i = 0; i < 4; i++) {
    const h = 6 + Math.abs(Math.sin(t * 7 + i * 1.3)) * (10 + beat * 12);
    ctx.fillStyle = rgba(theme.accent, 0.85);
    ctx.fillRect(146 + i * 7, 38 - h, 4, h);
  }

  roundRect(ctx, 10, 62, 156, 26, 6);
  ctx.fillStyle = rgba(theme.accent, 0.2);
  ctx.fill();
  ctx.fillStyle = "#bae6fd";
  ctx.font = monoCss(13, true);
  const pulseDot = Math.sin(t * 5) > 0 ? "●" : "○";
  ctx.fillText(`${pulseDot} DARK HOUR`, 20, 79);
  ctx.restore();
}

function drawIntellisensePopup(ctx, theme, x, y, items, appearT) {
  if (!items || !items.length || appearT <= 0.02) return;
  const anim = easeOutCubic(appearT);
  const w = 236;
  const rowH = 31;
  const h = items.length * rowH + 14;

  ctx.save();
  ctx.globalAlpha = anim;
  ctx.translate(x, y + (1 - anim) * 10);

  roundRect(ctx, 0, 0, w, h, 8);
  ctx.fillStyle = "rgba(7, 18, 32, 0.94)";
  ctx.shadowColor = rgba(theme.accent, 0.38);
  ctx.shadowBlur = 18;
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = rgba(theme.accent, 0.5);
  ctx.lineWidth = 1.2;
  ctx.stroke();

  items.forEach((it, idx) => {
    const ry = 7 + idx * rowH;
    if (idx === 0) {
      roundRect(ctx, 6, ry, w - 12, rowH - 2, 5);
      ctx.fillStyle = rgba(theme.pillBg, 0.34);
      ctx.fill();
    }
    ctx.fillStyle = idx === 0 ? rgba(theme.accent, 1) : "rgba(180,210,235,0.65)";
    ctx.font = monoCss(14, true);
    ctx.fillText(it.kind, 14, ry + 20);

    ctx.fillStyle = idx === 0 ? "#ffffff" : "rgba(220,235,248,0.72)";
    ctx.font = monoCss(15, idx === 0);
    ctx.fillText(it.label.slice(0, 15), 36, ry + 20);

    ctx.textAlign = "right";
    ctx.fillStyle = "rgba(160,190,215,0.5)";
    ctx.font = monoCss(12, false);
    ctx.fillText(it.detail, w - 12, ry + 20);
    ctx.textAlign = "left";
  });

  ctx.restore();
}

function drawHoverTypeHint(ctx, theme, x, y, word, appearT) {
  if (!word || appearT <= 0.02) return;
  const anim = easeOutCubic(appearT);
  const label = `(lyric) ${word.slice(0, 16)}: string`;
  ctx.save();
  ctx.font = monoCss(14, false);
  const tw = ctx.measureText(label).width;
  const w = Math.max(150, tw + 26);
  const h = 34;

  ctx.globalAlpha = anim;
  // Place cleanly below the active line (empty workspace area, never covers previous lyric line)
  ctx.translate(x, y + (1 - anim) * 8);

  roundRect(ctx, 0, 0, w, h, 8);
  ctx.fillStyle = "rgba(9, 26, 16, 0.93)";
  ctx.shadowColor = rgba(theme.accent, 0.35);
  ctx.shadowBlur = 14;
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = rgba(theme.accent, 0.52);
  ctx.lineWidth = 1.2;
  ctx.stroke();

  ctx.fillStyle = "#bbf7d0";
  ctx.fillText(label, 13, 22);
  ctx.restore();
}

function drawActiveWordHighlight(ctx, theme, box, lineY, slotAge, slotProg, beatPunch) {
  const padX = 9;
  const padY = 7;
  const pillW = box.w + padX * 2;
  const pillH = FONT_SIZE + padY * 2;
  const pillX = box.x - padX;
  const pillY = lineY + LINE_HEIGHT * 0.66 - FONT_SIZE - padY + 4;

  ctx.save();
  if (theme.highlightStyle === "cinemaPill") {
    // Soft glowing rose pill + animated underline sweep
    const pop = 0.92 + easeOutCubic(slotAge) * 0.08;
    ctx.translate(pillX + pillW * 0.5, pillY + pillH * 0.5);
    ctx.scale(pop, pop);
    roundRect(ctx, -pillW * 0.5, -pillH * 0.5, pillW, pillH, 10);
    ctx.fillStyle = rgba(theme.pillBg, 0.28);
    ctx.shadowColor = rgba(theme.accent, 0.85);
    ctx.shadowBlur = 22;
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = rgba(theme.pillBorder, 0.72);
    ctx.lineWidth = 1.4;
    ctx.stroke();
    // Underline sweep
    const sweepW = box.w * easeOutCubic(slotProg);
    ctx.fillStyle = rgba(theme.pillBorder, 0.95);
    roundRect(ctx, -box.w * 0.5, pillH * 0.5 - 4, Math.max(4, sweepW), 3, 2);
    ctx.fill();
  } else if (theme.highlightStyle === "bracketsBox") {
    // Crisp VSCode selection box with glowing cyan corner brackets
    roundRect(ctx, pillX, pillY, pillW, pillH, 4);
    ctx.fillStyle = rgba(theme.pillBg, 0.3);
    ctx.shadowColor = rgba(theme.accent, 0.8);
    ctx.shadowBlur = 18;
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = rgba(theme.pillBorder, 0.65);
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // Corner brackets
    const b = 8;
    ctx.strokeStyle = rgba(theme.pillBorder, 1);
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(pillX, pillY + b); ctx.lineTo(pillX, pillY); ctx.lineTo(pillX + b, pillY);
    ctx.moveTo(pillX + pillW - b, pillY); ctx.lineTo(pillX + pillW, pillY); ctx.lineTo(pillX + pillW, pillY + b);
    ctx.moveTo(pillX, pillY + pillH - b); ctx.lineTo(pillX, pillY + pillH); ctx.lineTo(pillX + b, pillY + pillH);
    ctx.moveTo(pillX + pillW - b, pillY + pillH); ctx.lineTo(pillX + pillW, pillY + pillH); ctx.lineTo(pillX + pillW, pillY + pillH - b);
    ctx.stroke();
  } else if (theme.highlightStyle === "matchaTape") {
    // Organic glowing highlighter tape that sweeps left-to-right across the word
    const sweepW = Math.max(18, pillW * easeOutCubic(Math.min(1, slotAge * 1.4)));
    roundRect(ctx, pillX, pillY + 3, sweepW, pillH - 4, 12);
    const grad = ctx.createLinearGradient(pillX, pillY, pillX + pillW, pillY + pillH);
    grad.addColorStop(0, rgba(theme.pillBg, 0.42));
    grad.addColorStop(1, rgba(theme.glowB, 0.22));
    ctx.fillStyle = grad;
    ctx.shadowColor = rgba(theme.accent, 0.72);
    ctx.shadowBlur = 18;
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = rgba(theme.pillBorder, 0.65);
    ctx.lineWidth = 1.3;
    ctx.stroke();
  } else {
    // amberGlow (Senja Hujan): warm glass pill with soft golden radial halo & clean border
    const pop = 0.94 + easeOutCubic(slotAge) * 0.06;
    ctx.translate(pillX + pillW * 0.5, pillY + pillH * 0.5);
    ctx.scale(pop, pop);
    roundRect(ctx, -pillW * 0.5, -pillH * 0.5, pillW, pillH, 9);
    const grad = ctx.createLinearGradient(-pillW * 0.5, -pillH * 0.5, pillW * 0.5, pillH * 0.5);
    grad.addColorStop(0, rgba(theme.pillBg, 0.34));
    grad.addColorStop(1, rgba(theme.glowB, 0.22));
    ctx.fillStyle = grad;
    ctx.shadowColor = rgba(theme.accent, 0.78);
    ctx.shadowBlur = 20;
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = rgba(theme.pillBorder, 0.85);
    ctx.lineWidth = 1.6;
    ctx.stroke();
  }
  ctx.restore();
}

function drawVsCodeChrome(ctx, theme, doc, sprites, activeIdx, panelW, panelH) {
  const panelX = 0;
  const topChromeY = -104;
  const fullH = panelH + 220;

  // Seamless full-bleed dark VSCode workspace (extends far right — never clips!)
  ctx.fillStyle = theme.editorBg;
  roundRect(ctx, panelX, topChromeY, panelW, fullH, 16);
  ctx.fill();

  // Left VSCode Activity Bar
  ctx.save();
  ctx.beginPath();
  roundRect(ctx, panelX, topChromeY, ACTIVITY_W, fullH, 16);
  ctx.clip();
  ctx.fillStyle = theme.sidebarBg;
  ctx.fillRect(panelX, topChromeY, ACTIVITY_W, fullH);
  ctx.restore();

  // Subtle top border + sidebar divider + gutter divider
  ctx.strokeStyle = theme.borderLine;
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(panelX + ACTIVITY_W, topChromeY);
  ctx.lineTo(panelX + ACTIVITY_W, topChromeY + fullH);
  ctx.moveTo(panelX + GUTTER_W, topChromeY + 46);
  ctx.lineTo(panelX + GUTTER_W, topChromeY + fullH);
  ctx.stroke();

  // Minimalist Activity Bar icons (Explorer, Search, Git)
  const iconX = panelX + 18;
  ctx.strokeStyle = "rgba(255,255,255,0.42)";
  ctx.lineWidth = 1.6;
  // Active explorer bar indicator
  ctx.fillStyle = rgba(theme.accent, 0.95);
  ctx.fillRect(panelX + 1, topChromeY + 60, 3, 26);
  // File icon
  ctx.strokeRect(iconX, topChromeY + 63, 16, 20);
  // Search circle
  ctx.beginPath();
  ctx.arc(iconX + 8, topChromeY + 114, 7, 0, Math.PI * 2);
  ctx.moveTo(iconX + 13, topChromeY + 119);
  ctx.lineTo(iconX + 18, topChromeY + 124);
  ctx.stroke();
  // Branch icon
  ctx.beginPath();
  ctx.arc(iconX + 5, topChromeY + 154, 3, 0, Math.PI * 2);
  ctx.arc(iconX + 14, topChromeY + 168, 3, 0, Math.PI * 2);
  ctx.moveTo(iconX + 5, topChromeY + 157);
  ctx.lineTo(iconX + 5, topChromeY + 170);
  ctx.stroke();

  // Top Tab Bar
  ctx.fillStyle = theme.tabIdleBg;
  ctx.fillRect(panelX + ACTIVITY_W, topChromeY, panelW - ACTIVITY_W, 46);

  // macOS traffic lights in top-left corner of Activity Bar
  const dots = ["#ff5f57", "#febc2e", "#28c840"];
  dots.forEach((c, i) => {
    ctx.fillStyle = c;
    ctx.beginPath();
    ctx.arc(panelX + 14 + i * 13, topChromeY + 23, 4.2, 0, Math.PI * 2);
    ctx.fill();
  });

  // Active VSCode File Tab
  const tabX = panelX + ACTIVITY_W;
  const tabW = Math.max(220, doc.fnName.length * 10 + 110);
  ctx.fillStyle = theme.tabActiveBg;
  ctx.fillRect(tabX, topChromeY, tabW, 46);
  // Colored top accent bar on active tab
  ctx.fillStyle = rgba(theme.accent, 0.92);
  ctx.fillRect(tabX, topChromeY, tabW, 2.5);

  // Language badge inside tab
  ctx.fillStyle = theme.langBadgeColor;
  ctx.font = monoCss(12, true);
  ctx.fillText(theme.langBadge, tabX + 14, topChromeY + 28);
  ctx.fillStyle = "rgba(255,255,255,0.9)";
  ctx.font = monoCss(14, false);
  ctx.fillText(`${doc.fnName}.${theme.ext}`, tabX + 40, topChromeY + 28);
  // Modified unsaved dot
  ctx.fillStyle = rgba(theme.accent, 0.9);
  ctx.beginPath();
  ctx.arc(tabX + tabW - 18, topChromeY + 23, 3.8, 0, Math.PI * 2);
  ctx.fill();

  // Inactive neighbor tab
  const tab2X = tabX + tabW + 2;
  ctx.fillStyle = "rgba(255,255,255,0.34)";
  ctx.font = monoCss(13, false);
  ctx.fillText(`theme.config.${theme.ext}`, tab2X + 18, topChromeY + 28);

  // Breadcrumb bar beneath tabs
  ctx.fillStyle = "rgba(255,255,255,0.34)";
  ctx.font = monoCss(13, false);
  ctx.fillText(`src  ›  lyrics  ›  ${doc.fnName}.${theme.ext}  ›  ${doc.fnName}()`, CODE_START_X, topChromeY + 72);

  // Subtle horizontal separator below breadcrumb
  ctx.strokeStyle = theme.borderLine;
  ctx.beginPath();
  ctx.moveTo(panelX + ACTIVITY_W, topChromeY + 46);
  ctx.lineTo(panelX + panelW, topChromeY + 46);
  ctx.stroke();

  // Subtle VSCode vertical indent guides (2-space and 4-space guides)
  const sp2 = 33.6;
  ctx.strokeStyle = theme.indentGuide;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(CODE_START_X + sp2, 0);
  ctx.lineTo(CODE_START_X + sp2, sprites.length * LINE_HEIGHT);
  ctx.moveTo(CODE_START_X + sp2 * 2, 0);
  ctx.lineTo(CODE_START_X + sp2 * 2, sprites.length * LINE_HEIGHT);
  ctx.stroke();

  // Active line band extending seamlessly across the infinite workspace
  ctx.fillStyle = rgba(theme.accent, theme.beatMode ? 0.11 : 0.085);
  ctx.fillRect(panelX + ACTIVITY_W, activeIdx * LINE_HEIGHT - 3, panelW - ACTIVITY_W, LINE_HEIGHT);
  // Left active-line indicator strip
  ctx.fillStyle = rgba(theme.accent, 0.92);
  ctx.fillRect(panelX + ACTIVITY_W, activeIdx * LINE_HEIGHT - 3, 3.5, LINE_HEIGHT);
}

function drawVsCodeStatusBar(ctx, theme, title, artist, activeLineNo, activeCol, t, safeDur) {
  const barH = 40;
  const barY = LK_HEIGHT - barH;

  ctx.save();
  ctx.fillStyle = theme.statusBarBg;
  ctx.fillRect(0, barY, LK_WIDTH, barH);

  // Top playback progress line
  ctx.fillStyle = "rgba(255,255,255,0.12)";
  ctx.fillRect(0, barY, LK_WIDTH, 2.5);
  ctx.fillStyle = rgba(theme.accent, 0.95);
  ctx.fillRect(0, barY, LK_WIDTH * clamp(t / safeDur), 2.5);

  // Left: git branch + track name
  ctx.fillStyle = rgba(theme.accent, 0.95);
  ctx.font = monoCss(13, true);
  ctx.fillText("main*", 18, barY + 25);

  ctx.fillStyle = "rgba(255,255,255,0.72)";
  ctx.font = uiCss(13, false);
  const foot = artist ? `${title} — ${artist}` : title;
  ctx.fillText(foot.slice(0, 34), 76, barY + 25);

  // Right: live Ln/Col + language
  ctx.textAlign = "right";
  ctx.fillStyle = "rgba(255,255,255,0.78)";
  ctx.font = monoCss(13, false);
  ctx.fillText(`Ln ${activeLineNo}, Col ${activeCol}   ${theme.langName}`, LK_WIDTH - 18, barY + 25);
  ctx.restore();
}

/* ------------------------------------------------------------ Main Renderer */

export async function renderLirikKodeVideo({
  timedLines,
  title = "LirikKode",
  artist = "",
  themeKey = "sinematik",
  duration = 20,
  audioPath = null,
  precomputedEnergy = null,
  tmpDir,
}) {
  await loadMonoFonts();

  const theme = resolveTheme(themeKey);
  const safeDur = clamp(Number(duration) || 20, LK_MIN_DURATION, LK_MAX_DURATION);
  let energy = precomputedEnergy || null;
  if (!energy && audioPath) {
    try {
      energy = await audioEnergy(audioPath, safeDur, LK_FPS);
    } catch { }
  }

  const syncedLines = snapTimingsToAudioEnergy(timedLines, energy, LK_FPS, safeDur);
  const doc = buildCodeDocument(syncedLines, title, theme.lang);
  const { sprites, maxLineW } = buildLineSprites(doc, theme);
  const panelW = Math.max(2800, maxLineW + 1400);
  const panelH = sprites.length * LINE_HEIGHT + 120;
  const particles = createParticles(theme.particles, theme.particles === "bokeh" ? 16 : 32);

  const mainCanvas = createCanvas(LK_WIDTH, LK_HEIGHT);
  const ctx = mainCanvas.getContext("2d");

  let camX = CODE_START_X + 180;
  let camY = LINE_HEIGHT * 1.2;
  let camZoom = 1.15;
  let camAngle = 0;

  const findActiveState = (t) => {
    let activeIdx = 1;
    for (let i = 1; i < sprites.length; i++) {
      if (t >= sprites[i].start - 0.08) activeIdx = i;
    }
    const line = sprites[activeIdx] || sprites[0];
    let activeSlot = null;
    if (line?.wordSlots?.length) {
      for (const slot of line.wordSlots) {
        if (t >= slot.start) activeSlot = slot;
      }
    }
    return { activeIdx, line, activeSlot };
  };

  /**
   * Computes authentic live-coding caret X & column so every character types in smoothly:
   * prefix code syntax types in rapidly, then each spoken lyric word types character-by-character.
   */
  const computeTypingState = (sp, activeSlot, t) => {
    if (!sp.isLyric || !sp.wordSlots.length) {
      const last = sp.boxes[sp.boxes.length - 1];
      return {
        revealX: sp.cw,
        cursorX: last ? last.x + last.w + 3 : CODE_START_X,
        col: sp.totalChars + 1,
      };
    }

    const firstSlot = sp.wordSlots[0];
    const firstWordBox = sp.boxes[firstSlot.tokIdx];

    // Phase 1: fast typing of leading code syntax before first lyric word
    if (t < firstSlot.start && firstWordBox) {
      const p = clamp((t - sp.start) / Math.max(0.05, firstSlot.start - sp.start));
      const x = mix(CODE_START_X, firstWordBox.x, easeOutCubic(p));
      const col = Math.max(1, Math.round((x - CODE_START_X) / sp.charW) + 1);
      return { revealX: x, cursorX: x, col };
    }

    // Phase 2: typing spoken words synced cleanly to active word slot
    if (activeSlot && sp.boxes[activeSlot.tokIdx]) {
      const box = sp.boxes[activeSlot.tokIdx];
      const slotProg = clamp((t - activeSlot.start) / Math.max(0.06, activeSlot.end - activeSlot.start));
      const lineProg = clamp((t - sp.start) / Math.max(0.2, sp.end - sp.start));

      // Character-stepped feel blended smoothly for crisp IDE typing look
      const chars = Math.max(1, box.charCount);
      const typedChars = Math.min(chars, Math.max(1, Math.ceil(easeInOutSine(slotProg) * chars)));
      const frac = typedChars / chars;
      let cursorX = box.x + box.w * frac;
      let col = box.colStart + typedChars;

      // Once final word completes, type trailing punctuation (`";`, `);`)
      const isLastSlot = activeSlot === sp.wordSlots[sp.wordSlots.length - 1];
      if (isLastSlot && lineProg > 0.9) {
        const tailP = clamp((lineProg - 0.9) / 0.1);
        const lastBox = sp.boxes[sp.boxes.length - 1];
        const endX = lastBox ? lastBox.x + lastBox.w + 2 : cursorX;
        cursorX = mix(box.x + box.w, endX, easeOutCubic(tailP));
        col = sp.totalChars + 1;
      }

      return { revealX: Math.min(sp.cw, cursorX + 1), cursorX: cursorX + 2, col };
    }

    return { revealX: CODE_START_X, cursorX: CODE_START_X, col: 1 };
  };

  const drawScene = (targetCtx, frameIdx) => {
    const t = frameIdx / LK_FPS;
    const rawEnergy = energy ? energy[Math.min(energy.length - 1, frameIdx)] : 0.25 + 0.15 * Math.sin(t * 4);
    const beatPunch = rawEnergy * 0.25;

    drawBackground(targetCtx, theme, t, beatPunch);
    drawParticles(targetCtx, theme, particles, t, beatPunch);

    const { activeIdx, line, activeSlot } = findActiveState(t);
    const typing = computeTypingState(line, activeSlot, t);

    // Per-theme distinct camera framing & angles
    let targetX = typing.cursorX - 40;
    let targetY = activeIdx * LINE_HEIGHT + LINE_HEIGHT * 0.45;
    if (activeSlot && line?.boxes?.[activeSlot.tokIdx]) {
      const box = line.boxes[activeSlot.tokIdx];
      targetX = mix(box.x + box.w * 0.5, typing.cursorX, 0.35);
    }

    let targetAngle = -0.14;
    let targetZoom = 1.15;
    let offsetY = 0;

    if (theme.cameraStyle === "dollySweep") {
      // Sinematik: wide sweeping dolly arc from right (+7°) to left (-9°)
      targetAngle = Math.sin(t * 0.28 + 0.4) * 0.14 - 0.02;
      targetZoom = 1.09 + Math.sin(t * 0.45) * 0.07;
    } else if (theme.cameraStyle === "underwaterFloat") {
      // Bawah Air: steep diagonal underwater angle with buoyant bobbing
      targetAngle = -0.24 + Math.sin(t * 0.7) * 0.04;
      targetZoom = 1.2 + Math.cos(t * 0.5) * 0.04;
      offsetY = Math.sin(t * 1.1) * 14;
    } else if (theme.cameraStyle === "breezeTiltRight") {
      // Daun: opposite right-leaning angle (+9.5°) with airy float
      targetAngle = 0.165 + Math.cos(t * 0.6) * 0.035;
      const lineAge = clamp((t - line.start) / 0.45);
      targetZoom = 1.11 + easeOutCubic(lineAge) * 0.08;
      offsetY = Math.cos(t * 0.85) * 10;
    } else {
      // Senja Hujan: clean near-level intimate macro glide with gentle musical breathing (zero shake/flip)
      targetAngle = Math.sin(t * 0.38) * 0.06;
      targetZoom = 1.19 + rawEnergy * 0.04 + Math.sin(t * 0.55) * 0.025;
      offsetY = Math.sin(t * 0.75) * 8;
    }

    const follow = frameIdx === 0 ? 1 : 0.14;
    camX = mix(camX, targetX, follow);
    camY = mix(camY, targetY, follow);
    camZoom = mix(camZoom, targetZoom, frameIdx === 0 ? 1 : 0.14);
    camAngle = mix(camAngle, targetAngle, frameIdx === 0 ? 1 : 0.1);

    targetCtx.save();
    targetCtx.translate(LK_WIDTH * 0.48, LK_HEIGHT * 0.47 + offsetY);
    targetCtx.rotate(camAngle);
    targetCtx.scale(camZoom, camZoom);
    targetCtx.translate(-camX, -camY);

    // Seamless VSCode Workspace Chrome (no right edge clipping!)
    drawVsCodeChrome(targetCtx, theme, doc, sprites, activeIdx, panelW, panelH);

    // Render lines: past lines already typed (soft depth blur), active line live-typed, future lines hidden!
    for (let i = 0; i <= activeIdx && i < sprites.length; i++) {
      const sp = sprites[i];
      const dist = activeIdx - i;
      if (dist > 14) continue;

      const lineY = i * LINE_HEIGHT;
      const drawY = lineY - LINE_PAD_Y;

      // Live VSCode gutter line number
      targetCtx.save();
      targetCtx.font = monoCss(19, i === activeIdx);
      targetCtx.fillStyle = i === activeIdx ? theme.gutterActive : theme.gutter;
      targetCtx.globalAlpha = i === activeIdx ? 1 : clamp(0.82 - dist * 0.04, 0.4, 0.82);
      targetCtx.textAlign = "right";
      targetCtx.fillText(String(sp.lineNo).padStart(2, "0"), GUTTER_W - 16, lineY + LINE_HEIGHT * 0.64);
      targetCtx.restore();

      if (i === activeIdx) {
        // Active word highlight shape (unique per theme!)
        if (activeSlot && sp.boxes[activeSlot.tokIdx]) {
          const box = sp.boxes[activeSlot.tokIdx];
          const slotAge = clamp((t - activeSlot.start) / 0.16);
          const slotProg = clamp((t - activeSlot.start) / Math.max(0.08, activeSlot.end - activeSlot.start));
          drawActiveWordHighlight(targetCtx, theme, box, lineY, slotAge, slotProg, beatPunch);
        }

        // Character-accurate live typing clip
        targetCtx.save();
        targetCtx.beginPath();
        targetCtx.rect(CODE_START_X - 4, drawY, Math.max(0, typing.revealX - (CODE_START_X - 4)), sp.ch);
        targetCtx.clip();
        targetCtx.drawImage(sp.sharpCanvas, 0, drawY);
        targetCtx.restore();

        // Crisp glowing IDE typing caret
        const caretAlpha = 0.5 + 0.5 * Math.abs(Math.sin(t * 7.5));
        targetCtx.save();
        targetCtx.fillStyle = rgba(theme.cursor, caretAlpha);
        targetCtx.shadowColor = rgba(theme.cursor, 0.95);
        targetCtx.shadowBlur = 12;
        roundRect(targetCtx, typing.cursorX, lineY + 12, 3.2, 36, 2);
        targetCtx.fill();
        targetCtx.restore();

        // Theme-specific IDE popup (Bawah Air = IntelliSense dropdown below; Daun = Hover type-hint above)
        if (activeSlot && sp.boxes[activeSlot.tokIdx]) {
          const box = sp.boxes[activeSlot.tokIdx];
          const appearT = clamp((t - activeSlot.start) / 0.16);
          if (theme.popupStyle === "intellisense") {
            drawIntellisensePopup(targetCtx, theme, box.x - 4, lineY + LINE_HEIGHT - 4, activeSlot.popup, appearT);
          } else if (theme.popupStyle === "hoverHint") {
            drawHoverTypeHint(targetCtx, theme, box.x - 4, lineY + LINE_HEIGHT + 2, activeSlot.word, appearT);
          }
        }
      } else {
        // Past lines keep a gentle dim + subtle 1px blur on older lines so text stays clearly visible
        const alpha = dist === 1 ? 0.82 : dist === 2 ? 0.68 : clamp(0.58 - (dist - 3) * 0.035, 0.36, 0.58);
        targetCtx.save();
        targetCtx.globalAlpha = alpha;
        targetCtx.drawImage(dist <= 2 ? sp.sharpCanvas : sp.blurCanvas, 0, drawY);
        targetCtx.restore();
      }
    }

    targetCtx.restore();

    // Theme-specific foreground overlays
    if (theme.showHud) {
      drawUnderwaterHud(targetCtx, theme, t, beatPunch);
    }

    // Subtle cinema letterbox top bar on Sinematik
    if (theme.letterbox) {
      targetCtx.fillStyle = "rgba(5, 2, 10, 0.86)";
      targetCtx.fillRect(0, 0, LK_WIDTH, 42);
    }

    // Soft vignette
    const vig = targetCtx.createRadialGradient(
      LK_WIDTH * 0.5,
      LK_HEIGHT * 0.5,
      LK_WIDTH * 0.34,
      LK_WIDTH * 0.5,
      LK_HEIGHT * 0.5,
      LK_HEIGHT * 0.7
    );
    vig.addColorStop(0, "rgba(0,0,0,0)");
    vig.addColorStop(1, "rgba(0,0,0,0.48)");
    targetCtx.fillStyle = vig;
    targetCtx.fillRect(0, 0, LK_WIDTH, LK_HEIGHT);

    // Sleek live VSCode Status Bar at bottom
    drawVsCodeStatusBar(targetCtx, theme, title, artist, line?.lineNo || 1, typing.col, t, safeDur);

    return beatPunch;
  };

  const outPath = path.join(tmpDir, `lirikkode-${theme.id}.mp4`);

  return pipeRawVideoToMp4({
    width: LK_WIDTH,
    height: LK_HEIGHT,
    fps: LK_FPS,
    duration: safeDur,
    audioPath,
    outPath,
    renderNextFrame: async (f) => {
      drawScene(ctx, f);
      return Buffer.from(ctx.getImageData(0, 0, LK_WIDTH, LK_HEIGHT).data.buffer);
    },
  });
}

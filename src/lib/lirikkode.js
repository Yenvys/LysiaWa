import { createCanvas, GlobalFonts } from "@napi-rs/canvas";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import DATA_PATHS from "../paths.js";
import { routeAudio, routeText } from "./aiRouter.js";
import { renderNeon3dLirikVideo } from "./lirikkode-neon3d.js";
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
  malam: {
    id: "malam",
    label: "Malam Berbintang",
    lang: "kt",
    langName: "Kotlin",
    langBadge: "KT",
    langBadgeColor: "#a78bfa",
    ext: "kt",
    bgTop: [2, 4, 13],
    bgBot: [9, 15, 36],
    editorBg: "rgba(5, 8, 20, 0.80)",
    sidebarBg: "rgba(3, 5, 14, 0.90)",
    tabActiveBg: "rgba(12, 18, 42, 0.94)",
    tabIdleBg: "rgba(4, 7, 18, 0.72)",
    borderLine: "rgba(147, 197, 253, 0.22)",
    indentGuide: "rgba(129, 140, 248, 0.14)",
    glowA: [129, 140, 248],
    glowB: [56, 189, 248],
    glowC: [253, 224, 71],
    accent: [147, 197, 253],
    pillBg: [79, 70, 229],
    pillBorder: [191, 219, 254],
    cursor: [191, 219, 254],
    gutter: "rgba(148,163,184,0.34)",
    gutterActive: "#bfdbfe",
    statusBarBg: "rgba(6, 10, 24, 0.92)",
    highlightStyle: "starlightCaret",
    cameraStyle: "starlightCinema",
    popupStyle: "none",
    showHud: false,
    letterbox: true,
    particles: "stars",
    beatMode: false,
    syntax: {
      keyword: "#818cf8",
      fn: "#93c5fd",
      type: "#c4b5fd",
      ident: "#f1f5f9",
      string: "#fde68a",
      punct: "#64748b",
      comment: "#64748b",
      operator: "#38bdf8",
    },
  },
  neon3d: {
    id: "neon3d",
    label: "Neon 3D Macro",
    lang: "ts",
    langName: "TypeScript",
    langBadge: "TS",
    langBadgeColor: "#3178c6",
    ext: "ts",
    renderer: "neon3d",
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
  5: "malam",
  malam: "malam",
  malamberbintang: "malam",
  night: "malam",
  midnight: "malam",
  gelap: "malam",
  dark: "malam",
  bintang: "malam",
  star: "malam",
  stars: "malam",
  starry: "malam",
  moon: "malam",
  6: "neon3d",
  neon3d: "neon3d",
  neon: "neon3d",
  macro: "neon3d",
  "3d": "neon3d",
  ide2: "neon3d",
  idelyric: "neon3d",
  idelyric2: "neon3d",
  dof: "neon3d",
  cyber: "neon3d",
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
 * Formats seconds into standard LRC timestamp `[mm:ss.xx]`.
 */
export function formatLrcTimestamp(sec) {
  const safe = Math.max(0, Number(sec) || 0);
  const mins = Math.floor(safe / 60);
  const rem = safe - mins * 60;
  const whole = Math.floor(rem);
  const cs = Math.min(99, Math.round((rem - whole) * 100));
  return `[${String(mins).padStart(2, "0")}:${String(whole).padStart(2, "0")}.${String(cs).padStart(2, "0")}]`;
}

export function formatTimedLinesAsLrc(timedLines = []) {
  return (timedLines || [])
    .filter((l) => l && l.text)
    .map((l) => `${formatLrcTimestamp(l.start)} ${String(l.text).trim()}`)
    .join("\n");
}

/**
 * Summarizes local FFmpeg audioEnergy into 0.25s buckets + detected onset peaks
 * so any text LLM in aiRouter (Dahl / DeepSeek / Claude / Gemini / OpenAI) sees
 * real silences, intros, vocal entrances, and beat peaks.
 */
export function summarizeAudioEnergyTimeline(energy, fps = LK_FPS) {
  if (!energy || !energy.length) return "";
  const stepFrames = Math.max(1, Math.round(fps * 0.25));
  const buckets = [];
  const onsets = [];
  let prevAvg = 0;

  for (let f = 0; f < energy.length; f += stepFrames) {
    let sum = 0;
    let n = 0;
    for (let j = f; j < Math.min(energy.length, f + stepFrames); j++) {
      sum += energy[j];
      n++;
    }
    const avg = n ? sum / n : 0;
    const sec = (f / fps).toFixed(2);
    if (avg - prevAvg >= 0.16 && avg >= 0.24) {
      onsets.push(`${sec}s`);
    }
    prevAvg = avg;
    const tag = avg < 0.14 ? "Q" : avg > 0.62 ? "P" : "M";
    // Emit 0.5s readable steps to keep prompt compact while onsets retain 0.25s precision
    if (Math.round(f / stepFrames) % 2 === 0) {
      buckets.push(`${Number(sec).toFixed(1)}s:${avg.toFixed(2)}(${tag})`);
    }
  }

  const onsetLine = onsets.length ? `\nDetected vocal/beat onsets: ${onsets.slice(0, 32).join(", ")}` : "";
  return `0.5s energy (Q=quiet, M=mid, P=peak): ${buckets.join(" ")}${onsetLine}`;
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
 * guided by real FFmpeg audio energy + onset peaks when audio-level AI is unavailable or rate-limited.
 */
export async function estimateMusicalTimingsWithAi(plainLines, duration, energy = null) {
  const cleanLines = filterSingableLines(plainLines);
  if (!cleanLines.length) return null;
  try {
    const numbered = cleanLines.map((l, i) => `${i}: ${l}`).join("\n");
    const energyMap = summarizeAudioEnergyTimeline(energy, LK_FPS);
    const prompt = [
      `You are a precision music lyric synchronizer. Align these ${cleanLines.length} sung lyric lines to the melody and rhythm inside a ${duration.toFixed(1)}-second audio clip.`,
      energyMap
        ? `Acoustic profile extracted from the actual audio:\n${energyMap}\nSkip quiet (Q) intro/outro gaps and anchor lyric entrances onto detected vocal/beat onsets and mid/peak (M/P) windows.`
        : `Estimate natural sung phrasing with syllable cadence, melody holds, and short breaths between lines.`,
      `Return ONLY valid JSON: {"lines":[{"i":0,"start":0.4,"end":3.1}]}`,
      `Rules: 0 <= start < end <= ${(duration - 0.15).toFixed(2)}, strictly increasing starts, no markdown fences, no commentary.`,
      numbered,
    ].join("\n");

    const { text, provider, model } = await routeText({ prompt, json: true, temperature: 0.15, timeoutMs: 25000 });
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
 * Unified AI Router synced-lyrics generator & aligner (similar to .summarize, powered by aiRouter):
 * 1. Tries multimodal audio listening (`routeAudio`) to align or transcribe directly from the vocals/melody.
 * 2. Fails over cleanly to text `routeText` (Dahl / Gemini / DeepSeek / Claude / OpenAI) guided by the
 *    real FFmpeg 0.25s audio-energy & onset map to align plain lyrics OR compose synced LRC for the song clip.
 */
export async function generateSyncedLyricsWithAi({
  audioPath = null,
  title = "",
  artist = "",
  plainLines = [],
  duration = 20,
  energy = null,
  tmpDir = null,
  allowAudioAi = true,
}) {
  const cleanPlain = filterSingableLines(plainLines);

  // 1. Direct multimodal audio sync/transcription when audio AI is available
  if (allowAudioAi && audioPath && tmpDir) {
    if (cleanPlain.length) {
      const aligned = await alignLyricsWithGemini({ audioPath, plainLines: cleanPlain, duration, tmpDir });
      if (aligned?.length) {
        const snapped = snapTimingsToAudioEnergy(aligned, energy, LK_FPS, duration);
        return {
          lines: snapped,
          title,
          lrc: formatTimedLinesAsLrc(snapped),
          provider: "audio-ai",
          model: "routeAudio",
          label: "AI vocal-sync",
        };
      }
    } else {
      const transcribed = await transcribeTimedLyricsFromAudio({ audioPath, duration, tmpDir });
      if (transcribed?.lines?.length) {
        const snapped = snapTimingsToAudioEnergy(transcribed.lines, energy, LK_FPS, duration);
        return {
          lines: snapped,
          title: transcribed.title || title,
          lrc: formatTimedLinesAsLrc(snapped),
          provider: "audio-ai",
          model: transcribed.model || "routeAudio",
          label: `AI audio (${transcribed.model || "audio"})`,
        };
      }
    }
  }

  // 2. Text AI Router alignment when plain lyrics are available
  if (cleanPlain.length) {
    const rhythm = await estimateMusicalTimingsWithAi(cleanPlain, duration, energy);
    if (rhythm?.lines?.length) {
      const snapped = snapTimingsToAudioEnergy(rhythm.lines, energy, LK_FPS, duration);
      return {
        lines: snapped,
        title,
        lrc: formatTimedLinesAsLrc(snapped),
        provider: rhythm.provider,
        model: rhythm.model,
        label: `AI sync (${rhythm.provider})`,
      };
    }
    return null;
  }

  // 3. Text AI Router synced LRC generation for a known song title + real acoustic rhythm profile
  const songLabel = [title, artist].filter(Boolean).join(" - ").trim();
  if (!songLabel) return null;

  try {
    const energyMap = summarizeAudioEnergyTimeline(energy, LK_FPS);
    const prompt = [
      `You are a music lyric synchronizer. Create accurate synced lyrics for the song "${songLabel}" fitting a ${duration.toFixed(1)}-second highlight/chorus clip.`,
      energyMap
        ? `Real acoustic profile of the clip:\n${energyMap}\nPlace vocal entrances on mid/peak (M/P) windows and detected onsets, skipping quiet (Q) intro/outro gaps.`
        : `Use realistic musical phrasing (6 to 12 short singable lines, 3 to 8 words each) matching the song's natural tempo.`,
      `Write the lyrics in the song's original language (do not translate).`,
      `Return ONLY valid JSON: {"title":"${title || songLabel}","lines":[{"text":"...","start":0.8,"end":3.4}]}`,
      `Rules: 0 <= start < end <= ${(duration - 0.15).toFixed(2)}, strictly non-decreasing starts, no markdown fences, no commentary.`,
    ].join("\n");

    const { text, provider, model } = await routeText({ prompt, json: true, temperature: 0.2, timeoutMs: 28000 });
    const match = text.match(/\{[\s\S]*\}/);
    if (!match) return null;
    const parsed = JSON.parse(match[0]);
    const rawLines = Array.isArray(parsed?.lines) ? parsed.lines : [];
    if (!rawLines.length) return null;

    const result = [];
    let cursor = 0.1;
    for (const item of rawLines.slice(0, 22)) {
      const lineText = String(item?.text || "").trim();
      const sRaw = Number(item?.start);
      const eRaw = Number(item?.end);
      if (!lineText || !Number.isFinite(sRaw) || !Number.isFinite(eRaw)) continue;
      const start = clamp(sRaw, cursor, Math.max(cursor, duration - 0.5));
      const end = clamp(Math.max(eRaw, start + 0.45), start + 0.45, duration - 0.12);
      result.push({ text: lineText, start, end });
      cursor = Math.min(duration - 0.4, end + 0.03);
    }
    if (!result.length) return null;

    const snapped = snapTimingsToAudioEnergy(result, energy, LK_FPS, duration);
    return {
      lines: snapped,
      title: String(parsed?.title || title || songLabel).trim(),
      lrc: formatTimedLinesAsLrc(snapped),
      provider,
      model,
      label: `AI lrc-sync (${provider})`,
    };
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

function computeEnergyFlux(energy) {
  const n = energy?.length || 0;
  const flux = new Float32Array(n);
  for (let i = 1; i < n; i++) {
    const diff = energy[i] - energy[i - 1];
    flux[i] = diff > 0 ? diff : 0;
  }
  return flux;
}

/**
 * Finds the highest-energy / beat-dense highlight window in a full audio track
 * and snaps the start cleanly onto a nearby beat/vocal onset.
 */
export function findBestBeatWindow(fullEnergy, fps, totalSec, targetDur) {
  const dur = clamp(targetDur || 20, LK_MIN_DURATION, Math.min(LK_MAX_DURATION, Math.max(LK_MIN_DURATION, totalSec)));
  if (!fullEnergy || !fullEnergy.length || totalSec <= dur + 1.0) {
    return { startSec: 0, duration: dur };
  }

  const flux = computeEnergyFlux(fullEnergy);
  const winFrames = Math.max(1, Math.round(dur * fps));
  const maxStartFrame = Math.max(0, fullEnergy.length - winFrames);
  if (maxStartFrame <= 0) return { startSec: 0, duration: dur };

  const step = Math.max(1, Math.round(fps * 0.5));
  const skipIntroFrame = totalSec > 45 ? Math.round(totalSec * 0.12 * fps) : 0;
  const skipOutroFrame = totalSec > 45 ? Math.min(maxStartFrame, Math.round((totalSec * 0.9 - dur) * fps)) : maxStartFrame;
  const loFrame = Math.min(skipIntroFrame, maxStartFrame);
  const hiFrame = Math.max(loFrame, skipOutroFrame);

  let bestFrame = loFrame;
  let bestScore = -1;
  for (let s = loFrame; s <= hiFrame; s += step) {
    let eSum = 0;
    let fSum = 0;
    let peaks = 0;
    const end = Math.min(fullEnergy.length, s + winFrames);
    for (let i = s; i < end; i++) {
      const e = fullEnergy[i];
      eSum += e;
      fSum += flux[i];
      if (e > 0.58) peaks++;
    }
    const len = Math.max(1, end - s);
    const avgE = eSum / len;
    const avgF = fSum / len;
    const peakRatio = peaks / len;
    // Favor chorus/drop: sustained energy + rhythmic transients + healthy dynamic peaks
    const score = avgE * 0.55 + avgF * 2.2 + peakRatio * 0.35;
    if (score > bestScore) {
      bestScore = score;
      bestFrame = s;
    }
  }

  // Snap start onto strongest beat/vocal onset within [-1.2s, +1.0s]
  const lookBack = Math.max(0, bestFrame - Math.round(fps * 1.2));
  const lookFwd = Math.min(maxStartFrame, bestFrame + Math.round(fps * 1.0));
  let snapFrame = bestFrame;
  let bestOnset = 0.08;
  for (let f = lookBack; f <= lookFwd; f++) {
    const score = flux[f] * 1.6 + (fullEnergy[f] >= 0.22 ? 0.06 : 0);
    if (score > bestOnset) {
      bestOnset = score;
      snapFrame = f;
    }
  }

  const startSec = clamp(Math.round((snapFrame / fps) * 10) / 10, 0, Math.max(0, totalSec - dur));
  return { startSec, duration: dur };
}

/**
 * Uses aiRouter + full-track FFmpeg energy & optional LRC lines to pick the best
 * chorus/drop crop window aligned to both lyrics and beats. Falls back cleanly to findBestBeatWindow.
 */
export async function chooseAiCropWindow({ fullEnergy, fps = 8, totalSec = 30, targetDur = 22, lrcLines = [], songLabel = "" }) {
  const localBest = findBestBeatWindow(fullEnergy, fps, totalSec, targetDur);
  if (totalSec <= localBest.duration + 1.5) {
    return { ...localBest, viaAi: false };
  }

  try {
    // Build compact 2s energy buckets across full song
    const bucketFrames = Math.max(1, Math.round(fps * 2));
    const energySummary = [];
    for (let f = 0; f < (fullEnergy?.length || 0); f += bucketFrames) {
      let sum = 0;
      let n = 0;
      for (let j = f; j < Math.min(fullEnergy.length, f + bucketFrames); j++) {
        sum += fullEnergy[j];
        n++;
      }
      const sec = Math.round(f / fps);
      const avg = n ? sum / n : 0;
      const tag = avg < 0.18 ? "Q" : avg > 0.62 ? "P" : "M";
      energySummary.push(`${sec}s:${tag}`);
    }

    const lrcDigest = lrcLines.length
      ? lrcLines
          .filter((l) => l.start >= 0 && l.start <= totalSec - 3)
          .slice(0, 60)
          .map((l) => `[${l.start.toFixed(1)}s] ${l.text.slice(0, 48)}`)
          .join("\n")
      : "";

    const prompt = [
      `You are a music video editor choosing the single best ${localBest.duration.toFixed(0)}-second highlight (chorus/hook/beat-drop) from a ${totalSec.toFixed(1)}-second track${songLabel ? ` ("${songLabel}")` : ""}.`,
      energySummary.length ? `2s energy map (Q=quiet, M=mid, P=peak): ${energySummary.slice(0, 120).join(" ")}` : "",
      `Audio-energy heuristic peak starts near ${localBest.startSec.toFixed(1)}s.`,
      lrcDigest ? `Synced lyrics:\n${lrcDigest}` : "",
      `Pick a start time (seconds) where a memorable chorus/hook begins cleanly on a vocal/beat entrance (never mid-word) and fits ${localBest.duration.toFixed(0)}s without cutting off awkwardly.`,
      `Return ONLY valid JSON: {"start": ${localBest.startSec.toFixed(1)}}`,
      `Constraint: 0 <= start <= ${Math.max(0, totalSec - localBest.duration).toFixed(1)}.`,
    ]
      .filter(Boolean)
      .join("\n");

    const { text } = await routeText({ prompt, json: true, temperature: 0.15, timeoutMs: 18000 });
    const match = text.match(/\{[\s\S]*\}/);
    if (!match) return { ...localBest, viaAi: false };
    const parsed = JSON.parse(match[0]);
    const aiStart = Number(parsed?.start);
    if (!Number.isFinite(aiStart)) return { ...localBest, viaAi: false };

    let startSec = clamp(aiStart, 0, Math.max(0, totalSec - localBest.duration));
    // Snap cleanly to the nearest LRC line entrance (minus 0.25s breath) if within 1.5s
    if (lrcLines.length) {
      let closest = null;
      let minDist = 1.5;
      for (const l of lrcLines) {
        const d = Math.abs(l.start - startSec);
        if (d < minDist) {
          minDist = d;
          closest = l;
        }
      }
      if (closest) {
        startSec = clamp(Math.max(0, closest.start - 0.25), 0, Math.max(0, totalSec - localBest.duration));
      }
    }

    return { startSec: Math.round(startSec * 10) / 10, duration: localBest.duration, viaAi: true };
  } catch {
    return { ...localBest, viaAi: false };
  }
}

/**
 * Corrects global YouTube-vs-LRCLIB intro offset (up to ±2.5s) and gently snaps
 * each lyric entrance to the strongest nearby beat/vocal onset peak.
 */
export function refineTimingsToBeat({ timedLines, energy, fps = LK_FPS, duration = 20, allowGlobalShift = true }) {
  if (!timedLines?.length || !energy?.length) return timedLines || [];
  const flux = computeEnergyFlux(energy);
  let lines = timedLines.map((l) => ({ ...l }));

  // 1. Global offset calibration (fixes YouTube intro silence vs LRCLIB timestamps)
  if (allowGlobalShift && lines.length >= 2) {
    const scoreShift = (delta) => {
      let s = 0;
      for (const l of lines) {
        const t = l.start + delta;
        if (t < 0 || t >= duration - 0.2) continue;
        const f = clamp(Math.round(t * fps), 0, energy.length - 1);
        const wLo = Math.max(0, f - 2);
        const wHi = Math.min(energy.length - 1, f + 3);
        let peakFlux = 0;
        let avgE = 0;
        for (let k = wLo; k <= wHi; k++) {
          if (flux[k] > peakFlux) peakFlux = flux[k];
          avgE += energy[k];
        }
        avgE /= wHi - wLo + 1;
        s += peakFlux * 3.0 + (avgE >= 0.2 ? 0.35 : -0.25);
      }
      // Small penalty so we only shift when acoustic alignment genuinely improves
      return s - Math.abs(delta) * 0.14;
    };

    const baseScore = scoreShift(0);
    let bestDelta = 0;
    let bestScore = baseScore;
    for (let d = -2.4; d <= 2.4; d += 0.1) {
      const sc = scoreShift(d);
      if (sc > bestScore) {
        bestScore = sc;
        bestDelta = Math.round(d * 10) / 10;
      }
    }

    if (Math.abs(bestDelta) >= 0.2 && bestScore > baseScore + 0.45) {
      lines = lines.map((l) => {
        const start = clamp(l.start + bestDelta, 0.08, Math.max(0.15, duration - 0.55));
        const end = clamp(l.end + bestDelta, start + 0.4, duration - 0.1);
        return { ...l, start, end };
      });
    }
  }

  // 2. Per-line beat/onset snapping within [-0.20s, +0.32s]
  const backFrames = Math.round(fps * 0.2);
  const fwdFrames = Math.round(fps * 0.32);
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const f0 = clamp(Math.round(l.start * fps), 0, energy.length - 1);
    const minT = i > 0 ? lines[i - 1].start + 0.35 : 0.05;
    const maxT = Math.min(
      l.end - 0.35,
      i + 1 < lines.length ? lines[i + 1].start - 0.12 : duration - 0.25
    );
    if (maxT <= minT) continue;

    const fLo = Math.max(Math.ceil(minT * fps), f0 - backFrames);
    const fHi = Math.min(Math.floor(maxT * fps), f0 + fwdFrames, energy.length - 1);
    let bestF = f0;
    let bestVal = flux[f0] * 1.5 + (energy[f0] >= 0.2 ? 0.08 : 0);

    for (let f = fLo; f <= fHi; f++) {
      const distPenalty = (Math.abs(f - f0) / fps) * 0.18;
      const val = flux[f] * 1.65 + (energy[f] >= 0.22 ? 0.08 : 0) - distPenalty;
      if (val > bestVal + 0.04) {
        bestVal = val;
        bestF = f;
      }
    }
    l.start = Math.round((bestF / fps) * 100) / 100;
    if (i > 0 && lines[i - 1].end > l.start - 0.04) {
      lines[i - 1].end = Math.max(lines[i - 1].start + 0.35, l.start - 0.04);
    }
  }

  return snapTimingsToAudioEnergy(lines, energy, fps, duration);
}

/**
 * Listens to a replied audio clip via routeAudio to identify song title, artist,
 * and a short lyric snippet so we can look up official synced lyrics on LRCLIB.
 */
export async function identifyAudioTrackWithAi({ audioPath, duration = 20, tmpDir }) {
  if (!audioPath || !tmpDir) return null;
  try {
    const sampleDur = clamp(duration, 6, 22);
    const audioBuf = await encodeCompactSyncAudio(audioPath, sampleDur, tmpDir);
    if (!audioBuf) return null;

    const prompt = [
      `Listen to this music clip and identify the exact song if it is a known song.`,
      `Also transcribe 2-3 distinctive lines you hear verbatim in the original language.`,
      `Return ONLY valid JSON: {"title":"Song Title","artist":"Artist Name","snippet":"first distinctive lyric line"}`,
      `If you are NOT sure what song it is, set "title":"" and "artist":"" (never guess randomly).`,
    ].join("\n");

    const { text: rawOut } = await routeAudio({
      audioBuffer: audioBuf,
      mimeType: "audio/mp3",
      prompt,
      json: true,
      temperature: 0.1,
    });

    const match = rawOut.match(/\{[\s\S]*\}/);
    if (!match) return null;
    const parsed = JSON.parse(match[0]);
    const title = String(parsed?.title || "").trim();
    const artist = String(parsed?.artist || "").trim();
    const snippet = String(parsed?.snippet || "").trim();
    if (!title && !snippet) return null;
    return { title, artist, snippet };
  } catch {
    return null;
  }
}

/**
 * Matches an identified lyric snippet against full LRCLIB synced lines to find
 * the exact window that corresponds to a replied audio clip.
 */
export function matchLrclibLinesBySnippet(syncedLines, snippet, clipDuration) {
  if (!syncedLines?.length || !snippet) return null;
  const norm = (s) =>
    String(s || "")
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .replace(/\s+/g, " ")
      .trim();

  const snipWords = norm(snippet).split(" ").filter((w) => w.length >= 3);
  if (snipWords.length < 2) return null;

  let bestIdx = -1;
  let bestScore = 0;
  let bestHits = 0;
  for (let i = 0; i < syncedLines.length; i++) {
    const firstLine = norm(syncedLines[i].text);
    const block = norm(
      syncedLines
        .slice(i, i + 3)
        .map((l) => l.text)
        .join(" ")
    );
    let hits = 0;
    let score = 0;
    for (const w of snipWords) {
      if (firstLine.includes(w)) {
        hits++;
        score += 3;
      } else if (block.includes(w)) {
        hits++;
        score += 1;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestHits = hits;
      bestIdx = i;
    }
  }

  if (bestIdx === -1 || bestHits < Math.max(2, Math.ceil(snipWords.length * 0.45))) return null;
  const anchorStart = Math.max(0, syncedLines[bestIdx].start - 0.35);
  return sliceLrcWindow(syncedLines, anchorStart, clipDuration);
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
  } else if (lang === "kt") {
    docLines.push({
      lineNo: 1,
      indent: 0,
      isLyric: false,
      start: 0,
      end: 0.3,
      tokens: [
        { text: "suspend fun ", kind: "keyword" },
        { text: fnName, kind: "fn" },
        { text: "(): ", kind: "punct" },
        { text: "Starlight", kind: "type" },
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
    } else if (lang === "kt") {
      if (pattern === 0 && restWords.length >= 1) {
        tokens.push({ text: "val ", kind: "keyword" });
        const idIdx = tokens.length;
        tokens.push({ text: varIdent, kind: "ident", isWord: true, wordText: firstWord });
        wordTokenIndices.push(idIdx);
        tokens.push({ text: " = ", kind: "operator" });
        pushWords(restWords, "string", '"');
      } else if (pattern === 1) {
        tokens.push({ text: "launch", kind: "keyword" }, { text: " { ", kind: "punct" }, { text: verb, kind: "fn" }, { text: "(", kind: "punct" });
        pushWords(words, "string", '"');
        tokens.push({ text: ") }", kind: "punct" });
      } else if (pattern === 2 && restWords.length >= 1) {
        tokens.push({ text: "when ", kind: "keyword" }, { text: "(", kind: "punct" });
        const idIdx = tokens.length;
        tokens.push({ text: varIdent, kind: "ident", isWord: true, wordText: firstWord });
        wordTokenIndices.push(idIdx);
        tokens.push({ text: ") -> ", kind: "operator" });
        pushWords(restWords, "string", '"');
      } else if (pattern === 3) {
        tokens.push({ text: "night.", kind: "ident" }, { text: "emit", kind: "fn" }, { text: "(", kind: "punct" });
        pushWords(words, "string", '"');
        tokens.push({ text: ")", kind: "punct" });
      } else {
        tokens.push({ text: "// ★ ", kind: "comment" });
        pushWords(words, "comment", "");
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
    const seed2 = ((i * 2.7182818284) % 1);
    list.push({
      x: ((i * 197.3) % 1) * LK_WIDTH,
      // Concentrate 65% of stars in upper half where the midnight sky sits above the tilted editor
      y:
        mode === "stars" && i % 3 !== 0
          ? ((i * 311.7) % 1) * (LK_HEIGHT * 0.44)
          : ((i * 311.7) % 1) * LK_HEIGHT,
      r:
        mode === "bokeh"
          ? 32 + seed * 76
          : mode === "stars"
            ? 0.8 + seed * 2.5
            : mode === "leaves"
              ? 10 + seed * 16
              : mode === "sparks"
                ? 2 + seed * 4.5
                : 4 + seed * 13,
      speed:
        mode === "bokeh"
          ? 12 + seed * 18
          : mode === "stars"
            ? 3 + seed * 9
            : mode === "sparks"
              ? 80 + seed * 140
              : 28 + seed * 50,
      phase: seed * Math.PI * 2,
      twinkle: 1.4 + seed2 * 3.2,
      bright: seed > 0.86,
      tint: seed2 > 0.72 ? "gold" : seed2 > 0.35 ? "blue" : "white",
      alpha: mode === "bokeh" ? 0.08 + seed * 0.13 : mode === "stars" ? 0.32 + seed * 0.68 : 0.24 + seed * 0.48,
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

  const pulse = theme.beatMode ? 0.14 + beat * 0.38 : 0.2 + Math.sin(t * 0.85) * 0.04 + beat * 0.14;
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

  if (theme.id === "malam") {
    ctx.save();
    // Soft glowing crescent-moon atmospheric halo in upper right sky
    const moonX = LK_WIDTH * (0.78 + Math.sin(t * 0.14) * 0.04);
    const moonY = LK_HEIGHT * 0.12;
    const moonHalo = ctx.createRadialGradient(moonX, moonY, 8, moonX, moonY, 340);
    moonHalo.addColorStop(0, "rgba(224, 242, 254, 0.34)");
    moonHalo.addColorStop(0.25, "rgba(129, 140, 248, 0.18)");
    moonHalo.addColorStop(1, "rgba(129, 140, 248, 0)");
    ctx.fillStyle = moonHalo;
    ctx.fillRect(0, 0, LK_WIDTH, LK_HEIGHT * 0.55);

    // Subtle undulating midnight aurora ribbons
    for (let b = 0; b < 2; b++) {
      const ay = 135 + b * 110 + Math.sin(t * 0.45 + b * 2.1) * 24;
      const ag = ctx.createLinearGradient(0, ay - 70, LK_WIDTH, ay + 90);
      ag.addColorStop(0, "rgba(56, 189, 248, 0)");
      ag.addColorStop(0.35, rgba(b === 0 ? theme.glowA : theme.glowB, 0.11 + beat * 0.12));
      ag.addColorStop(0.7, rgba(b === 0 ? theme.glowB : theme.glowA, 0.09 + beat * 0.08));
      ag.addColorStop(1, "rgba(129, 140, 248, 0)");
      ctx.fillStyle = ag;
      ctx.beginPath();
      ctx.moveTo(0, ay);
      ctx.bezierCurveTo(
        LK_WIDTH * 0.3,
        ay - 65 + Math.sin(t * 0.7 + b) * 32,
        LK_WIDTH * 0.7,
        ay + 55 + Math.cos(t * 0.6 + b) * 30,
        LK_WIDTH,
        ay - 10
      );
      ctx.lineTo(LK_WIDTH, ay + 120);
      ctx.lineTo(0, ay + 120);
      ctx.closePath();
      ctx.fill();
    }

    // Soft feathered diagonal moonlight god-rays (smooth lateral falloff — zero hard polygon edges)
    for (let i = 0; i < 3; i++) {
      const rx = LK_WIDTH * (0.2 + i * 0.32) + Math.sin(t * 0.35 + i * 1.9) * 42;
      const rw = 130 + i * 35;
      ctx.save();
      ctx.translate(rx, -40);
      ctx.rotate(0.24);
      const rg = ctx.createLinearGradient(-rw, 0, rw, 0);
      const peakA = (0.075 + beat * 0.065).toFixed(3);
      rg.addColorStop(0, "rgba(191, 219, 254, 0)");
      rg.addColorStop(0.5, `rgba(191, 219, 254, ${peakA})`);
      rg.addColorStop(1, "rgba(191, 219, 254, 0)");
      ctx.fillStyle = rg;
      ctx.fillRect(-rw, 0, rw * 2, LK_HEIGHT * 0.85);
      ctx.restore();
    }
    ctx.restore();
  } else if (theme.id === "bawahair") {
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
    fg.addColorStop(0.5, rgba(theme.glowA, 0.16 + beat * 0.12));
    fg.addColorStop(1, rgba(theme.glowA, 0));
    ctx.fillStyle = fg;
    ctx.fillRect(0, 114, LK_WIDTH, 12);
    ctx.restore();
  }
}

function drawParticles(ctx, theme, particles, t, beat) {
  ctx.save();
  for (const p of particles) {
    if (theme.particles === "stars") {
      const x = (p.x - t * p.speed * 0.25 + LK_WIDTH * 4) % LK_WIDTH;
      const y = (p.y + Math.sin(t * 0.18 + p.phase) * 4 + LK_HEIGHT) % LK_HEIGHT;
      const tw = 0.38 + 0.62 * (0.5 + 0.5 * Math.sin(t * p.twinkle + p.phase));
      const a = clamp(p.alpha * tw + (p.bright ? beat * 0.25 : 0), 0.08, 1);
      const col = p.tint === "gold" ? [253, 230, 138] : p.tint === "blue" ? [147, 197, 253] : [241, 245, 249];

      ctx.fillStyle = rgba(col, a);
      ctx.beginPath();
      ctx.arc(x, y, p.r, 0, Math.PI * 2);
      ctx.fill();

      if (p.bright) {
        const arm = p.r * (4.2 + beat * 3.5);
        const sg = ctx.createRadialGradient(x, y, 0, x, y, arm * 1.4);
        sg.addColorStop(0, rgba(col, a * 0.55));
        sg.addColorStop(1, rgba(col, 0));
        ctx.fillStyle = sg;
        ctx.beginPath();
        ctx.arc(x, y, arm * 1.4, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = rgba(col, a * 0.72);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x - arm, y);
        ctx.lineTo(x + arm, y);
        ctx.moveTo(x, y - arm);
        ctx.lineTo(x, y + arm);
        ctx.stroke();
      }
    } else if (theme.particles === "bokeh") {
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

  // Periodic cinematic shooting stars across the midnight sky
  if (theme.particles === "stars") {
    for (let m = 0; m < 2; m++) {
      const cycle = 5.2 + m * 2.7;
      const local = (t + m * 2.4) % cycle;
      if (local < 0.85) {
        const p = local / 0.85;
        const startX = LK_WIDTH * (0.68 + m * 0.24);
        const startY = LK_HEIGHT * (0.06 + m * 0.12);
        const curX = startX - p * 430;
        const curY = startY + p * 235;
        const tailLen = 115 * Math.sin(p * Math.PI);
        const tailX = curX + tailLen * 0.88;
        const tailY = curY - tailLen * 0.48;
        const fade = Math.sin(p * Math.PI);

        const mg = ctx.createLinearGradient(curX, curY, tailX, tailY);
        mg.addColorStop(0, `rgba(255, 255, 255, ${(0.95 * fade).toFixed(3)})`);
        mg.addColorStop(0.35, `rgba(191, 219, 254, ${(0.55 * fade).toFixed(3)})`);
        mg.addColorStop(1, "rgba(129, 140, 248, 0)");
        ctx.strokeStyle = mg;
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(curX, curY);
        ctx.lineTo(tailX, tailY);
        ctx.stroke();

        ctx.fillStyle = `rgba(255, 255, 255, ${(fade).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(curX, curY, 2.4, 0, Math.PI * 2);
        ctx.fill();
      }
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

function topLeftRoundedRect(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w, y);
  ctx.lineTo(x + w, y + h);
  ctx.lineTo(x, y + h);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function drawActiveWordHighlight(ctx, theme, box, lineY, slotAge, slotProg, beatPunch, typedWordW, lineIdx = 0) {
  const padX = 7;
  const liveW = clamp(typedWordW ?? box.w, 6, box.w);
  const pillW = liveW + padX * 2;
  const pillH = 40;
  const pillX = box.x - padX;
  const pillY = lineY + 11;

  ctx.save();
  if (theme.highlightStyle === "starlightCaret") {
    // Non-monotonous 3-variation midnight lighting highlight locked to exact typed characters
    const variant = lineIdx % 3;
    const primaryCol = variant === 1 && theme.glowC ? theme.glowC : variant === 2 ? theme.glowB : theme.accent;
    const fillCol = variant === 1 ? [217, 119, 6] : variant === 2 ? [14, 165, 233] : theme.pillBg;

    roundRect(ctx, pillX, pillY, pillW, pillH, 7);
    const grad = ctx.createLinearGradient(pillX, pillY, pillX + pillW, pillY + pillH);
    grad.addColorStop(0, rgba(fillCol, 0.14));
    grad.addColorStop(0.75, rgba(fillCol, 0.34 + beatPunch * 0.18));
    grad.addColorStop(1, rgba(primaryCol, 0.42 + beatPunch * 0.2));
    ctx.fillStyle = grad;
    ctx.shadowColor = rgba(primaryCol, 0.72);
    ctx.shadowBlur = 18;
    ctx.fill();
    ctx.shadowBlur = 0;

    if (variant === 0) {
      // Crisp silver-indigo top & bottom luminous underline tracking the caret
      ctx.strokeStyle = rgba(primaryCol, 0.55);
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.fillStyle = rgba(primaryCol, 0.96);
      roundRect(ctx, pillX + 2, pillY + pillH - 3, Math.max(6, pillW - 4), 2.5, 2);
      ctx.fill();
    } else if (variant === 1) {
      // Warm dramatic lantern-gold rim + soft horizontal glow beam
      ctx.strokeStyle = rgba(primaryCol, 0.75);
      ctx.lineWidth = 1.4;
      ctx.stroke();
      const beam = ctx.createLinearGradient(pillX, pillY + pillH * 0.5, pillX + pillW + 46, pillY + pillH * 0.5);
      beam.addColorStop(0, rgba(primaryCol, 0));
      beam.addColorStop(0.8, rgba(primaryCol, 0.16));
      beam.addColorStop(1, rgba(primaryCol, 0));
      ctx.fillStyle = beam;
      ctx.fillRect(pillX, pillY - 3, pillW + 46, pillH + 6);
    } else {
      // Aurora cyan micro-brackets around the actively typed token
      const b = 7;
      ctx.strokeStyle = rgba(primaryCol, 0.92);
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(pillX, pillY + b); ctx.lineTo(pillX, pillY); ctx.lineTo(pillX + b, pillY);
      ctx.moveTo(pillX, pillY + pillH - b); ctx.lineTo(pillX, pillY + pillH); ctx.lineTo(pillX + b, pillY + pillH);
      ctx.moveTo(pillX + pillW - b, pillY); ctx.lineTo(pillX + pillW, pillY); ctx.lineTo(pillX + pillW, pillY + b);
      ctx.moveTo(pillX + pillW - b, pillY + pillH); ctx.lineTo(pillX + pillW, pillY + pillH); ctx.lineTo(pillX + pillW, pillY + pillH - b);
      ctx.stroke();
    }
  } else if (theme.highlightStyle === "cinemaPill") {
    // Soft glowing rose selection locked cleanly to live typed characters + underline sweep
    roundRect(ctx, pillX, pillY, pillW, pillH, 9);
    const grad = ctx.createLinearGradient(pillX, pillY, pillX + pillW, pillY);
    grad.addColorStop(0, rgba(theme.pillBg, 0.16));
    grad.addColorStop(1, rgba(theme.pillBg, 0.34 + beatPunch * 0.14));
    ctx.fillStyle = grad;
    ctx.shadowColor = rgba(theme.accent, 0.8);
    ctx.shadowBlur = 20;
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = rgba(theme.pillBorder, 0.68);
    ctx.lineWidth = 1.3;
    ctx.stroke();
    ctx.fillStyle = rgba(theme.pillBorder, 0.95);
    roundRect(ctx, box.x, pillY + pillH - 3.5, Math.max(4, liveW), 2.8, 2);
    ctx.fill();
  } else if (theme.highlightStyle === "bracketsBox") {
    // Crisp VSCode selection box with glowing cyan corner brackets tracking typed width
    roundRect(ctx, pillX, pillY, pillW, pillH, 4);
    ctx.fillStyle = rgba(theme.pillBg, 0.28);
    ctx.shadowColor = rgba(theme.accent, 0.78);
    ctx.shadowBlur = 16;
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = rgba(theme.pillBorder, 0.6);
    ctx.lineWidth = 1.1;
    ctx.stroke();

    const b = Math.min(8, pillW * 0.4);
    ctx.strokeStyle = rgba(theme.pillBorder, 1);
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(pillX, pillY + b); ctx.lineTo(pillX, pillY); ctx.lineTo(pillX + b, pillY);
    ctx.moveTo(pillX + pillW - b, pillY); ctx.lineTo(pillX + pillW, pillY); ctx.lineTo(pillX + pillW, pillY + b);
    ctx.moveTo(pillX, pillY + pillH - b); ctx.lineTo(pillX, pillY + pillH); ctx.lineTo(pillX + b, pillY + pillH);
    ctx.moveTo(pillX + pillW - b, pillY + pillH); ctx.lineTo(pillX + pillW, pillY + pillH); ctx.lineTo(pillX + pillW, pillY + pillH - b);
    ctx.stroke();
  } else if (theme.highlightStyle === "matchaTape") {
    // Organic glowing highlighter tape following exact typed characters
    roundRect(ctx, pillX, pillY + 2, pillW, pillH - 4, 10);
    const grad = ctx.createLinearGradient(pillX, pillY, pillX + pillW, pillY + pillH);
    grad.addColorStop(0, rgba(theme.pillBg, 0.24));
    grad.addColorStop(1, rgba(theme.glowB, 0.36));
    ctx.fillStyle = grad;
    ctx.shadowColor = rgba(theme.accent, 0.68);
    ctx.shadowBlur = 16;
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = rgba(theme.pillBorder, 0.62);
    ctx.lineWidth = 1.2;
    ctx.stroke();
  } else {
    // amberGlow (Senja Hujan): warm glass selection synced to live typed characters
    roundRect(ctx, pillX, pillY, pillW, pillH, 8);
    const grad = ctx.createLinearGradient(pillX, pillY, pillX + pillW, pillY + pillH);
    grad.addColorStop(0, rgba(theme.pillBg, 0.2));
    grad.addColorStop(1, rgba(theme.glowB, 0.34));
    ctx.fillStyle = grad;
    ctx.shadowColor = rgba(theme.accent, 0.74);
    ctx.shadowBlur = 18;
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = rgba(theme.pillBorder, 0.78);
    ctx.lineWidth = 1.4;
    ctx.stroke();
  }
  ctx.restore();
}

function drawVsCodeChrome(ctx, theme, doc, sprites, activeIdx, panelW, panelH, typingCursorX, beatPunch) {
  const panelX = 0;
  const topChromeY = -104;
  const fullH = panelH + 400;

  // Seamless infinite VSCode workspace (rounded ONLY top-left, never ends on right or bottom!)
  ctx.fillStyle = theme.editorBg;
  topLeftRoundedRect(ctx, panelX, topChromeY, panelW, fullH, 16);
  ctx.fill();

  // Left VSCode Activity Bar (extends infinitely downward)
  ctx.save();
  topLeftRoundedRect(ctx, panelX, topChromeY, ACTIVITY_W, fullH, 16);
  ctx.clip();
  ctx.fillStyle = theme.sidebarBg;
  ctx.fillRect(panelX, topChromeY, ACTIVITY_W, fullH);
  ctx.restore();

  // Top luminous specular rim along editor top-left edge
  const rimGrad = ctx.createLinearGradient(panelX, topChromeY, panelX + 980, topChromeY);
  rimGrad.addColorStop(0, rgba(theme.accent, 0.45 + beatPunch * 0.25));
  rimGrad.addColorStop(0.5, rgba(theme.glowB, 0.22));
  rimGrad.addColorStop(1, rgba(theme.accent, 0));
  ctx.strokeStyle = rimGrad;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(panelX + 16, topChromeY + 0.8);
  ctx.lineTo(panelX + 980, topChromeY + 0.8);
  ctx.stroke();

  // Subtle sidebar divider + gutter divider extending infinitely down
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
  ctx.fillStyle = rgba(theme.accent, 0.95);
  ctx.fillRect(panelX + 1, topChromeY + 60, 3, 26);
  ctx.strokeRect(iconX, topChromeY + 63, 16, 20);
  ctx.beginPath();
  ctx.arc(iconX + 8, topChromeY + 114, 7, 0, Math.PI * 2);
  ctx.moveTo(iconX + 13, topChromeY + 119);
  ctx.lineTo(iconX + 18, topChromeY + 124);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(iconX + 5, topChromeY + 154, 3, 0, Math.PI * 2);
  ctx.arc(iconX + 14, topChromeY + 168, 3, 0, Math.PI * 2);
  ctx.moveTo(iconX + 5, topChromeY + 157);
  ctx.lineTo(iconX + 5, topChromeY + 170);
  ctx.stroke();

  // Top Tab Bar (extends infinitely right)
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
  ctx.fillStyle = rgba(theme.accent, 0.92);
  ctx.fillRect(tabX, topChromeY, tabW, 2.5);

  ctx.fillStyle = theme.langBadgeColor;
  ctx.font = monoCss(12, true);
  ctx.fillText(theme.langBadge, tabX + 14, topChromeY + 28);
  ctx.fillStyle = "rgba(255,255,255,0.9)";
  ctx.font = monoCss(14, false);
  ctx.fillText(`${doc.fnName}.${theme.ext}`, tabX + 40, topChromeY + 28);
  ctx.fillStyle = rgba(theme.accent, 0.9);
  ctx.beginPath();
  ctx.arc(tabX + tabW - 18, topChromeY + 23, 3.8, 0, Math.PI * 2);
  ctx.fill();

  const tab2X = tabX + tabW + 2;
  ctx.fillStyle = "rgba(255,255,255,0.34)";
  ctx.font = monoCss(13, false);
  ctx.fillText(`theme.config.${theme.ext}`, tab2X + 18, topChromeY + 28);

  // Breadcrumb bar beneath tabs
  ctx.fillStyle = "rgba(255,255,255,0.34)";
  ctx.font = monoCss(13, false);
  ctx.fillText(`src  ›  lyrics  ›  ${doc.fnName}.${theme.ext}  ›  ${doc.fnName}()`, CODE_START_X, topChromeY + 72);

  // Horizontal separator below tab bar (infinite right)
  ctx.strokeStyle = theme.borderLine;
  ctx.beginPath();
  ctx.moveTo(panelX + ACTIVITY_W, topChromeY + 46);
  ctx.lineTo(panelX + panelW, topChromeY + 46);
  ctx.stroke();

  // Subtle VSCode vertical indent guides extending cleanly down
  const sp2 = 33.6;
  const guideBottom = Math.max(sprites.length + 18, 30) * LINE_HEIGHT;
  ctx.strokeStyle = theme.indentGuide;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(CODE_START_X + sp2, 0);
  ctx.lineTo(CODE_START_X + sp2, guideBottom);
  ctx.moveTo(CODE_START_X + sp2 * 2, 0);
  ctx.lineTo(CODE_START_X + sp2 * 2, guideBottom);
  ctx.stroke();

  // Faint endless gutter line numbers below active line so editor feels infinite downward
  ctx.save();
  ctx.font = monoCss(19, false);
  ctx.fillStyle = theme.gutter;
  ctx.textAlign = "right";
  const maxGhostLine = activeIdx + 24;
  for (let gi = activeIdx + 1; gi <= maxGhostLine; gi++) {
    const fade = clamp(0.24 - (gi - activeIdx) * 0.008, 0.05, 0.24);
    ctx.globalAlpha = fade;
    ctx.fillText(String(gi + 1).padStart(2, "0"), GUTTER_W - 16, gi * LINE_HEIGHT + LINE_HEIGHT * 0.64);
  }
  ctx.restore();

  // Active line band: subtle ambient row tint + progressive typing illumination trail up to caret
  const activeY = activeIdx * LINE_HEIGHT - 2;
  ctx.fillStyle = rgba(theme.accent, 0.055 + beatPunch * 0.03);
  ctx.fillRect(panelX + ACTIVITY_W, activeY, panelW - ACTIVITY_W, LINE_HEIGHT - 2);

  const trailEnd = Math.max(CODE_START_X + 20, typingCursorX || CODE_START_X + 20);
  const trailGrad = ctx.createLinearGradient(GUTTER_W, activeY, trailEnd + 30, activeY);
  trailGrad.addColorStop(0, rgba(theme.accent, 0.04));
  trailGrad.addColorStop(0.85, rgba(theme.accent, 0.13 + beatPunch * 0.07));
  trailGrad.addColorStop(1, rgba(theme.accent, 0));
  ctx.fillStyle = trailGrad;
  ctx.fillRect(GUTTER_W, activeY, trailEnd - GUTTER_W + 30, LINE_HEIGHT - 2);

  // Left glowing active-line indicator strip
  ctx.save();
  ctx.fillStyle = rgba(theme.accent, 0.96);
  ctx.shadowColor = rgba(theme.accent, 0.85);
  ctx.shadowBlur = 12;
  ctx.fillRect(panelX + ACTIVITY_W, activeY, 3.5, LINE_HEIGHT - 2);
  ctx.restore();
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
  const theme = resolveTheme(themeKey);
  const safeDur = clamp(Number(duration) || 20, LK_MIN_DURATION, LK_MAX_DURATION);
  let energy = precomputedEnergy || null;
  if (!energy && audioPath) {
    try {
      energy = await audioEnergy(audioPath, safeDur, LK_FPS);
    } catch { }
  }

  const syncedLines = snapTimingsToAudioEnergy(timedLines, energy, LK_FPS, safeDur);

  if (theme.renderer === "neon3d") {
    return renderNeon3dLirikVideo({
      timedLines: syncedLines,
      title,
      artist,
      duration: safeDur,
      audioPath,
      tmpDir,
    });
  }

  await loadMonoFonts();
  const doc = buildCodeDocument(syncedLines, title, theme.lang);
  const { sprites, maxLineW } = buildLineSprites(doc, theme);
  // Generous infinite bleed on right & bottom so edges never appear under any camera angle/zoom
  const panelW = Math.max(5400, maxLineW + 3200);
  const panelH = Math.max(5200, sprites.length * LINE_HEIGHT + 3600);
  const particleCount = theme.particles === "stars" ? 76 : theme.particles === "bokeh" ? 18 : 34;
  const particles = createParticles(theme.particles, particleCount);

  const mainCanvas = createCanvas(LK_WIDTH, LK_HEIGHT);
  const ctx = mainCanvas.getContext("2d");

  let camX = CODE_START_X + 180;
  let camY = LINE_HEIGHT * 1.2;
  let camZoom = 1.15;
  let camAngle = 0;
  let camSkewX = 0;
  let camSkewY = 0;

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
   * Multi-angle cinematic camera choreographer so each phrase/section gets fresh framing
   * instead of a repetitive static tilt.
   */
  const computeCameraShot = (activeIdx, line, t, rawEnergy) => {
    const shotIdx = Math.floor(Math.max(0, activeIdx - 1) / 2);
    const lineAge = clamp((t - (line?.start || 0)) / 0.55);

    if (theme.cameraStyle === "starlightCinema") {
      // 5 distinct dramatic midnight camera perspectives cycling smoothly per phrase
      const shots = [
        { angle: -0.15, zoom: 1.21, skewX: -0.055, skewY: 0.015, anchorX: 0.45, anchorY: 0.48 }, // Intimate left macro tilt
        { angle: 0.03, zoom: 1.04, skewX: 0.025, skewY: -0.01, anchorX: 0.48, anchorY: 0.45 },   // Wide starry establishing
        { angle: 0.135, zoom: 1.18, skewX: 0.05, skewY: -0.015, anchorX: 0.52, anchorY: 0.48 },  // Dramatic right dutch tracking
        { angle: -0.06, zoom: 1.25, skewX: -0.03, skewY: 0.02, anchorX: 0.47, anchorY: 0.50 },   // Spotlight push-in
        { angle: -0.19, zoom: 1.12, skewX: -0.065, skewY: 0.01, anchorX: 0.44, anchorY: 0.46 },  // Deep diagonal cinema glide
      ];
      const s = shots[shotIdx % shots.length];
      return {
        angle: s.angle + Math.sin(t * 0.55 + shotIdx) * 0.028,
        zoom: s.zoom + easeOutCubic(lineAge) * 0.045 + rawEnergy * 0.045,
        skewX: s.skewX + Math.sin(t * 0.42) * 0.012,
        skewY: s.skewY + Math.cos(t * 0.38) * 0.008,
        anchorX: s.anchorX,
        anchorY: s.anchorY,
        offsetY: Math.sin(t * 0.72 + shotIdx) * 11,
      };
    }

    if (theme.cameraStyle === "dollySweep") {
      const shots = [
        { angle: -0.11, zoom: 1.14, skewX: -0.04, skewY: 0.01 },
        { angle: 0.08, zoom: 1.06, skewX: 0.035, skewY: -0.01 },
        { angle: -0.04, zoom: 1.20, skewX: -0.02, skewY: 0.015 },
        { angle: 0.12, zoom: 1.12, skewX: 0.045, skewY: -0.01 },
      ];
      const s = shots[shotIdx % shots.length];
      return {
        angle: s.angle + Math.sin(t * 0.45) * 0.03,
        zoom: s.zoom + easeOutCubic(lineAge) * 0.04 + rawEnergy * 0.035,
        skewX: s.skewX,
        skewY: s.skewY,
        anchorX: 0.48,
        anchorY: 0.47,
        offsetY: Math.sin(t * 0.65) * 9,
      };
    }

    if (theme.cameraStyle === "underwaterFloat") {
      const alt = shotIdx % 2 === 0 ? -0.21 : -0.11;
      return {
        angle: alt + Math.sin(t * 0.7) * 0.035,
        zoom: (shotIdx % 2 === 0 ? 1.20 : 1.10) + Math.cos(t * 0.5) * 0.035 + rawEnergy * 0.03,
        skewX: -0.04,
        skewY: 0.015,
        anchorX: 0.48,
        anchorY: 0.47,
        offsetY: Math.sin(t * 1.1) * 14,
      };
    }

    if (theme.cameraStyle === "breezeTiltRight") {
      const alt = shotIdx % 2 === 0 ? 0.145 : 0.05;
      return {
        angle: alt + Math.cos(t * 0.6) * 0.03,
        zoom: (shotIdx % 2 === 0 ? 1.13 : 1.21) + easeOutCubic(lineAge) * 0.05,
        skewX: 0.038,
        skewY: -0.01,
        anchorX: 0.49,
        anchorY: 0.47,
        offsetY: Math.cos(t * 0.85) * 10,
      };
    }

    // Senja Hujan: intimate macro glide with gentle angle shifts per phrase
    const alt = shotIdx % 3 === 0 ? -0.07 : shotIdx % 3 === 1 ? 0.06 : -0.02;
    return {
      angle: alt + Math.sin(t * 0.42) * 0.028,
      zoom: (shotIdx % 2 === 0 ? 1.18 : 1.11) + rawEnergy * 0.04 + easeOutCubic(lineAge) * 0.035,
      skewX: alt * 0.35,
      skewY: 0.008,
      anchorX: 0.48,
      anchorY: 0.47,
      offsetY: Math.sin(t * 0.75) * 8,
    };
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
    const beatPunch = rawEnergy * 0.28;

    drawBackground(targetCtx, theme, t, beatPunch);
    drawParticles(targetCtx, theme, particles, t, beatPunch);

    const { activeIdx, line, activeSlot } = findActiveState(t);
    const typing = computeTypingState(line, activeSlot, t);

    // Smooth camera target locked to the active typing caret
    let targetX = typing.cursorX - 28;
    let targetY = activeIdx * LINE_HEIGHT + LINE_HEIGHT * 0.45;
    if (activeSlot && line?.boxes?.[activeSlot.tokIdx]) {
      const box = line.boxes[activeSlot.tokIdx];
      targetX = mix(box.x + Math.min(box.w, Math.max(10, typing.revealX - box.x)) * 0.55, typing.cursorX, 0.52);
    }

    const shot = computeCameraShot(activeIdx, line, t, rawEnergy);
    const follow = frameIdx === 0 ? 1 : 0.13;
    camX = mix(camX, targetX, follow);
    camY = mix(camY, targetY, follow);
    camZoom = mix(camZoom, shot.zoom, frameIdx === 0 ? 1 : 0.085);
    camAngle = mix(camAngle, shot.angle, frameIdx === 0 ? 1 : 0.075);
    camSkewX = mix(camSkewX, shot.skewX, frameIdx === 0 ? 1 : 0.075);
    camSkewY = mix(camSkewY, shot.skewY, frameIdx === 0 ? 1 : 0.075);

    targetCtx.save();
    targetCtx.translate(LK_WIDTH * shot.anchorX, LK_HEIGHT * shot.anchorY + shot.offsetY);
    targetCtx.rotate(camAngle);
    targetCtx.transform(1, camSkewY, camSkewX, 1, 0, 0);
    targetCtx.scale(camZoom, camZoom);
    targetCtx.translate(-camX, -camY);

    // Seamless Infinite VSCode Workspace Chrome (no right or bottom edge!)
    drawVsCodeChrome(targetCtx, theme, doc, sprites, activeIdx, panelW, panelH, typing.cursorX, beatPunch);

    // Volumetric live caret illumination light source radiating onto editor workspace
    const activeCenterY = activeIdx * LINE_HEIGHT + 31;
    const caretLightR = theme.id === "malam" ? 260 + beatPunch * 120 : 210 + beatPunch * 90;
    const caretGlowCol = theme.id === "malam" && activeIdx % 3 === 1 && theme.glowC ? theme.glowC : theme.accent;
    const caretLight = targetCtx.createRadialGradient(typing.cursorX, activeCenterY, 4, typing.cursorX, activeCenterY, caretLightR);
    caretLight.addColorStop(0, rgba(caretGlowCol, theme.id === "malam" ? 0.24 + beatPunch * 0.18 : 0.16 + beatPunch * 0.12));
    caretLight.addColorStop(0.45, rgba(theme.glowB, 0.07 + beatPunch * 0.05));
    caretLight.addColorStop(1, rgba(caretGlowCol, 0));
    targetCtx.fillStyle = caretLight;
    targetCtx.fillRect(typing.cursorX - caretLightR, activeCenterY - caretLightR, caretLightR * 2, caretLightR * 2);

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
        // Subtle smooth vertical settle on brand-new line entry
        const lineEnterP = clamp((t - sp.start) / 0.22);
        const enterDy = (1 - easeOutCubic(lineEnterP)) * 6;

        targetCtx.save();
        targetCtx.translate(0, enterDy);

        // Active word highlight locked cleanly to exact typed width (never sticks out ahead of cursor!)
        if (activeSlot && sp.boxes[activeSlot.tokIdx]) {
          const box = sp.boxes[activeSlot.tokIdx];
          const slotAge = clamp((t - activeSlot.start) / 0.16);
          const slotProg = clamp((t - activeSlot.start) / Math.max(0.08, activeSlot.end - activeSlot.start));
          const typedWordW = clamp(typing.revealX - box.x, 6, box.w);
          drawActiveWordHighlight(targetCtx, theme, box, lineY, slotAge, slotProg, beatPunch, typedWordW, activeIdx);
        }

        // Character-accurate live typing clip
        targetCtx.save();
        targetCtx.beginPath();
        targetCtx.rect(CODE_START_X - 4, drawY, Math.max(0, typing.revealX - (CODE_START_X - 4)), sp.ch);
        targetCtx.clip();
        targetCtx.drawImage(sp.sharpCanvas, 0, drawY);
        targetCtx.restore();

        // Crisp glowing IDE typing caret + micro keystroke stardust burst on word onset
        const caretAlpha = 0.62 + 0.38 * Math.abs(Math.sin(t * 7.5));
        targetCtx.save();
        targetCtx.fillStyle = rgba(caretGlowCol, caretAlpha);
        targetCtx.shadowColor = rgba(caretGlowCol, 0.98);
        targetCtx.shadowBlur = theme.id === "malam" ? 18 : 13;
        roundRect(targetCtx, typing.cursorX, lineY + 13, 3.2, 36, 2);
        targetCtx.fill();

        if (activeSlot) {
          const burstAge = clamp((t - activeSlot.start) / 0.34);
          if (burstAge < 1) {
            const fade = 1 - easeOutCubic(burstAge);
            for (let k = 0; k < 5; k++) {
              const ang = -Math.PI * 0.75 + (k / 4) * Math.PI * 1.5 + (activeIdx % 3) * 0.2;
              const rad = 6 + easeOutCubic(burstAge) * (20 + k * 4);
              const mx = typing.cursorX + Math.cos(ang) * rad;
              const my = lineY + 31 + Math.sin(ang) * rad;
              targetCtx.fillStyle = rgba(caretGlowCol, fade * 0.85);
              targetCtx.beginPath();
              targetCtx.arc(mx, my, 1.5 + (k % 2) * 0.8, 0, Math.PI * 2);
              targetCtx.fill();
            }
          }
        }
        targetCtx.restore();

        // Theme-specific IDE popup (Bawah Air = IntelliSense dropdown below; Daun = Hover type-hint below)
        if (activeSlot && sp.boxes[activeSlot.tokIdx]) {
          const box = sp.boxes[activeSlot.tokIdx];
          const appearT = clamp((t - activeSlot.start) / 0.16);
          if (theme.popupStyle === "intellisense") {
            drawIntellisensePopup(targetCtx, theme, box.x - 4, lineY + LINE_HEIGHT - 4, activeSlot.popup, appearT);
          } else if (theme.popupStyle === "hoverHint") {
            drawHoverTypeHint(targetCtx, theme, box.x - 4, lineY + LINE_HEIGHT + 2, activeSlot.word, appearT);
          }
        }

        targetCtx.restore();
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

    // Dynamic foreground volumetric light sweep across the viewport
    targetCtx.save();
    const sweepPos = ((t * 0.12) % 1.8) - 0.4;
    const sx = LK_WIDTH * sweepPos;
    const sweepG = targetCtx.createLinearGradient(sx - 180, 0, sx + 180, LK_HEIGHT * 0.75);
    const sweepAlpha = theme.id === "malam" ? 0.09 + beatPunch * 0.1 : 0.055 + beatPunch * 0.07;
    sweepG.addColorStop(0, rgba(theme.accent, 0));
    sweepG.addColorStop(0.5, rgba(theme.accent, sweepAlpha));
    sweepG.addColorStop(1, rgba(theme.accent, 0));
    targetCtx.fillStyle = sweepG;
    targetCtx.fillRect(0, 0, LK_WIDTH, LK_HEIGHT);
    targetCtx.restore();

    // Theme-specific foreground overlays
    if (theme.showHud) {
      drawUnderwaterHud(targetCtx, theme, t, beatPunch);
    }

    // Subtle cinema letterbox top bar on Sinematik & Malam
    if (theme.letterbox) {
      targetCtx.fillStyle = theme.id === "malam" ? "rgba(2, 4, 12, 0.82)" : "rgba(5, 2, 10, 0.86)";
      targetCtx.fillRect(0, 0, LK_WIDTH, 42);
    }

    // Soft dramatic vignette
    const vig = targetCtx.createRadialGradient(
      LK_WIDTH * 0.5,
      LK_HEIGHT * 0.5,
      LK_WIDTH * 0.32,
      LK_WIDTH * 0.5,
      LK_HEIGHT * 0.5,
      LK_HEIGHT * 0.7
    );
    vig.addColorStop(0, "rgba(0,0,0,0)");
    vig.addColorStop(1, theme.id === "malam" ? "rgba(1, 2, 10, 0.62)" : "rgba(0, 0, 0, 0.48)");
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

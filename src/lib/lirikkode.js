import { GoogleGenAI } from "@google/genai";
import { createCanvas, GlobalFonts } from "@napi-rs/canvas";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { config } from "../config.js";
import DATA_PATHS from "../paths.js";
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
    } catch {}
    for (const ext of ["woff", "woff2"]) {
      try {
        const buf = await grab(`${MONO_BASE}${file}.${ext}`, 10000);
        if (buf.length > 8000 && GlobalFonts.register(buf, key)) {
          await fs.writeFile(cachePath, buf).catch(() => {});
          return true;
        }
      } catch {}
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
    label: "Sinematik (Magenta Glow)",
    bgTop: [12, 6, 18],
    bgBot: [30, 10, 38],
    glowA: [255, 79, 163],
    glowB: [139, 92, 246],
    accent: [255, 92, 178],
    pillBg: [255, 68, 159],
    pillBorder: [255, 164, 212],
    cursor: [255, 128, 196],
    gutter: "rgba(216,180,254,0.32)",
    panelBg: "rgba(18, 9, 28, 0.72)",
    panelBorder: "rgba(255, 118, 190, 0.24)",
    baseAngle: -0.15,
    baseZoom: 1.18,
    showPopup: false,
    showHud: false,
    particles: "bokeh",
    beatMode: false,
    syntax: {
      keyword: "#f472b6",
      fn: "#c084fc",
      ident: "#f5d0fe",
      string: "#fda4af",
      punct: "#9d7bb0",
      comment: "#8b6fa3",
      operator: "#ff79c6",
    },
  },
  bawahair: {
    id: "bawahair",
    label: "Bawah Air (Cyan + Popup & HUD)",
    bgTop: [3, 14, 29],
    bgBot: [7, 42, 70],
    glowA: [56, 232, 255],
    glowB: [37, 99, 235],
    accent: [56, 232, 255],
    pillBg: [14, 165, 233],
    pillBorder: [165, 243, 252],
    cursor: [103, 232, 249],
    gutter: "rgba(125,211,252,0.34)",
    panelBg: "rgba(4, 20, 38, 0.72)",
    panelBorder: "rgba(56, 232, 255, 0.28)",
    baseAngle: -0.14,
    baseZoom: 1.16,
    showPopup: true,
    showHud: true,
    particles: "bubbles",
    beatMode: false,
    syntax: {
      keyword: "#38bdf8",
      fn: "#67e8f9",
      ident: "#e0f2fe",
      string: "#7dd3fc",
      punct: "#6096ba",
      comment: "#5c8aa8",
      operator: "#22d3ee",
    },
  },
  daun: {
    id: "daun",
    label: "Daun + Popup (Matcha Glow)",
    bgTop: [6, 18, 12],
    bgBot: [15, 39, 24],
    glowA: [74, 222, 128],
    glowB: [163, 230, 53],
    accent: [74, 222, 128],
    pillBg: [34, 197, 94],
    pillBorder: [187, 247, 208],
    cursor: [134, 239, 172],
    gutter: "rgba(134,239,172,0.32)",
    panelBg: "rgba(9, 24, 15, 0.74)",
    panelBorder: "rgba(74, 222, 128, 0.26)",
    baseAngle: -0.13,
    baseZoom: 1.17,
    showPopup: true,
    showHud: false,
    particles: "leaves",
    beatMode: false,
    syntax: {
      keyword: "#4ade80",
      fn: "#bef264",
      ident: "#ecfdf5",
      string: "#fde68a",
      punct: "#6b9e7e",
      comment: "#5e8f70",
      operator: "#86efac",
    },
  },
  jedag: {
    id: "jedag",
    label: "Jedag-Jedug (Amber Beat + RGB Split)",
    bgTop: [5, 4, 7],
    bgBot: [16, 8, 5],
    glowA: [255, 140, 36],
    glowB: [255, 62, 62],
    accent: [255, 154, 46],
    pillBg: [249, 115, 22],
    pillBorder: [255, 208, 138],
    cursor: [255, 178, 72],
    gutter: "rgba(253,186,116,0.34)",
    panelBg: "rgba(10, 7, 8, 0.78)",
    panelBorder: "rgba(255, 140, 36, 0.34)",
    baseAngle: -0.11,
    baseZoom: 1.24,
    showPopup: false,
    showHud: false,
    particles: "sparks",
    beatMode: true,
    syntax: {
      keyword: "#fb923c",
      fn: "#fbbf24",
      ident: "#fff7ed",
      string: "#fdba74",
      punct: "#a16207",
      comment: "#92400e",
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
  4: "jedag",
  jedag: "jedag",
  jedagjedug: "jedag",
  jj: "jedag",
  beat: "jedag",
  hujan: "jedag",
  amber: "jedag",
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
  } catch {}
  return null;
}

/**
 * Picks the best [windowStart, windowStart + duration] slice of synced LRC lines
 * and converts timestamps to relative seconds in [0, duration].
 */
export function sliceLrcWindow(lrcLines, requestedStart, duration) {
  if (!lrcLines.length) return { lines: [], windowStart: requestedStart || 0 };
  let windowStart = Number.isFinite(requestedStart) && requestedStart >= 0 ? requestedStart : null;

  if (windowStart === null) {
    // Pick the lyric-dense window starting at a line timestamp (skipping long intro)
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
      // Prefer chorus-like windows past 20% of the song when scores tie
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

/* ---------------------------------------------------------- Gemini Auto-Sync */

let cachedAi = null;
let cachedKey = "";
function getGeminiClient() {
  const apiKey = process.env.GEMINI_API_KEY || "";
  if (!apiKey) return null;
  if (!cachedAi || cachedKey !== apiKey) {
    cachedAi = new GoogleGenAI({ apiKey });
    cachedKey = apiKey;
  }
  return cachedAi;
}

export async function alignLyricsWithGemini({ audioPath, plainLines, duration, tmpDir }) {
  const ai = getGeminiClient();
  if (!ai || !audioPath || !plainLines.length) return null;

  const compactAudio = path.join(tmpDir, "sync-gemini.mp3");
  try {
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
    const audioBuf = await fs.readFile(compactAudio);
    if (!audioBuf.length || audioBuf.length > 4 * 1024 * 1024) return null;

    const numbered = plainLines.map((line, i) => `${i}: ${line}`).join("\n");
    const prompt = [
      `Listen to this ${duration.toFixed(1)}-second music clip and align each numbered lyric line to when it is actually sung.`,
      `Return ONLY valid JSON: an array of objects [{"i":0,"start":0.5,"end":3.2}, ...] for every index 0..${plainLines.length - 1}.`,
      `Rules: 0 <= start < end <= ${duration.toFixed(2)}, strictly non-decreasing start times, no markdown fences, no commentary.`,
      `Lines:\n${numbered}`,
    ].join("\n");

    const models = [...new Set([config.geminiModel || "gemini-3.5-flash-lite", "gemini-flash-lite-latest"].filter(Boolean))];
    let rawOut = "";
    for (const model of models) {
      try {
        const resp = await ai.models.generateContent({
          model,
          contents: [
            {
              role: "user",
              parts: [
                { inlineData: { mimeType: "audio/mp3", data: audioBuf.toString("base64") } },
                { text: prompt },
              ],
            },
          ],
          config: { temperature: 0.1, responseMimeType: "application/json" },
        });
        rawOut = resp.text || "";
        if (rawOut.trim()) break;
      } catch {}
    }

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
    let cursor = 0.15;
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
  } finally {
    await fs.unlink(compactAudio).catch(() => {});
  }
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

/* ----------------------------------------------------- Local Code Formatter */

function toCamel(str, fallback = "laguKita") {
  const words = String(str || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9\s]/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 3);
  if (!words.length) return fallback;
  const joined = words
    .map((w, i) => (i === 0 ? w.toLowerCase() : w[0].toUpperCase() + w.slice(1).toLowerCase()))
    .join("");
  return /^[a-zA-Z_]/.test(joined) ? joined : `_${joined}`;
}

function tokenizeWords(text) {
  return String(text || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

const CODE_VERBS = ["sing", "feel", "whisper", "echo", "hold", "remember", "dream", "fade"];
const CODE_OBJS = ["heart", "mind", "night", "memory", "soul", "time", "sky", "rain"];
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
      picks.push({ kind: picks.length === 1 ? "x" : "m", label: w, detail: "string" });
    }
  }
  for (const w of POPUP_BANK) {
    if (picks.length >= 4) break;
    if (!picks.some((p) => p.label === w)) {
      picks.push({ kind: "x", label: w, detail: "var" });
    }
  }
  return picks.slice(0, 4);
}

/**
 * Turns timed lyric lines into structured JS/TS syntax tokens while keeping
 * exact word-level timing ranges so highlights & typing track each lyric line.
 */
export function buildCodeDocument(timedLines, title = "LirikKode") {
  const fnName = toCamel(title, "lirikKode");
  const docLines = [];

  // Header line
  docLines.push({
    lineNo: 1,
    isLyric: false,
    start: 0,
    end: 0.4,
    tokens: [
      { text: "async ", kind: "keyword" },
      { text: "function ", kind: "keyword" },
      { text: fnName, kind: "fn" },
      { text: "() {", kind: "punct" },
    ],
    wordSlots: [],
  });

  timedLines.forEach((item, idx) => {
    const words = tokenizeWords(item.text);
    if (!words.length) return;

    const firstWord = words[0];
    const restWords = words.slice(1);
    const varIdent = toCamel(firstWord, `line${idx + 1}`);
    const verb = CODE_VERBS[idx % CODE_VERBS.length];
    const obj = CODE_OBJS[idx % CODE_OBJS.length];
    const pattern = idx % 5;

    const tokens = [];
    const wordTokenIndices = [];

    const pushLyricWords = (wordList, kind = "string", quoted = true) => {
      if (quoted) tokens.push({ text: '"', kind: "string" });
      wordList.forEach((w, wi) => {
        const tokIdx = tokens.length;
        tokens.push({ text: w, kind, isWord: true, wordText: w });
        wordTokenIndices.push(tokIdx);
        if (wi < wordList.length - 1) tokens.push({ text: " ", kind });
      });
      if (quoted) tokens.push({ text: '"', kind: "string" });
    };

    tokens.push({ text: "  ", kind: "punct" });

    if (pattern === 0 && restWords.length >= 1) {
      tokens.push({ text: "const ", kind: "keyword" });
      const idIdx = tokens.length;
      tokens.push({ text: varIdent, kind: "ident", isWord: true, wordText: firstWord });
      wordTokenIndices.push(idIdx);
      tokens.push({ text: " = ", kind: "operator" });
      pushLyricWords(restWords, "string", true);
      tokens.push({ text: ";", kind: "punct" });
    } else if (pattern === 1) {
      tokens.push({ text: "await ", kind: "keyword" });
      tokens.push({ text: obj, kind: "ident" });
      tokens.push({ text: ".", kind: "punct" });
      tokens.push({ text: verb, kind: "fn" });
      tokens.push({ text: "(", kind: "punct" });
      pushLyricWords(words, "string", true);
      tokens.push({ text: ");", kind: "punct" });
    } else if (pattern === 2 && restWords.length >= 2) {
      tokens.push({ text: "if ", kind: "keyword" });
      tokens.push({ text: "(", kind: "punct" });
      const idIdx = tokens.length;
      tokens.push({ text: varIdent, kind: "ident", isWord: true, wordText: firstWord });
      wordTokenIndices.push(idIdx);
      tokens.push({ text: ") ", kind: "punct" });
      tokens.push({ text: "return ", kind: "keyword" });
      pushLyricWords(restWords, "string", true);
      tokens.push({ text: ";", kind: "punct" });
    } else if (pattern === 3) {
      tokens.push({ text: "I", kind: "ident" });
      tokens.push({ text: ".", kind: "punct" });
      tokens.push({ text: verb, kind: "fn" });
      tokens.push({ text: "(", kind: "punct" });
      pushLyricWords(words, "string", true);
      tokens.push({ text: ");", kind: "punct" });
    } else if (words.length <= 4) {
      tokens.push({ text: "// ", kind: "comment" });
      pushLyricWords(words, "comment", false);
    } else {
      tokens.push({ text: "let ", kind: "keyword" });
      const idIdx = tokens.length;
      tokens.push({ text: varIdent, kind: "ident", isWord: true, wordText: firstWord });
      wordTokenIndices.push(idIdx);
      tokens.push({ text: " = ", kind: "operator" });
      pushLyricWords(restWords, "string", true);
      tokens.push({ text: ";", kind: "punct" });
    }

    // Subdivide [item.start, item.end] across spoken words proportional to word length
    const lineSpan = Math.max(0.35, item.end - item.start);
    const wWeights = wordTokenIndices.map((ti) => Math.max(2, tokens[ti].text.length + 1.5));
    const sumW = wWeights.reduce((a, b) => a + b, 0);
    let tCur = item.start;
    const wordSlots = wordTokenIndices.map((tokIdx, wi) => {
      const dt = (wWeights[wi] / sumW) * lineSpan;
      const slot = {
        tokIdx,
        start: tCur,
        end: tCur + dt,
        word: tokens[tokIdx].wordText || tokens[tokIdx].text,
        popup: makeAutocompleteItems(tokens[tokIdx].wordText || tokens[tokIdx].text),
      };
      tCur += dt;
      return slot;
    });

    docLines.push({
      lineNo: docLines.length + 1,
      isLyric: true,
      start: item.start,
      end: item.end,
      tokens,
      wordSlots,
    });
  });

  // Closing brace
  const lastEnd = docLines[docLines.length - 1]?.end || 5;
  docLines.push({
    lineNo: docLines.length + 1,
    isLyric: false,
    start: lastEnd + 0.05,
    end: lastEnd + 1,
    tokens: [{ text: "}", kind: "punct" }],
    wordSlots: [],
  });

  return { fnName, lines: docLines };
}

/* --------------------------------------------------- Pre-rendered Line Cache */

const FONT_SIZE = 28;
const LINE_HEIGHT = 64;
const GUTTER_W = 58;
const LINE_PAD_X = 20;
const LINE_PAD_Y = 14;

function buildLineSprites(doc, theme) {
  const probeCtx = createCanvas(16, 16).getContext("2d");
  probeCtx.font = monoCss(FONT_SIZE, false);
  const boldProbeCtx = createCanvas(16, 16).getContext("2d");
  boldProbeCtx.font = monoCss(FONT_SIZE, true);

  let maxLineW = 540;

  const measured = doc.lines.map((line) => {
    let x = GUTTER_W;
    const boxes = line.tokens.map((tok) => {
      const bold = tok.kind === "keyword" || tok.kind === "fn";
      const m = (bold ? boldProbeCtx : probeCtx).measureText(tok.text);
      const w = Math.max(1, m.width);
      const box = { ...tok, x, w, bold };
      x += w;
      return box;
    });
    const totalW = Math.ceil(x + LINE_PAD_X * 2);
    if (totalW > maxLineW) maxLineW = totalW;
    return { ...line, boxes, totalW };
  });

  // Pre-render each line once (sharp + depth-of-field blurred) so 720-frame loop is pure fast blitting
  const sprites = measured.map((line) => {
    const cw = Math.min(1800, Math.max(600, line.totalW + 24));
    const ch = LINE_HEIGHT + LINE_PAD_Y * 2;
    const baseY = LINE_PAD_Y + LINE_HEIGHT * 0.66;

    const sharpCanvas = createCanvas(cw, ch);
    const sctx = sharpCanvas.getContext("2d");
    sctx.textBaseline = "alphabetic";

    // Line number
    sctx.font = monoCss(20, false);
    sctx.fillStyle = theme.gutter;
    sctx.textAlign = "right";
    sctx.fillText(String(line.lineNo).padStart(2, "0"), GUTTER_W - 18, baseY - 2);
    sctx.textAlign = "left";

    for (const box of line.boxes) {
      sctx.font = monoCss(FONT_SIZE, box.bold);
      sctx.fillStyle = theme.syntax[box.kind] || "#ffffff";
      sctx.fillText(box.text, box.x, baseY);
    }

    // Pre-blurred version for cinematic depth of field on inactive lines
    const blurCanvas = createCanvas(cw, ch);
    const bctx = blurCanvas.getContext("2d");
    bctx.drawImage(sharpCanvas, 0, 0);
    const img = bctx.getImageData(0, 0, cw, ch);
    boxBlur(img.data, cw, ch, 4, 2);
    bctx.putImageData(img, 0, 0);

    return {
      ...line,
      cw,
      ch,
      baseY,
      sharpCanvas,
      blurCanvas,
    };
  });

  return { sprites, maxLineW };
}

/* --------------------------------------------------- Particles & Decorators */

function createParticles(mode, count) {
  const list = [];
  for (let i = 0; i < count; i++) {
    const seed = (i * 1.6180339887) % 1;
    list.push({
      x: ((i * 197.3) % 1) * LK_WIDTH,
      y: ((i * 311.7) % 1) * LK_HEIGHT,
      r: mode === "bokeh" ? 28 + seed * 70 : mode === "leaves" ? 9 + seed * 14 : mode === "sparks" ? 2 + seed * 4 : 4 + seed * 12,
      speed: mode === "bokeh" ? 10 + seed * 18 : mode === "sparks" ? 65 + seed * 120 : 28 + seed * 48,
      drift: (seed - 0.5) * 44,
      phase: seed * Math.PI * 2,
      alpha: mode === "bokeh" ? 0.08 + seed * 0.12 : 0.22 + seed * 0.45,
      rot: seed * Math.PI * 2,
      rotSpeed: (seed - 0.5) * 1.8,
    });
  }
  return list;
}

function drawBackground(ctx, theme, t, beat) {
  const grad = ctx.createLinearGradient(0, 0, LK_WIDTH * 0.35, LK_HEIGHT);
  grad.addColorStop(0, rgba(theme.bgTop, 1));
  grad.addColorStop(1, rgba(theme.bgBot, 1));
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, LK_WIDTH, LK_HEIGHT);

  // Ambient dual glow blobs
  const pulse = theme.beatMode ? 0.16 + beat * 0.34 : 0.18 + Math.sin(t * 0.9) * 0.04;
  const g1x = LK_WIDTH * (0.28 + Math.sin(t * 0.35) * 0.1);
  const g1y = LK_HEIGHT * (0.26 + Math.cos(t * 0.28) * 0.08);
  const g1 = ctx.createRadialGradient(g1x, g1y, 10, g1x, g1y, 440);
  g1.addColorStop(0, rgba(theme.glowA, pulse));
  g1.addColorStop(1, rgba(theme.glowA, 0));
  ctx.fillStyle = g1;
  ctx.fillRect(0, 0, LK_WIDTH, LK_HEIGHT);

  const g2x = LK_WIDTH * (0.76 + Math.cos(t * 0.31) * 0.09);
  const g2y = LK_HEIGHT * (0.72 + Math.sin(t * 0.27) * 0.08);
  const g2 = ctx.createRadialGradient(g2x, g2y, 10, g2x, g2y, 460);
  g2.addColorStop(0, rgba(theme.glowB, pulse * 0.85));
  g2.addColorStop(1, rgba(theme.glowB, 0));
  ctx.fillStyle = g2;
  ctx.fillRect(0, 0, LK_WIDTH, LK_HEIGHT);

  // Underwater diagonal light rays
  if (theme.id === "bawahair") {
    ctx.save();
    for (let i = 0; i < 4; i++) {
      const rx = 90 + i * 190 + Math.sin(t * 0.6 + i * 1.4) * 35;
      const rw = 64 + (i % 2) * 34;
      const rg = ctx.createLinearGradient(rx, 0, rx - 140, LK_HEIGHT * 0.85);
      rg.addColorStop(0, "rgba(125, 211, 252, 0.13)");
      rg.addColorStop(1, "rgba(125, 211, 252, 0)");
      ctx.fillStyle = rg;
      ctx.beginPath();
      ctx.moveTo(rx, 0);
      ctx.lineTo(rx + rw, 0);
      ctx.lineTo(rx + rw - 170, LK_HEIGHT * 0.88);
      ctx.lineTo(rx - 170, LK_HEIGHT * 0.88);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }
}

function drawParticles(ctx, theme, particles, t, beat) {
  ctx.save();
  for (const p of particles) {
    if (theme.particles === "bokeh") {
      const x = (p.x + Math.sin(t * 0.4 + p.phase) * 32 + LK_WIDTH) % LK_WIDTH;
      const y = (p.y - t * p.speed + LK_HEIGHT * 4) % LK_HEIGHT;
      const g = ctx.createRadialGradient(x, y, 0, x, y, p.r);
      g.addColorStop(0, rgba(theme.glowA, p.alpha));
      g.addColorStop(1, rgba(theme.glowA, 0));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, p.r, 0, Math.PI * 2);
      ctx.fill();
    } else if (theme.particles === "bubbles") {
      const y = (p.y - t * p.speed + LK_HEIGHT * 10) % (LK_HEIGHT + 40) - 20;
      const x = p.x + Math.sin(t * 1.5 + p.phase) * 20;
      ctx.strokeStyle = rgba(theme.accent, p.alpha * 0.85);
      ctx.fillStyle = rgba(theme.accent, p.alpha * 0.16);
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(x, y, p.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      // Specular dot
      ctx.fillStyle = white(p.alpha * 0.9);
      ctx.beginPath();
      ctx.arc(x - p.r * 0.3, y - p.r * 0.3, Math.max(1.2, p.r * 0.22), 0, Math.PI * 2);
      ctx.fill();
    } else if (theme.particles === "leaves") {
      const y = (p.y + t * p.speed) % (LK_HEIGHT + 60) - 30;
      const x = (p.x + Math.sin(t * 1.1 + p.phase) * 48 + t * 14) % (LK_WIDTH + 60) - 30;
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
      ctx.restore();
    } else if (theme.particles === "sparks") {
      const boost = 1 + beat * 2.4;
      const y = (p.y - t * p.speed * boost + LK_HEIGHT * 20) % (LK_HEIGHT + 40) - 20;
      const x = (p.x + Math.sin(t * 2.4 + p.phase) * 28 + LK_WIDTH) % LK_WIDTH;
      ctx.fillStyle = rgba(theme.accent, clamp(p.alpha + beat * 0.4));
      ctx.beginPath();
      ctx.arc(x, y, p.r * (1 + beat * 0.8), 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

function drawUnderwaterHud(ctx, theme, t) {
  const now = new Date();
  const mm = now.getMonth() + 1;
  const dd = now.getDate();
  const days = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
  const dayStr = days[now.getDay()];

  ctx.save();
  ctx.translate(34, 44);
  ctx.transform(1, 0, -0.12, 1, 0, 0);

  // Top date badge
  roundRect(ctx, 0, 0, 178, 56, 8);
  ctx.fillStyle = "rgba(4, 18, 36, 0.72)";
  ctx.fill();
  ctx.strokeStyle = rgba(theme.accent, 0.55);
  ctx.lineWidth = 1.6;
  ctx.stroke();

  ctx.fillStyle = "#e0f2fe";
  ctx.font = uiCss(26, true);
  ctx.fillText(`${mm}/${dd}`, 14, 36);
  ctx.fillStyle = rgba(theme.accent, 0.95);
  ctx.font = uiCss(17, true);
  ctx.fillText(dayStr, 96, 35);

  // Dark Hour sub-pill
  roundRect(ctx, 10, 62, 152, 26, 6);
  ctx.fillStyle = rgba(theme.accent, 0.2);
  ctx.fill();
  ctx.fillStyle = "#bae6fd";
  ctx.font = monoCss(13, true);
  const pulseDot = Math.sin(t * 5) > 0 ? "●" : "○";
  ctx.fillText(`${pulseDot} DARK HOUR`, 22, 79);
  ctx.restore();
}

function drawAutocompletePopup(ctx, theme, x, y, items, appearT) {
  if (!items || !items.length || appearT <= 0.02) return;
  const anim = easeOutCubic(appearT);
  const w = 224;
  const rowH = 30;
  const h = items.length * rowH + 14;

  ctx.save();
  ctx.globalAlpha = anim;
  ctx.translate(x, y + (1 - anim) * 8);

  roundRect(ctx, 0, 0, w, h, 10);
  ctx.fillStyle = "rgba(9, 18, 30, 0.92)";
  ctx.shadowColor = rgba(theme.accent, 0.35);
  ctx.shadowBlur = 18;
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = rgba(theme.accent, 0.45);
  ctx.lineWidth = 1.2;
  ctx.stroke();

  items.forEach((it, idx) => {
    const ry = 7 + idx * rowH;
    if (idx === 0) {
      roundRect(ctx, 6, ry, w - 12, rowH - 2, 6);
      ctx.fillStyle = rgba(theme.pillBg, 0.32);
      ctx.fill();
    }
    // Kind badge
    ctx.fillStyle = idx === 0 ? rgba(theme.accent, 1) : "rgba(180,210,235,0.65)";
    ctx.font = monoCss(14, true);
    ctx.fillText(it.kind, 16, ry + 19);

    ctx.fillStyle = idx === 0 ? "#ffffff" : "rgba(220,235,248,0.72)";
    ctx.font = monoCss(15, idx === 0);
    ctx.fillText(it.label.slice(0, 14), 38, ry + 19);

    ctx.textAlign = "right";
    ctx.fillStyle = "rgba(160,190,215,0.48)";
    ctx.font = monoCss(12, false);
    ctx.fillText(it.detail, w - 14, ry + 19);
    ctx.textAlign = "left";
  });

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
  tmpDir,
}) {
  await loadMonoFonts();

  const theme = resolveTheme(themeKey);
  const safeDur = clamp(Number(duration) || 20, LK_MIN_DURATION, LK_MAX_DURATION);
  const doc = buildCodeDocument(timedLines, title);
  const { sprites } = buildLineSprites(doc, theme);
  const particles = createParticles(theme.particles, theme.particles === "bokeh" ? 16 : 30);

  // Beat energy array for beat-reactive themes (especially Jedag-Jedug)
  let energy = null;
  if (audioPath) {
    try {
      energy = await audioEnergy(audioPath, safeDur, LK_FPS);
    } catch {}
  }

  // Reusable canvas (zero per-frame allocation)
  const mainCanvas = createCanvas(LK_WIDTH, LK_HEIGHT);
  const ctx = mainCanvas.getContext("2d");

  // Camera state (smoothly tracks active word)
  let camX = 240;
  let camY = LINE_HEIGHT * 1.4;
  let camZoom = theme.baseZoom;
  let prevBeat = 0;

  const findActiveState = (t) => {
    let activeIdx = 1;
    for (let i = 1; i < sprites.length - 1; i++) {
      if (t >= sprites[i].start - 0.12) activeIdx = i;
    }
    const line = sprites[activeIdx] || sprites[0];
    let activeSlot = null;
    if (line?.wordSlots?.length) {
      activeSlot = line.wordSlots[0];
      for (const slot of line.wordSlots) {
        if (t >= slot.start) activeSlot = slot;
      }
    }
    return { activeIdx, line, activeSlot };
  };

  const drawScene = (targetCtx, frameIdx) => {
    const t = frameIdx / LK_FPS;
    const rawEnergy = energy ? energy[Math.min(energy.length - 1, frameIdx)] : 0.25 + 0.15 * Math.sin(t * 4);
    const beatDelta = Math.max(0, rawEnergy - prevBeat);
    prevBeat = rawEnergy;
    const beatPunch = theme.beatMode ? clamp(rawEnergy * 0.75 + beatDelta * 2.2) : rawEnergy * 0.25;

    drawBackground(targetCtx, theme, t, beatPunch);
    drawParticles(targetCtx, theme, particles, t, beatPunch);

    const { activeIdx, line, activeSlot } = findActiveState(t);

    // Target camera coordinates (centered on active word)
    let targetX = 220;
    let targetY = activeIdx * LINE_HEIGHT + LINE_HEIGHT * 0.5;
    if (activeSlot && line?.boxes?.[activeSlot.tokIdx]) {
      const box = line.boxes[activeSlot.tokIdx];
      targetX = box.x + box.w * 0.5;
    }

    const follow = frameIdx === 0 ? 1 : 0.14;
    camX = mix(camX, targetX, follow);
    camY = mix(camY, targetY, follow);

    const beatZoom = theme.beatMode ? beatPunch * 0.14 : Math.sin(t * 0.7) * 0.02;
    const targetZoom = theme.baseZoom + beatZoom;
    camZoom = mix(camZoom, targetZoom, frameIdx === 0 ? 1 : 0.22);

    const shakeX = theme.beatMode && beatPunch > 0.45 ? Math.sin(frameIdx * 17.3) * beatPunch * 11 : 0;
    const shakeY = theme.beatMode && beatPunch > 0.45 ? Math.cos(frameIdx * 23.1) * beatPunch * 9 : 0;
    const angle =
      theme.baseAngle +
      Math.sin(t * 0.55) * 0.025 +
      (theme.beatMode && beatPunch > 0.45 ? Math.sin(frameIdx * 11.7) * beatPunch * 0.045 : 0);

    // Editor container transform
    targetCtx.save();
    targetCtx.translate(LK_WIDTH * 0.5 + shakeX, LK_HEIGHT * 0.48 + shakeY);
    targetCtx.rotate(angle);
    targetCtx.scale(camZoom, camZoom);
    targetCtx.translate(-camX, -camY);

    // Subtle glass IDE backdrop panel behind code lines
    const panelX = -18;
    const panelY = -62;
    const panelW = 1180;
    const panelH = sprites.length * LINE_HEIGHT + 110;
    roundRect(targetCtx, panelX, panelY, panelW, panelH, 20);
    targetCtx.fillStyle = theme.panelBg;
    targetCtx.fill();
    targetCtx.strokeStyle = theme.panelBorder;
    targetCtx.lineWidth = 1.5;
    targetCtx.stroke();

    // IDE titlebar dots & filename
    const dotColors = ["#ff5f57", "#febc2e", "#28c840"];
    dotColors.forEach((c, i) => {
      targetCtx.fillStyle = c;
      targetCtx.beginPath();
      targetCtx.arc(panelX + 26 + i * 20, panelY + 26, 5.5, 0, Math.PI * 2);
      targetCtx.fill();
    });
    targetCtx.fillStyle = "rgba(255,255,255,0.45)";
    targetCtx.font = monoCss(15, false);
    targetCtx.fillText(`${doc.fnName}.ts`, panelX + 94, panelY + 31);

    // Active line subtle highlight band
    targetCtx.fillStyle = rgba(theme.accent, theme.beatMode ? 0.1 + beatPunch * 0.1 : 0.08);
    roundRect(targetCtx, panelX + 10, activeIdx * LINE_HEIGHT - 4, panelW - 20, LINE_HEIGHT, 10);
    targetCtx.fill();

    // Draw lines with cinematic depth-of-field
    for (let i = 0; i < sprites.length; i++) {
      const sp = sprites[i];
      const dist = Math.abs(i - activeIdx);
      if (dist > 8) continue;

      const drawY = i * LINE_HEIGHT - LINE_PAD_Y;

      if (i === activeIdx) {
        // Compute typing reveal width up to active word's progress
        let revealW = sp.cw;
        let cursorX = GUTTER_W;
        if (sp.isLyric && sp.wordSlots.length) {
          const lineProg = clamp((t - sp.start) / Math.max(0.25, sp.end - sp.start));
          if (activeSlot && sp.boxes[activeSlot.tokIdx]) {
            const box = sp.boxes[activeSlot.tokIdx];
            const slotProg = clamp((t - activeSlot.start) / Math.max(0.08, activeSlot.end - activeSlot.start));
            const easedSlot = easeInOutSine(slotProg);
            cursorX = box.x + box.w * easedSlot + 2;
            revealW = Math.min(sp.cw, cursorX);
            // Once final word completes, reveal trailing punctuation (`";`, `);`)
            if (lineProg > 0.92) {
              revealW = sp.cw;
              const lastBox = sp.boxes[sp.boxes.length - 1];
              if (lastBox) cursorX = lastBox.x + lastBox.w + 4;
            }
          }
        }

        // Active word glowing pill / selection box behind sharp text
        if (activeSlot && sp.boxes[activeSlot.tokIdx]) {
          const box = sp.boxes[activeSlot.tokIdx];
          const slotAge = clamp((t - activeSlot.start) / 0.14);
          const pop = 0.85 + easeOutCubic(slotAge) * 0.15;
          const padX = theme.beatMode ? 12 : 9;
          const padY = theme.beatMode ? 10 : 7;
          const pillW = box.w + padX * 2;
          const pillH = FONT_SIZE + padY * 2;
          const pillX = box.x - padX;
          const pillY = i * LINE_HEIGHT + LINE_HEIGHT * 0.66 - FONT_SIZE - padY + 4;

          targetCtx.save();
          targetCtx.translate(pillX + pillW * 0.5, pillY + pillH * 0.5);
          targetCtx.scale(pop, pop);
          roundRect(targetCtx, -pillW * 0.5, -pillH * 0.5, pillW, pillH, theme.beatMode ? 11 : 8);
          targetCtx.fillStyle = rgba(theme.pillBg, theme.beatMode ? 0.34 + beatPunch * 0.25 : 0.32);
          targetCtx.shadowColor = rgba(theme.accent, theme.beatMode ? 0.95 : 0.78);
          targetCtx.shadowBlur = theme.beatMode ? 24 + beatPunch * 18 : 20;
          targetCtx.fill();
          targetCtx.shadowBlur = 0;
          targetCtx.strokeStyle = rgba(theme.pillBorder, theme.beatMode ? 0.95 : 0.78);
          targetCtx.lineWidth = theme.beatMode ? 2.4 : 1.6;
          targetCtx.stroke();
          targetCtx.restore();
        }

        // Clipped sharp typing reveal
        targetCtx.save();
        targetCtx.beginPath();
        targetCtx.rect(0, drawY, revealW, sp.ch);
        targetCtx.clip();
        targetCtx.drawImage(sp.sharpCanvas, 0, drawY);
        targetCtx.restore();

        // Blinking glowing typing caret
        const caretAlpha = 0.45 + 0.55 * Math.abs(Math.sin(t * 7));
        targetCtx.save();
        targetCtx.fillStyle = rgba(theme.cursor, caretAlpha);
        targetCtx.shadowColor = rgba(theme.cursor, 0.9);
        targetCtx.shadowBlur = 12;
        roundRect(targetCtx, cursorX, i * LINE_HEIGHT + 13, 3.2, 34, 2);
        targetCtx.fill();
        targetCtx.restore();

        // Autocomplete popup under active word (Bawah Air & Daun)
        if (theme.showPopup && activeSlot && sp.boxes[activeSlot.tokIdx]) {
          const box = sp.boxes[activeSlot.tokIdx];
          const appearT = clamp((t - activeSlot.start) / 0.16);
          drawAutocompletePopup(targetCtx, theme, box.x - 6, (i + 1) * LINE_HEIGHT - 6, activeSlot.popup, appearT);
        }
      } else {
        // Depth-of-field blur for past & upcoming lines
        const isPast = i < activeIdx;
        const alpha = dist === 1 ? (isPast ? 0.68 : 0.44) : clamp((isPast ? 0.48 : 0.26) - (dist - 2) * 0.08, 0.08, 0.6);
        targetCtx.save();
        targetCtx.globalAlpha = alpha;
        targetCtx.drawImage(dist === 1 && isPast ? sp.sharpCanvas : sp.blurCanvas, 0, drawY);
        targetCtx.restore();
      }
    }

    targetCtx.restore();

    // Foreground overlays (un-tilted)
    if (theme.showHud) {
      drawUnderwaterHud(targetCtx, theme, t);
    }

    // Subtle track footer badge
    targetCtx.save();
    targetCtx.fillStyle = "rgba(255,255,255,0.42)";
    targetCtx.font = uiCss(16, true);
    const footText = artist ? `${title} — ${artist}` : title;
    targetCtx.fillText(footText.slice(0, 44), 34, LK_HEIGHT - 42);
    targetCtx.fillStyle = "rgba(255,255,255,0.14)";
    targetCtx.fillRect(34, LK_HEIGHT - 28, LK_WIDTH - 68, 3);
    targetCtx.fillStyle = rgba(theme.accent, 0.85);
    targetCtx.fillRect(34, LK_HEIGHT - 28, (LK_WIDTH - 68) * clamp(t / safeDur), 3);
    targetCtx.restore();

    // Soft cinema vignette
    const vig = targetCtx.createRadialGradient(
      LK_WIDTH * 0.5,
      LK_HEIGHT * 0.5,
      LK_WIDTH * 0.32,
      LK_WIDTH * 0.5,
      LK_HEIGHT * 0.5,
      LK_HEIGHT * 0.68
    );
    vig.addColorStop(0, "rgba(0,0,0,0)");
    vig.addColorStop(1, "rgba(0,0,0,0.52)");
    targetCtx.fillStyle = vig;
    targetCtx.fillRect(0, 0, LK_WIDTH, LK_HEIGHT);

    // Beat flash on Jedag-Jedug
    if (theme.beatMode && beatPunch > 0.58) {
      targetCtx.fillStyle = rgba(theme.accent, (beatPunch - 0.58) * 0.32);
      targetCtx.fillRect(0, 0, LK_WIDTH, LK_HEIGHT);
    }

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
      const beatPunch = drawScene(ctx, f);
      const data = ctx.getImageData(0, 0, LK_WIDTH, LK_HEIGHT).data;

      // Genuine RGB chromatic aberration split on strong Jedag-Jedug beat hits
      if (theme.beatMode && beatPunch > 0.48) {
        const shift = Math.round(4 + (beatPunch - 0.48) * 18);
        const src = new Uint8ClampedArray(data);
        const rowStride = LK_WIDTH * 4;
        for (let y = 0; y < LK_HEIGHT; y++) {
          const row = y * rowStride;
          for (let x = 0; x < LK_WIDTH; x++) {
            const dst = row + x * 4;
            const rx = Math.max(0, x - shift);
            const bx = Math.min(LK_WIDTH - 1, x + shift);
            data[dst] = src[row + rx * 4];
            data[dst + 2] = src[row + bx * 4 + 2];
          }
        }
      }

      return Buffer.from(data.buffer);
    },
  });
}

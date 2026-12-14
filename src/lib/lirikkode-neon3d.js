import { createCanvas, GlobalFonts, loadImage } from "@napi-rs/canvas";
import ffmpegInstaller from "@ffmpeg-installer/ffmpeg";
import { spawn, spawnSync } from "node:child_process";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import DATA_PATHS from "../paths.js";
import { grab } from "./postermusic/shared.js";

const FFMPEG_BIN = ffmpegInstaller?.path || "ffmpeg";
const FPS = 24;
const W = 720;
const H = 1280;
const INDENT = 4;
const FS = 40;
const LH = 69;
const FOCAL = 1.15 * W;

const FONT_BASE = "https://cdn.jsdelivr.net/npm/@fontsource";
const MONO_FALLBACK = '"DejaVu Sans Mono", "Liberation Mono", "Courier New", monospace';
const UI_FALLBACK = '"Inter", "DejaVu Sans", "Liberation Sans", Arial, sans-serif';

const FONT_SET = [
  ["IDEMono4", "jetbrains-mono", 400, "normal", "JetBrainsMono-Regular"],
  ["IDEMono5", "jetbrains-mono", 500, "normal", "JetBrainsMono-Medium"],
  ["IDEMono7", "jetbrains-mono", 700, "normal", "JetBrainsMono-Bold"],
  ["IDEMonoI", "jetbrains-mono", 400, "italic", "JetBrainsMono-Italic"],
  ["IDESans5", "inter", 500, "normal", null],
  ["IDESans7", "inter", 700, "normal", null],
];

const F = {
  code: `500 ${FS}px "IDEMono5", ${MONO_FALLBACK}`,
  codeB: `700 ${FS}px "IDEMono7", ${MONO_FALLBACK}`,
  codeR: `400 ${FS}px "IDEMono4", ${MONO_FALLBACK}`,
  codeI: `italic 400 ${FS}px "IDEMonoI", ${MONO_FALLBACK}`,
  ui: `500 ${FS}px "IDESans5", ${UI_FALLBACK}`,
  uiB: `700 ${FS}px "IDESans7", ${UI_FALLBACK}`,
};

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const mix = (a, b, t) => a + (b - a) * t;
const smooth = (t) => t * t * (3 - 2 * t);
const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const rgba = (c, a = 1) => `rgba(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])},${a})`;
const mixW = (c, k) => [c[0] + (255 - c[0]) * k, c[1] + (255 - c[1]) * k, c[2] + (255 - c[2]) * k];

const PALETTE = {
  kw: "#c792ff",
  fn: "#5fb4ff",
  var: "#ff7a9d",
  par: "#ffb36b",
  pr: "#53e3ff",
  cls: "#ffd35e",
  str: "#6dffb6",
  cm: "#8a68a3",
  cmt: "#9a76b6",
  num: "#ffb36b",
  op: "#68dcff",
  pun: "#aab6e6",
  b0: "#ffd35e",
  b1: "#e38cff",
  b2: "#5fb4ff",
  sp: "#ffffff",
};
const COLORS = Object.fromEntries(Object.entries(PALETTE).map(([k, v]) => [k, hex(v)]));
const DIM = [96, 104, 150];

const hashStr = (s) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
};

const makeRng = (seed) => {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

let fontsPromise = null;
function loadNeonFonts() {
  if (fontsPromise) return fontsPromise;
  fsSync.mkdirSync(DATA_PATHS.tmpDir, { recursive: true });
  fontsPromise = Promise.all(
    FONT_SET.map(async ([key, pkg, wt, style, ttf]) => {
      const cacheFile = path.join(DATA_PATHS.tmpDir, `lk-neon-${key}.woff`);
      try {
        const cached = await fs.readFile(cacheFile);
        if (cached.length > 4000 && GlobalFonts.register(cached, key)) return true;
      } catch {}
      const urls = [
        `${FONT_BASE}/${pkg}@5.0.8/files/${pkg}-latin-${wt}-${style}.woff`,
        `${FONT_BASE}/${pkg}/files/${pkg}-latin-${wt}-${style}.woff`,
        `https://fastly.jsdelivr.net/npm/@fontsource/${pkg}@5.0.8/files/${pkg}-latin-${wt}-${style}.woff`,
      ];
      if (ttf) urls.push(`https://raw.githubusercontent.com/JetBrains/JetBrainsMono/master/fonts/ttf/${ttf}.ttf`);
      for (const url of urls) {
        try {
          const buf = await grab(url, 15000);
          if (buf.length > 4000 && GlobalFonts.register(buf, key)) {
            await fs.writeFile(cacheFile, buf).catch(() => {});
            return true;
          }
        } catch {}
      }
      return false;
    })
  );
  return fontsPromise;
}

/* --------------------------------------------------- AST Lyric-to-TS Compiler */

const ADLIB = new Set([
  "oh", "ooh", "ohh", "ooo", "oooh", "yeah", "yea", "hey", "la", "na", "nah", "uh", "uhh", "ah", "aah", "ahh",
  "mm", "mmm", "mmmm", "hmm", "woah", "whoa", "ay", "ayy", "yo", "ha", "eh", "huh", "woo", "doo", "da", "du",
]);

const RESERVED = new Set([
  "if", "else", "for", "while", "do", "in", "of", "new", "let", "const", "var", "function", "return", "class",
  "this", "true", "false", "null", "typeof", "void", "delete", "try", "catch", "finally", "throw", "switch",
  "case", "break", "continue", "default", "import", "export", "await", "async", "yield", "with", "extends",
  "super", "static", "enum", "interface", "package", "public", "private", "protected", "instanceof", "debugger",
]);

const CTRL_IF = new Set(["if", "when", "whenever", "once", "unless", "since", "because", "cause", "though", "although", "jika", "bila", "kalau", "ketika", "saat"]);
const CTRL_WHILE = new Set(["while", "until", "till", "during", "selama", "hingga", "sampai"]);

const BUILTIN = {
  a: ["apply", "at", "all", "assign"], b: ["bind", "blur"], c: ["call", "concat", "catch", "clear"], d: ["delete", "dispatch"],
  e: ["emit", "every", "entries"], f: ["find", "filter", "flat", "fill", "forEach"], g: ["get", "group"], h: ["has", "hash"],
  i: ["includes", "indexOf", "insert"], j: ["join"], k: ["keys"], l: ["log", "length", "lastIndexOf"], m: ["map", "merge", "match"],
  n: ["next", "normalize"], o: ["on", "once", "open"], p: ["push", "pop", "parse", "pipe"], q: ["query"], r: ["reduce", "replace", "resolve", "reverse"],
  s: ["slice", "split", "sort", "some", "send"], t: ["then", "toString", "trim"], u: ["unshift", "update"], v: ["values", "valueOf"],
  w: ["wait", "write", "watch"], x: ["xor"], y: ["yield"], z: ["zip"],
};

const cleanId = (s) =>
  String(s || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

const capitalize = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);

function prepWords(text) {
  const out = [];
  for (const part of String(text || "").replace(/[()\[\]{}"“”]/g, " ").split(/\s+/).filter(Boolean)) {
    const id = cleanId(part);
    const raw = part.replace(/[’`]/g, "'").replace(/^[^\p{L}\p{N}']+|[^\p{L}\p{N}']+$/gu, "").toLowerCase() || id;
    if (!id && !raw) continue;
    const safe = id ? (/^\d/.test(id) ? `_${id}` : id) : `w${out.length + 1}`;
    out.push({ raw: raw || safe, id: safe, Id: capitalize(safe) });
  }
  return out;
}

function expand(tpl, ws) {
  const n = ws.length;
  const lines = [{ ind: 0, tokens: [] }];
  let ind = 0;
  const cur = () => lines[lines.length - 1];
  for (const part of tpl.split(" ")) {
    if (!part) continue;
    if (part === "NL") {
      lines.push({ ind, tokens: [] });
      continue;
    }
    if (part === ">" || part === "<") {
      ind += part === ">" ? 1 : -1;
      cur().ind = ind;
      continue;
    }
    if (part === "_") {
      cur().tokens.push({ text: " ", role: "sp" });
      continue;
    }
    const colon = part.indexOf(":");
    const role = part.slice(0, colon);
    let body = part.slice(colon + 1);
    let wi;
    const at = /@(\d+)(?:\.\.(\d+))?$/.exec(body);
    if (at) {
      wi = at[2] !== undefined ? [Number(at[1]), Number(at[2])] : Number(at[1]);
      body = body.slice(0, at.index);
    }
    const ph = /^\{([='`]?)(\d+)(?:(\.\.)(\d*))?(\^?)\}$/.exec(body);
    if (!ph) {
      cur().tokens.push({ text: body, role, wi, parts: typeof wi === "number" ? [{ w: wi, n: body.length }] : undefined });
      continue;
    }
    const a = Number(ph[2]);
    const b = ph[3] ? (ph[4] ? Number(ph[4]) : n - 1) : a;
    if (a > n - 1 || b > n - 1 || b < a) throw new Error(`template ${tpl} n=${n}`);
    const range = a === b ? a : [a, b];
    const slice = ws.slice(a, b + 1);
    let text;
    let parts;
    if (ph[1]) {
      const joined = slice.map((w) => w.raw).join(" ");
      const q = ph[1] === "'" ? (joined.includes("'") ? '"' : "'") : ph[1] === "`" ? "`" : "";
      text = q + joined + q;
      parts = slice.map((w, k) => ({
        w: a + k,
        n: w.raw.length + (k < slice.length - 1 ? 1 : 0) + (q && k === 0 ? 1 : 0) + (q && k === slice.length - 1 ? 1 : 0),
      }));
    } else if (a === b) {
      text = ph[5] ? slice[0].Id : slice[0].id;
      parts = [{ w: a, n: text.length }];
    } else {
      const pieces = slice.map((w, k) => (k ? w.Id : w.id));
      text = pieces.join("");
      parts = pieces.map((p, k) => ({ w: a + k, n: p.length }));
    }
    cur().tokens.push({ text, role, wi: range, parts });
  }
  return lines;
}

const condTpl = (a, n) => {
  const c = n - a;
  if (c <= 1) return `var:{${a}}`;
  if (c === 2) return `var:{${a}} pun:. pr:{${a + 1}}`;
  if (c === 3) return `var:{${a}} _ op:&& _ var:{${a + 1}} pun:. fn:{${a + 2}} pun:( pun:)`;
  if (c === 4) return `var:{${a}} _ op:&& _ var:{${a + 1}} pun:. fn:{${a + 2}} pun:( par:{${a + 3}} pun:)`;
  return `var:{${a}} _ op:&& _ var:{${a + 1}} pun:. fn:{${a + 2}} pun:( par:{${a + 3}} pun:, _ par:{${a + 4}..} pun:)`;
};

const STATEMENTS = [
  [1, 1, "fn:{0} pun:( pun:) pun:;"],
  [1, 1, "kw:await _ fn:{0} pun:( pun:) pun:;"],
  [1, 1, "kw:return _ var:{0} pun:;"],
  [1, 1, "var:{0} op:++ pun:;"],
  [1, 1, "cls:console pun:. fn:log pun:( str:{'0} pun:) pun:;"],
  [1, 1, "kw:yield _ var:{0} pun:;"],
  [2, 2, "var:{0} pun:. fn:{1} pun:( pun:) pun:;"],
  [2, 2, "kw:let _ var:{0} _ op:= _ var:{1} pun:;"],
  [2, 2, "kw:await _ cls:{0^} pun:. fn:{1} pun:( pun:) pun:;"],
  [2, 2, "fn:{0} pun:( par:{1} pun:) pun:;"],
  [2, 2, "kw:if _ pun:( var:{0} pun:) _ fn:{1} pun:( pun:) pun:;"],
  [2, 2, "kw:new _ cls:{0^} pun:( par:{1} pun:) pun:;"],
  [2, 2, "kw:const _ var:{0} _ op:= _ str:{'1} pun:;"],
  [2, 2, "kw:return _ fn:{0} pun:( par:{1} pun:) pun:;"],
  [3, 3, "kw:let _ var:{0} _ op:= _ fn:{1} pun:( par:{2} pun:) pun:;"],
  [3, 3, "var:{0} pun:. fn:{1} pun:( par:{2} pun:) pun:;"],
  [3, 3, "var:{0} _ op:&& _ var:{1} pun:. fn:{2} pun:( pun:) pun:;"],
  [3, 3, "kw:const _ var:{0} _ op:= _ kw:await _ fn:{1} pun:( par:{2} pun:) pun:;"],
  [3, 3, "var:{0} _ op:= _ var:{1} _ op:?? _ par:{2} pun:;"],
  [3, 3, "kw:const _ var:{0} _ op:= _ var:{1} _ op:? _ par:{2} _ op:: _ kw:null pun:;"],
  [3, 3, "var:{0} pun:. fn:on pun:( str:{'1} pun:, _ par:{2} pun:) pun:;"],
  [3, 3, "kw:return _ var:{0} pun:. fn:{1} pun:( par:{2} pun:) pun:;"],
  [4, 99, "kw:let _ var:{0} _ op:= _ fn:{1} pun:( par:{2..} pun:) pun:;"],
  [4, 4, "cls:{0^} pun:. fn:{1} pun:( par:{2} pun:, _ par:{3} pun:) pun:;"],
  [4, 4, "kw:await _ var:{0} pun:. fn:{1} pun:( pun:{ _ pr:{2} pun:: _ par:{3} _ pun:} pun:) pun:;"],
  [4, 4, "var:{0} pun:. fn:{1} pun:( pun:) pun:. fn:{2} pun:( par:{3} pun:) pun:;"],
  [4, 4, "kw:const _ var:{0} _ op:= _ pun:[ str:{'1} pun:, _ str:{'2} pun:, _ str:{'3} pun:] pun:;"],
  [4, 4, "kw:if _ pun:( var:{0} _ op:&& _ var:{1} pun:) _ fn:{2} pun:( par:{3} pun:) pun:;"],
  [5, 99, "kw:let _ var:{0} _ op:= _ fn:{1} pun:( par:{2} pun:, _ fn:{3} pun:( par:{4..} pun:) pun:) pun:;"],
  [5, 99, "cls:{0^} pun:. fn:{1} pun:( par:{2} pun:, _ pun:{ _ pr:{3} pun:: _ str:{'4..} _ pun:} pun:) pun:;"],
  [5, 99, "kw:await _ var:{0} pun:. fn:{1} pun:( str:{'2..} pun:) pun:;"],
  [5, 99, "kw:return _ var:{0} _ op:? _ par:{1..2} _ op:: _ par:{3..} pun:;"],
  [5, 99, "cls:console pun:. fn:log pun:( str:{`0..} pun:) pun:;"],
  [6, 99, "var:{0} pun:. fn:{1} pun:( par:{2} pun:) NL > pun:. fn:then pun:( pun:( par:{3..4} pun:) _ op:=> _ str:{'5..} pun:) pun:;"],
  [7, 99, "kw:const _ var:{0} _ op:= _ kw:await _ var:{1} pun:. fn:{2} pun:( NL > par:{3..5} pun:, NL str:{'6..} NL < pun:) pun:;"],
  [7, 99, "kw:const _ pun:{ _ pr:{0} pun:, _ pr:{1} _ pun:} _ op:= _ kw:await _ fn:{2} pun:( NL > str:{'3..5} pun:, NL par:{6..} NL < pun:) pun:;"],
  [8, 99, "cls:{0^} pun:. fn:{1} pun:( NL > par:{2} pun:, NL pun:{ _ pr:{3} pun:: _ str:{'4..5} pun:, _ pr:{6} pun:: _ par:{7..} _ pun:} NL < pun:) pun:;"],
];

const headerTpl = (kind, n) => {
  if (kind === "if") return [`kw:if _ pun:( ${condTpl(0, n)} pun:) _ pun:{`, "}"];
  if (kind === "while") return [`kw:while _ pun:( ${condTpl(0, n)} pun:) _ pun:{`, "}"];
  if (kind === "for") return [`kw:for _ pun:( kw:const _ par:{0} _ kw:of _ var:{1} pun:. fn:{2} pun:( ${n > 3 ? "par:{3..} " : ""}pun:) pun:) _ pun:{`, "}"];
  if (kind === "on") return ["var:{0} pun:. fn:on pun:( str:{'1} pun:, _ pun:( par:{2..} pun:) _ op:=> _ pun:{", "});"];
  if (kind === "async") return ["kw:const _ var:{0} _ op:= _ kw:async _ pun:( par:{1..} pun:) _ op:=> _ pun:{", "};"];
  if (kind === "fn") return ["kw:function _ fn:{0} pun:( par:{1..} pun:) _ pun:{", "}"];
  if (kind === "ctrlIf") return [`kw:if@0 _ pun:( ${condTpl(1, n)} pun:) _ pun:{`, "}"];
  if (kind === "ctrlWhile") return [`kw:while@0 _ pun:( ${condTpl(1, n)} pun:) _ pun:{`, "}"];
  return [`kw:for@0 _ pun:( kw:const _ par:{1} _ kw:of _ var:{1} pun:. fn:{1} pun:( pun:) pun:) _ pun:{`, "}"];
};

const closerTokens = (text) =>
  [...text].map((ch) => (ch === " " ? { text: " ", role: "sp" } : /\d/.test(ch) ? { text: ch, role: "num" } : { text: ch, role: "pun" }));

function pickHeaderKind(words, rnd, depth) {
  const n = words.length;
  const first = words[0].id;
  if (n >= 2 && CTRL_IF.has(first)) return "ctrlIf";
  if (n >= 2 && CTRL_WHILE.has(first)) return "ctrlWhile";
  const pool = ["if", "while"];
  if (n >= 3) pool.push("for", "on", "on");
  if (n >= 2) pool.push("async", "fn");
  if (depth > 0) return pool[Math.floor(rnd() * Math.min(pool.length, 2))];
  return pool[Math.floor(rnd() * pool.length)];
}

function compileUnits(lines, seed) {
  const rnd = makeRng(seed);
  const units = [];
  const stack = [];
  const seen = new Set();
  const vocab = [...new Set(lines.flatMap((l) => prepWords(l.text).map((w) => w.id)).filter((w) => w.length >= 5))];
  let since = 0;
  let lastTpl = "";

  lines.forEach((L, i) => {
    const words = prepWords(L.text);
    if (!words.length) return;
    const gap = i ? L.time - lines[i - 1].end : 99;
    const key = words.map((w) => w.id).join(" ");
    const dup = seen.has(key);
    seen.add(key);
    const adlib = words.every((w) => ADLIB.has(w.id)) || /^\(.*\)$/.test(L.text.trim());
    const fresh = !units.length || gap > 1.8 || since >= 5;
    const pre = [];
    if (fresh) {
      while (stack.length) {
        const closer = stack.pop();
        pre.push({ ind: 1 + stack.length, tokens: closerTokens(closer) });
      }
      since = 0;
    }
    const depth = stack.length;
    let tpl;
    let close = null;
    let kind = "stmt";
    if (adlib || dup) {
      tpl = "cm:// _ cmt:{=0..}";
      kind = "cmt";
    } else if (
      words.length >= 2 &&
      depth < 3 &&
      (fresh || (depth === 1 && since >= 2 && words.length >= 3 && rnd() < 0.3) || CTRL_IF.has(words[0].id) || CTRL_WHILE.has(words[0].id))
    ) {
      const hk = pickHeaderKind(words, rnd, depth);
      [tpl, close] = headerTpl(hk, words.length);
      kind = "header";
    } else {
      const pool = STATEMENTS.filter((s) => words.length >= s[0] && words.length <= s[1] && s[2] !== lastTpl);
      const list = pool.length ? pool : STATEMENTS.filter((s) => words.length >= s[0] && words.length <= s[1]);
      tpl = list[Math.floor(rnd() * list.length)][2];
    }
    lastTpl = tpl;
    const baseInd = 1 + depth;
    const body = expand(tpl, words).map((l) => ({ ind: baseInd + l.ind, tokens: l.tokens }));
    if (close) stack.push(close);
    since++;

    body.forEach((l) =>
      l.tokens.forEach((tok) => {
        if (tok.wi === undefined) return;
        const a = Array.isArray(tok.wi) ? tok.wi[0] : tok.wi;
        const b = Array.isArray(tok.wi) ? tok.wi[1] : tok.wi;
        const single = a === b ? words[a] : null;
        if (single && RESERVED.has(single.id) && ["var", "par", "cls"].includes(tok.role)) tok.err = true;
        if (tok.role === "fn" && !tok.err && tok.text.length >= 4 && rnd() < 0.3) tok.sq = true;
        if (tok.role === "fn" && single && tok.text.length >= 5 && rnd() < 0.5) {
          const f = tok.text[0].toLowerCase();
          const same = vocab.filter((v) => v[0] === f && v !== tok.text.toLowerCase());
          const picks = [...same, ...(BUILTIN[f] || []), "toString", "valueOf"];
          const decoys = [];
          for (const p of picks) {
            if (!decoys.includes(p) && p.toLowerCase() !== tok.text.toLowerCase()) decoys.push(p);
            if (decoys.length === 2) break;
          }
          tok.pop = decoys;
        }
      })
    );
    units.push({ time: L.time, end: L.end, given: L.words, words, pre, lines: body, kind, fresh });
  });

  const tail = [];
  while (stack.length) {
    const closer = stack.pop();
    tail.push({ ind: 1 + stack.length, tokens: closerTokens(closer) });
  }
  return { units, tail };
}

function nameParts(track) {
  const ws = prepWords(track).slice(0, 5);
  if (!ws.length) return { fn: "lyrics", file: "lyrics" };
  return {
    fn: ws.map((w, k) => (k ? w.Id : w.id)).join(""),
    file: ws.map((w) => w.id).join("-"),
  };
}

function buildDoc(parts, meta) {
  const lines = [];
  const head = [
    { text: "export", role: "kw" },
    { text: " ", role: "sp" },
    { text: "function", role: "kw" },
    { text: " ", role: "sp" },
    { text: meta.fn, role: "fn" },
    { text: "(", role: "pun" },
    { text: ")", role: "pun" },
    { text: " ", role: "sp" },
    { text: "{", role: "pun" },
  ];
  lines.push({ ind: 0, tokens: head, unit: -1 });
  parts.units.forEach((u, ui) => {
    u.pre.forEach((p) => lines.push({ ind: p.ind, tokens: p.tokens, unit: ui, closer: true }));
    u.lines.forEach((l) => lines.push({ ind: l.ind, tokens: l.tokens, unit: ui }));
  });
  parts.tail.forEach((p) => lines.push({ ind: p.ind, tokens: p.tokens, unit: -2, closer: true }));
  lines.push({ ind: 0, tokens: [{ text: "}", role: "pun" }], unit: -2, closer: true });

  const depthStack = [];
  const brackets = { "(": ")", "[": "]", "{": "}" };
  lines.forEach((line) => {
    let col = 0;
    line.tokens.forEach((tok) => {
      if (tok.role === "pun" && tok.text.length === 1) {
        if (brackets[tok.text]) {
          tok.role = `b${depthStack.length % 3}`;
          depthStack.push({ tok, line });
        } else if (")]}".includes(tok.text) && depthStack.length) {
          const open = depthStack.pop();
          tok.role = `b${depthStack.length % 3}`;
          tok.pair = open;
          open.tok.pair = { tok, line };
        }
      }
      tok.c0 = col;
      col += tok.text.length;
      tok.c1 = col;
    });
    line.text = line.tokens.map((t) => t.text).join("");
    line.runs = [];
    line.tokens.forEach((tok) => {
      if (tok.role === "sp") return;
      const last = line.runs[line.runs.length - 1];
      if (last && last.role === tok.role && last.c0 + last.text.length === tok.c0) last.text += tok.text;
      else line.runs.push({ c0: tok.c0, text: tok.text, role: tok.role });
    });
  });
  return lines;
}

/* ----------------------------------------------------- Character Timeline */

const sylCount = (s) => Math.max(1, (s.match(/[aeiouy]+/g) || []).length);

function wordWindows(u) {
  const n = u.words.length;
  if (u.given && u.given.length === n) {
    return u.given.map((g, i) => ({
      a: g.t,
      b: i + 1 < n ? Math.max(g.t + 0.08, u.given[i + 1].t) : Math.min(u.end, g.t + 1.1),
    }));
  }
  const weights = u.words.map((w, i) => (sylCount(w.raw) + 0.07 * w.raw.length) * (i === n - 1 ? 1.4 : 1));
  const total = weights.reduce((x, y) => x + y, 0);
  const syl = u.words.reduce((s, w) => s + sylCount(w.raw), 0);
  const span = clamp(u.end - u.time - 0.15, 0.4, Math.max(1.2, syl * 0.55 + 0.6));
  let acc = 0;
  return weights.map((w) => {
    const a = u.time + (acc / total) * span;
    acc += w;
    return { a, b: u.time + (acc / total) * span };
  });
}

function upperBound(arr, t) {
  let lo = 0;
  let hi = arr.length - 1;
  let idx = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid] <= t) {
      idx = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return idx;
}

function buildTimeline(doc, units, dur) {
  const wins = units.map(wordWindows);
  const ev = [];
  doc.forEach((line, li) => {
    line.li = li;
    line.x0 = line.ind * INDENT;
    line.times = new Array(line.text.length).fill(0);
    line.tokens.forEach((tok) => {
      const base = ev.length;
      for (let k = 0; k < tok.text.length; k++) ev.push({ li, line, tok, col: tok.c0 + k, unit: line.unit, t: 0, anch: false });
      if (line.unit >= 0 && tok.parts) {
        let c = 0;
        tok.parts.forEach((pt) => {
          const win = wins[line.unit][pt.w];
          if (!win) return;
          const step = clamp(((win.b - win.a) * 0.9) / pt.n, 0.018, 0.12);
          for (let k = 0; k < pt.n && base + c < ev.length; k++, c++) {
            ev[base + c].t = win.a + k * step;
            ev[base + c].anch = true;
          }
        });
      }
    });
  });

  let prev = -Infinity;
  ev.forEach((e) => {
    if (e.anch) {
      e.t = Math.max(e.t, prev + 0.012);
      prev = e.t;
    }
  });
  let lastAnchor = 0;
  ev.forEach((e) => {
    if (e.anch) lastAnchor = e.t;
  });

  let i = 0;
  while (i < ev.length) {
    const e = ev[i];
    if (e.anch || e.unit < 0) {
      i++;
      continue;
    }
    let j = i;
    while (j + 1 < ev.length && !ev[j + 1].anch && ev[j + 1].unit === e.unit) j++;
    const nextA = j + 1 < ev.length && ev[j + 1].anch && ev[j + 1].unit === e.unit ? ev[j + 1] : null;
    if (nextA) {
      let q = j;
      let tEnd = nextA.t - 0.03;
      for (; q >= i && !ev[q].line.closer; q--) {
        ev[q].t = tEnd;
        tEnd -= 0.02;
      }
      if (q >= i) {
        const rows = new Set();
        for (let r = i; r <= q; r++) rows.add(ev[r].li);
        const before = i > 0 ? ev[i - 1].t : 0;
        const per = clamp((tEnd - 0.1 - (before + 0.05)) / rows.size, 0.07, 0.24);
        let lineEnd = tEnd - 0.05;
        let cur = ev[q].li;
        let c = 0;
        for (; q >= i; q--) {
          if (ev[q].li !== cur) {
            cur = ev[q].li;
            lineEnd -= per;
            c = 0;
          }
          ev[q].t = lineEnd - c * 0.02;
          c++;
        }
      }
    } else {
      const before = i > 0 && ev[i - 1].unit === e.unit ? ev[i - 1].t : units[e.unit].time;
      for (let q = i; q <= j; q++) ev[q].t = before + 0.04 + (q - i) * 0.022;
    }
    i = j + 1;
  }

  const lastUnitEnd = units.length ? Math.max(...units.map((u) => u.time + 0.3)) : 0;
  let tailT = Math.max(lastAnchor + 0.5, Math.min(lastUnitEnd + 0.4, dur - 1.7));
  ev.forEach((e) => {
    if (e.unit === -1) e.t = -9;
    else if (e.unit === -2) {
      e.t = tailT;
      tailT += e.tok.text === " " ? 0.02 : 0.07;
    }
  });

  prev = -Infinity;
  ev.forEach((e) => {
    e.t = Math.max(e.t, prev + 0.004);
    prev = e.t;
    e.line.times[e.col] = e.t;
  });

  doc.forEach((line) => {
    line.tokens.forEach((tok) => {
      tok.t0 = line.times[tok.c0];
      tok.t1 = line.times[tok.c1 - 1];
    });
    line.t0 = Math.min(...line.times);
    line.t1 = Math.max(...line.times);
    line.born = line.unit === -1 ? -10 : line.t0 - 0.14;
  });
  for (let li = 1; li < doc.length; li++) doc[li].born = Math.max(doc[li].born, doc[li - 1].born);

  const gaps = [];
  const unitEnd = new Array(units.length).fill(0);
  const unitStart = new Array(units.length).fill(Infinity);
  doc.forEach((line) => {
    if (line.unit >= 0) {
      unitEnd[line.unit] = Math.max(unitEnd[line.unit], line.t1);
      unitStart[line.unit] = Math.min(unitStart[line.unit], line.born);
    }
  });
  for (let u = 0; u + 1 < units.length; u++) {
    const a = unitEnd[u] + 0.3;
    const b = unitStart[u + 1] - 0.45;
    if (b - a >= 1.0) gaps.push({ a, b });
  }

  return {
    doc,
    units,
    ev,
    evT: Float64Array.from(ev.map((e) => e.t)),
    born: Float64Array.from(doc.map((l) => l.born)),
    gaps,
    dur,
    firstBorn: doc.length > 1 ? doc[1].born : 0.5,
    lastT: ev.length ? ev[ev.length - 1].t : 0,
    unitEnd,
  };
}

function caretAt(tl, t) {
  const { doc, ev, evT, born } = tl;
  const idx = upperBound(evT, t);
  const b = Math.max(0, upperBound(born, t));
  if (idx < 0) return { li: b, col: b === 0 ? doc[0].text.length : 0, last: -9 };
  const e = ev[idx];
  if (e.li >= b) return { li: e.li, col: e.col + 1, last: evT[idx] };
  return { li: b, col: 0, last: evT[idx] };
}

const typedCount = (line, t) => upperBound(line.times, t) + 1;

/* ------------------------------------------- Gaussian Blur & DOF Mipmaps */

function boxesForGauss(sigma, n) {
  const ideal = Math.sqrt((12 * sigma * sigma) / n + 1);
  let wl = Math.floor(ideal);
  if (wl % 2 === 0) wl--;
  const wu = wl + 2;
  const m = Math.round((12 * sigma * sigma - n * wl * wl - 4 * n * wl - 3 * n) / (-4 * wl - 4));
  return Array.from({ length: n }, (_, i) => (i < m ? wl : wu));
}

function blurPass(src, dst, w, h, r, horiz) {
  const len = horiz ? w : h;
  const outer = horiz ? h : w;
  const stepI = horiz ? 4 : w * 4;
  const stepO = horiz ? w * 4 : 4;
  const inv = 1 / (2 * r + 1);
  for (let o = 0; o < outer; o++) {
    const base = o * stepO;
    for (let ch = 0; ch < 3; ch++) {
      let sum = 0;
      for (let k = 0; k <= r && k < len; k++) sum += src[base + k * stepI + ch];
      for (let x = 0; x < len; x++) {
        dst[base + x * stepI + ch] = sum * inv;
        const add = x + r + 1;
        const sub = x - r;
        if (add < len) sum += src[base + add * stepI + ch];
        if (sub >= 0) sum -= src[base + sub * stepI + ch];
      }
    }
  }
}

function gaussBlur(data, w, h, sigma) {
  if (sigma < 0.4) return;
  const tmp = new Uint8ClampedArray(data.length);
  for (const size of boxesForGauss(sigma, 3)) {
    const r = Math.max(0, (size - 1) >> 1);
    blurPass(data, tmp, w, h, r, true);
    blurPass(tmp, data, w, h, r, false);
  }
}

const LEVELS = [0, 1.3, 2.8, 5, 8.5, 13];
const LEVEL_SCALE = [1.5, 1.5, 1.0, 0.7, 0.5, 0.35];

function paintLine(put, wave, S, line, t, hot) {
  const cnt = t === Infinity ? line.text.length : typedCount(line, t);
  if (cnt <= 0) return;
  const cw = S.cw;
  for (const run of line.runs) {
    const n = Math.min(run.text.length, cnt - run.c0);
    if (n <= 0) continue;
    const col = COLORS[run.role] || COLORS.pun;
    const font = run.role === "cm" || run.role === "cmt" ? "codeI" : "code";
    let k = 0;
    while (k < n) {
      let m = Math.min(6, n - k);
      const age = hot ? t - line.times[run.c0 + k] : 9;
      if (hot) {
        if (age < 0.3) m = 1;
        else {
          let q = 1;
          while (q < m && t - line.times[run.c0 + k + q] >= 0.3) q++;
          m = q;
        }
      }
      put(run.text.slice(k, k + m), (line.x0 + run.c0 + k) * cw, col, age < 0.3 ? 1 - age / 0.3 : 0, font);
      k += m;
    }
  }
  for (const tok of line.tokens) {
    if (!(tok.err || tok.sq)) continue;
    if (t !== Infinity && t < tok.t1 + 0.25) continue;
    wave((line.x0 + tok.c0) * cw, (line.x0 + tok.c1) * cw);
  }
}

async function lineLevel(S, line, lv) {
  if (line.cache[lv]) return line.cache[lv];
  const sg = LEVELS[lv];
  const s = LEVEL_SCALE[lv];
  const pad = Math.ceil(sg * 3) + 6;
  const x0 = line.x0 * S.cw - pad;
  const y0 = -FS * 1.0 - pad;
  const w = Math.max(2, Math.ceil((line.text.length * S.cw + pad * 2) * s));
  const h = Math.max(2, Math.ceil((FS * 1.45 + pad * 2) * s));
  const cv = createCanvas(w, h);
  const c = cv.getContext("2d");
  c.fillStyle = "#000";
  c.fillRect(0, 0, w, h);
  c.setTransform(s, 0, 0, s, -x0 * s, -y0 * s);
  c.globalCompositeOperation = "lighter";
  paintLine(
    (str, x, col, _hot, fk) => {
      c.font = F[fk];
      c.fillStyle = rgba(col, 1);
      c.fillText(str, x, 0);
    },
    (xa, xb) => {
      c.strokeStyle = rgba(hex("#ff4d6d"), 0.95);
      c.lineWidth = 2.4;
      c.beginPath();
      for (let x = xa, k = 0; x <= xb; x += 3, k++) {
        const y = FS * 0.3 + (k % 2 ? 2.4 : -0.2);
        if (k) c.lineTo(x, y);
        else c.moveTo(x, y);
      }
      c.stroke();
    },
    S,
    line,
    Infinity,
    false
  );
  c.setTransform(1, 0, 0, 1, 0, 0);
  const id = c.getImageData(0, 0, w, h);
  gaussBlur(id.data, w, h, sg * s);
  c.putImageData(id, 0, 0);
  const img = await loadImage(cv.toBuffer("image/png"));
  line.cache[lv] = { img, x0, y0, s, w, h };
  return line.cache[lv];
}

/* ------------------------------------------- 3D Projection & Spring Camera */

function makeProj(cam) {
  const cr = Math.cos(cam.roll);
  const sr = Math.sin(cam.roll);
  const cp = Math.cos(cam.pitch);
  const sp = Math.sin(cam.pitch);
  const cy = Math.cos(cam.yaw);
  const sy = Math.sin(cam.yaw);
  const r00 = cy * cr - sy * sp * sr;
  const r01 = -cp * sr;
  const r10 = cy * sr + sy * sp * cr;
  const r11 = cp * cr;
  const r20 = -sy * cp;
  const r21 = sp;
  const z = cam.z;
  const fx = cam.fx;
  const fy = cam.fy;
  return (x, y) => {
    const qx = (x - fx) * z;
    const qy = (y - fy) * z;
    const k = FOCAL / Math.max(80, FOCAL + r20 * qx + r21 * qy);
    return [W / 2 + (r00 * qx + r01 * qy) * k, H / 2 + (r10 * qx + r11 * qy) * k, k * z];
  };
}

function affineAt(P, x, y, w, h, up) {
  const p0 = P(x, y);
  const p1 = P(x + w, y);
  if ((p0[0] > W + 160 && p1[0] > W + 160) || (p0[0] < -160 && p1[0] < -160)) return null;
  if (p0[1] > H + 200 || p0[1] < -200) return null;
  const p2 = P(x, up ? y - h : y + h);
  return [(p1[0] - p0[0]) / w, (p1[1] - p0[1]) / w, (p2[0] - p0[0]) / h, (p2[1] - p0[1]) / h, p0[0], p0[1]];
}

function spring(o, target, w, dt) {
  const f = 1 + 2 * dt * w;
  const oo = w * w;
  const hoo = dt * oo;
  const hhoo = dt * hoo;
  const det = 1 / (f + hhoo);
  const nx = (f * o.x + dt * o.v + hhoo * target) * det;
  o.v = (o.v + hoo * (target - o.x)) * det;
  o.x = nx;
}

function pullAt(tl, t) {
  let p = 0;
  for (const g of tl.gaps) {
    const up = smooth(clamp((t - g.a) / 0.45));
    const dn = smooth(clamp((g.b - t) / 0.45));
    p = Math.max(p, Math.min(up, dn));
  }
  return p;
}

function buildStyles(doc, units, seed) {
  const rnd = makeRng(seed ^ 0x2f6b9d);
  let sign = rnd() < 0.5 ? 1 : -1;
  let st = { pitch: 0.03, yaw: 0.1, mag: 0.06 };
  doc.forEach((line) => {
    if (line.unit >= 0 && !line.closer) {
      sign = -sign;
      if (units[line.unit].fresh) {
        st = { pitch: (rnd() - 0.4) * 0.08, yaw: (rnd() < 0.5 ? 1 : -1) * (0.05 + rnd() * 0.1), mag: 0.045 + rnd() * 0.05 };
      }
    }
    line.style = {
      roll: sign * st.mag + (rnd() - 0.5) * 0.03,
      pitch: st.pitch + (rnd() - 0.5) * 0.025,
      yaw: st.yaw + (rnd() - 0.5) * 0.05,
    };
  });
}

function makeDirector(S) {
  const mk = (x) => ({ x, v: 0 });
  return {
    fx: mk(S.titleX),
    fy: mk(S.titleY),
    lz: mk(Math.log(S.zMacro * 0.5)),
    roll: mk(-0.13),
    pitch: mk(-0.05),
    yaw: mk(0.12),
    seen: 0,
    rnd: makeRng(S.seed ^ 0x51ed27),
  };
}

function focusX(S, zt, li, col) {
  const line = S.doc[li];
  const cx = (line.x0 + col) * S.cw;
  const sx = line.x0 * S.cw;
  return Math.max(cx - (0.08 * W) / zt, sx + (0.42 * W) / zt);
}

function stepCam(S, t, dt) {
  const { tl, doc, dir, env } = S;
  const car = caretAt(tl, t + 0.2);
  const carX = caretAt(tl, t + 0.27);
  const pull = pullAt(tl, t);
  const out = smooth(clamp((t - (tl.dur - 2.3)) / 1.5));
  const intro = 1 - smooth(clamp(t / S.introEnd));
  while (dir.seen + 1 < doc.length && doc[dir.seen + 1].born <= t + 0.2) {
    dir.seen++;
    const line = doc[dir.seen];
    const k = line.closer ? 0.25 : 1;
    const sgn = line.style.roll >= 0 ? 1 : -1;
    dir.roll.v += -sgn * 3.6 * k;
    dir.pitch.v += (dir.rnd() - 0.5) * 2.4 * k;
    dir.yaw.v += (dir.rnd() - 0.5) * 3.4 * k;
    dir.lz.v += 1.4 * k;
  }
  if (env.onset > 0.55 && dir.rnd() < 0.5) dir.pitch.v += (dir.rnd() - 0.5) * 0.9 * env.onset;

  const zt =
    S.zMacro *
    mix(1, 0.4, pull) *
    mix(1, S.zFit / S.zMacro, out) *
    mix(1, 0.5, intro) *
    (1 + 0.03 * env.bass + 0.012 * Math.sin(t * 0.9));
  const zFocus = S.zMacro * mix(1, 0.4, pull);
  let fxT = focusX(S, zFocus, carX.li, carX.col);
  let fyT = car.li * LH - 0.28 * FS - pull * 2.1 * LH;
  fxT = mix(fxT, S.docCx, pull * 0.45);
  fxT = mix(fxT, S.docCx, out);
  fyT = mix(fyT, S.docCy, out);
  fxT = mix(fxT, S.titleX, intro);
  fyT = mix(fyT, S.titleY, intro);

  const st = doc[car.li].style;
  const calm = 1 - out;
  const rollT = (st.roll * calm - 0.13 * intro) * (1 - 0.5 * pull);
  const pitchT = st.pitch * calm - 0.05 * intro - 0.1 * pull;
  const yawT = st.yaw * calm + 0.12 * intro + 0.2 * pull + 0.05 * Math.sin(t * 0.7) * out;

  const errX = Math.abs(fxT - dir.fx.x) * Math.exp(dir.lz.x);
  spring(dir.fx, fxT, 7.5 + 7 * smooth(clamp((errX - 0.3 * W) / (0.7 * W))), dt);
  spring(dir.fy, fyT, 8.5, dt);
  spring(dir.lz, Math.log(zt), 4.6, dt);
  spring(dir.roll, rollT + 0.004 * Math.sin(t * 1.7), 6.2, dt);
  spring(dir.pitch, pitchT, 6.2, dt);
  spring(dir.yaw, yawT, 6.2, dt);

  const speed =
    (Math.abs(dir.fx.v) + Math.abs(dir.fy.v)) * Math.exp(dir.lz.x) +
    (Math.abs(dir.roll.v) + Math.abs(dir.yaw.v) + Math.abs(dir.pitch.v)) * 450 +
    Math.abs(dir.lz.v) * 500;
  return {
    speed,
    fx: dir.fx.x,
    fy: dir.fy.x,
    z: Math.exp(dir.lz.x),
    roll: dir.roll.x,
    pitch: dir.pitch.x,
    yaw: dir.yaw.x,
    pull,
    out,
    intro,
    dof: clamp(1 - 0.78 * pull - 0.92 * out, 0.05, 1),
    car,
  };
}

/* ----------------------------------------------------- 3D Layer Drawing */

const brightAt = (d) => (d < 0.55 ? 1 : 0.2 + 0.8 * Math.exp(-(d - 0.55) * 0.8));

function setTx(ctx, a, sc = 1) {
  ctx.setTransform(a[0] * sc, a[1] * sc, a[2] * sc, a[3] * sc, a[4], a[5]);
}

function textAt(S, P, str, x, yb, col, alpha, fk, up, sc = 1, ox = 0) {
  const a = affineAt(P, x, yb, Math.max(S.cw, str.length * S.cw), FS, up);
  if (!a) return;
  const ctx = S.ctx;
  setTx(ctx, a, sc);
  if (S.curFont !== fk) {
    ctx.font = F[fk];
    S.curFont = fk;
  }
  ctx.fillStyle = rgba(col, alpha);
  ctx.fillText(str, ox, 0);
}

function waveAt(S, P, xa, xb, yb, alpha) {
  const ctx = S.ctx;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.strokeStyle = rgba([255, 77, 109], 0.9 * alpha);
  ctx.lineWidth = Math.max(1, 2.4 * P(xa, yb)[2]);
  ctx.beginPath();
  let k = 0;
  for (let x = xa; x <= xb; x += 3, k++) {
    const p = P(x, yb + FS * 0.3 + (k % 2 ? 2.4 : -0.2));
    if (k) ctx.lineTo(p[0], p[1]);
    else ctx.moveTo(p[0], p[1]);
  }
  ctx.stroke();
}

function drawLineVector(S, P, line, yb, t, alpha, hot) {
  paintLine(
    (str, x, col, h, fk) => textAt(S, P, str, x, yb, h ? mixW(col, h * 0.5) : col, alpha, fk, false),
    (xa, xb) => waveAt(S, P, xa, xb, yb, alpha),
    S,
    line,
    t,
    hot
  );
}

function drawStrips(S, P, c, yb, alpha) {
  const ctx = S.ctx;
  const strip = Math.max(16, Math.round(8 * S.cw * c.s));
  const ya = yb + c.y0;
  const yc = ya + c.h / c.s;
  ctx.globalAlpha = clamp(alpha);
  for (let sx = 0; sx < c.w; sx += strip) {
    const sw = Math.min(strip, c.w - sx);
    const xa = c.x0 + sx / c.s;
    const xb = c.x0 + (sx + sw) / c.s;
    const p0 = P(xa, ya);
    const p1 = P(xb, ya);
    if ((p0[0] > W + 200 && p1[0] > W + 200) || (p0[0] < -200 && p1[0] < -200)) continue;
    const p2 = P(xa, yc);
    if (p0[1] > H + 300 && p2[1] > H + 300) continue;
    if (p0[1] < -300 && p2[1] < -300) continue;
    ctx.setTransform((p1[0] - p0[0]) / sw, (p1[1] - p0[1]) / sw, (p2[0] - p0[0]) / c.h, (p2[1] - p0[1]) / c.h, p0[0], p0[1]);
    ctx.drawImage(c.img, sx, 0, sw, c.h, 0, 0, sw, c.h);
  }
  ctx.globalAlpha = 1;
}

function polyPath(ctx, pts) {
  ctx.beginPath();
  pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
  ctx.closePath();
}

const quadAt = (P, x0, y0, x1, y1) => [P(x0, y0), P(x1, y0), P(x1, y1), P(x0, y1)];

function fillQuad(S, P, x0, y0, x1, y1, color) {
  const ctx = S.ctx;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  polyPath(ctx, quadAt(P, x0, y0, x1, y1));
  ctx.fillStyle = color;
  ctx.fill();
}

function drawBand(S, P, cam, amt) {
  if (amt < 0.01) return;
  const ctx = S.ctx;
  const yc = cam.fy;
  const hh = 0.5 * LH;
  const xa = cam.fx - (1.6 * W) / cam.z;
  const xb = cam.fx + (1.6 * W) / cam.z;
  const mt = P(cam.fx, yc - hh);
  const mb = P(cam.fx, yc + hh);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const g = ctx.createLinearGradient(mt[0], mt[1], mb[0], mb[1]);
  g.addColorStop(0, rgba([84, 120, 255], 0));
  g.addColorStop(0.1, rgba([84, 120, 255], 0.25 * amt));
  g.addColorStop(0.5, rgba([98, 108, 255], 0.15 * amt));
  g.addColorStop(0.9, rgba([84, 150, 255], 0.25 * amt));
  g.addColorStop(1, rgba([84, 150, 255], 0));
  polyPath(ctx, quadAt(P, xa, yc - hh * 1.25, xb, yc + hh * 1.25));
  ctx.fillStyle = g;
  ctx.fill();
  const fl = ctx.createLinearGradient(mb[0], mb[1], P(cam.fx, yc + hh + 1.5 * LH)[0], P(cam.fx, yc + hh + 1.5 * LH)[1]);
  fl.addColorStop(0, rgba([70, 120, 255], 0.14 * amt));
  fl.addColorStop(1, rgba([70, 120, 255], 0));
  polyPath(ctx, quadAt(P, xa, yc + hh, xb, yc + hh + 1.5 * LH));
  ctx.fillStyle = fl;
  ctx.fill();
  ctx.strokeStyle = rgba([150, 195, 255], 0.5 * amt);
  ctx.lineWidth = Math.max(1, 1.5 * cam.z);
  for (const y of [yc - hh * 0.82, yc + hh * 0.82]) {
    const a = P(xa, y);
    const b = P(xb, y);
    ctx.beginPath();
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
    ctx.stroke();
  }
}

function drawReflection(S, P, cam, t, amt) {
  if (amt < 0.02) return;
  const ctx = S.ctx;
  const axis = cam.fy + 0.5 * LH + 2;
  const base = Math.round((cam.fy + 0.28 * FS) / LH);
  for (let li = base - 1; li <= base + 1; li++) {
    if (li < 0 || li >= S.doc.length) continue;
    const line = S.doc[li];
    if (line.born > t) continue;
    const yb = li * LH;
    const d = Math.abs(yb - 0.28 * FS - cam.fy) / LH;
    const w = clamp(1 - d / 0.95);
    if (w < 0.03) continue;
    for (const off of [0, 1.6, 3.2]) {
      const yr = 2 * axis - yb + off;
      paintLine(
        (str, x, col, _h, fk) => {
          const a = affineAt(P, x, yr, Math.max(S.cw, str.length * S.cw), FS, true);
          if (!a) return;
          setTx(ctx, a);
          if (S.curFont !== fk) {
            ctx.font = F[fk];
            S.curFont = fk;
          }
          const g = ctx.createLinearGradient(0, 0, 0, -FS * 0.95);
          g.addColorStop(0, rgba(col, 0.15 * w * amt));
          g.addColorStop(1, rgba(col, 0));
          ctx.fillStyle = g;
          ctx.fillText(str, 0, 0);
        },
        () => {},
        S,
        line,
        t,
        false
      );
    }
  }
}

function drawCaret(S, P, cam, t, car, amt) {
  if (amt < 0.02) return;
  const ctx = S.ctx;
  const line = S.doc[car.li];
  const x = (line.x0 + car.col) * S.cw - 1.4;
  const yb = car.li * LH;
  const idle = t - car.last;
  const on = idle < 0.5 ? 1 : Math.floor((idle - 0.5) * 2.3) % 2 === 0 ? 1 : 0.1;
  const hot = Math.max(0, 1 - idle / 0.3);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  for (const [w, a, col] of [
    [26, 0.035, [80, 150, 255]],
    [14, 0.07, [90, 170, 255]],
    [7, 0.14, [130, 200, 255]],
  ]) {
    polyPath(ctx, quadAt(P, x - w / 2 + 1.6, yb - 0.98 * FS, x + w / 2 + 1.6, yb + 0.27 * FS));
    ctx.fillStyle = rgba(col, a * on * amt * (0.8 + 0.5 * hot));
    ctx.fill();
  }
  polyPath(ctx, quadAt(P, x, yb - 0.98 * FS, x + 3.4, yb + 0.27 * FS));
  ctx.fillStyle = rgba([255, 255, 255], 0.98 * on * amt);
  ctx.fill();
  const mid = yb - 0.3 * FS;
  const a = P(x - (0.8 * W) / cam.z, mid);
  const m = P(x, mid);
  const b = P(x + (0.8 * W) / cam.z, mid);
  const g = ctx.createLinearGradient(a[0], a[1], b[0], b[1]);
  g.addColorStop(0, rgba([90, 180, 255], 0));
  g.addColorStop(0.5, rgba([150, 215, 255], (0.06 + 0.2 * hot) * on * amt));
  g.addColorStop(1, rgba([90, 180, 255], 0));
  ctx.strokeStyle = g;
  ctx.lineWidth = Math.max(1.5, 3 * m[2]);
  ctx.beginPath();
  ctx.moveTo(a[0], a[1]);
  ctx.lineTo(b[0], b[1]);
  ctx.stroke();
}

function drawBracketBoxes(S, P, t, car, amt) {
  const line = S.doc[car.li];
  const tok = line.tokens.find((k) => k.pair && k.c1 === car.col && ")]}".includes(k.text));
  if (!tok || t - car.last > 0.9) return;
  const ctx = S.ctx;
  const a = clamp(1 - (t - car.last) / 0.9) * amt;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  for (const [ln, tk] of [
    [line, tok],
    [tok.pair.line, tok.pair.tok],
  ]) {
    const yb = ln.li * LH;
    const x0 = (ln.x0 + tk.c0) * S.cw;
    polyPath(ctx, quadAt(P, x0 - 2, yb - 0.88 * FS, x0 + S.cw + 2, yb + 0.22 * FS));
    ctx.fillStyle = rgba([140, 190, 255], 0.14 * a);
    ctx.fill();
    ctx.strokeStyle = rgba([170, 215, 255], 0.75 * a);
    ctx.lineWidth = Math.max(1, 1.6 * P(x0, yb)[2]);
    ctx.stroke();
  }
}

function drawPopup(S, P, t, car, amt) {
  if (amt < 0.02) return;
  const ctx = S.ctx;
  for (const li of [car.li, car.li - 1]) {
    const line = S.doc[li];
    if (!line) continue;
    for (const tok of line.tokens) {
      if (!tok.pop) continue;
      const tin = tok.t0 + (tok.t1 - tok.t0) * 0.35;
      const tout = tok.t1 + 0.32;
      if (t < tin || t > tout + 0.15) continue;
      const a = smooth(clamp((t - tin) / 0.14)) * (1 - smooth(clamp((t - tout) / 0.15))) * amt;
      if (a < 0.02) continue;
      const rows = [tok.text, ...tok.pop];
      const cols = Math.max(...rows.map((r) => r.length)) + 8;
      const cw = S.cw;
      const rh = 0.8 * LH;
      const x0 = (line.x0 + tok.c0) * cw - 0.5 * cw;
      const y0 = li * LH + 0.48 * LH + (1 - a) * 8;
      const x1 = x0 + cols * cw;
      const y1 = y0 + rows.length * rh;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      polyPath(ctx, quadAt(P, x0 - 6, y0 - 6, x1 + 6, y1 + 6));
      ctx.fillStyle = rgba([60, 90, 255], 0.1 * a);
      ctx.fill();
      polyPath(ctx, quadAt(P, x0, y0, x1, y1));
      ctx.fillStyle = rgba([13, 12, 32], 0.98 * a);
      ctx.fill();
      ctx.strokeStyle = rgba([120, 130, 255], 0.5 * a);
      ctx.lineWidth = Math.max(1, 1.8 * P(x0, y0)[2]);
      ctx.stroke();
      fillQuad(S, P, x0 + 1, y0 + 1, x1 - 1, y0 + rh - 1, rgba([34, 66, 180], 0.88 * a));
      rows.forEach((r, i) => {
        const ry = y0 + i * rh;
        fillQuad(S, P, x0 + 0.5 * cw, ry + 0.22 * rh, x0 + 1.3 * cw, ry + 0.78 * rh, rgba(i ? [140, 110, 220] : [190, 150, 255], 0.95 * a));
        textAt(S, P, r, x0 + 2.0 * cw, ry + 0.7 * rh, i ? [210, 218, 255] : [255, 255, 255], a, "code", false, 0.82);
        textAt(S, P, i ? "method" : "fn", x1 - 6.2 * cw, ry + 0.7 * rh, [150, 160, 215], a * 0.8, "codeR", false, 0.6);
      });
    }
  }
}

function drawChrome(S, P, _t, amt) {
  if (amt < 0.02) return;
  const cw = S.cw;
  const ch = S.chrome;
  const tx = -3.2 * cw;
  textAt(S, P, ch.file, tx, ch.titleY, [236, 240, 255], amt, "uiB", false, 0.95);
  textAt(S, P, ch.sep, tx + ch.wFile * 0.95, ch.titleY, [120, 128, 190], amt, "ui", false, 0.95);
  textAt(S, P, ch.title, tx + (ch.wFile + ch.wSep) * 0.95, ch.titleY, [199, 146, 255], amt, "uiB", false, 0.95);
  const ty = ch.tabY;
  fillQuad(S, P, tx, ty - 1.02 * LH, tx + (ch.wTab + 6.4 * cw), ty + 0.38 * LH, rgba([30, 34, 80], 0.6 * amt));
  fillQuad(S, P, tx, ty - 1.02 * LH, tx + (ch.wTab + 6.4 * cw), ty - 1.02 * LH + 3, rgba([95, 180, 255], 0.95 * amt));
  fillQuad(S, P, tx + 0.7 * cw, ty - 0.68 * LH, tx + 2.3 * cw, ty - 0.02 * LH, rgba([49, 120, 198], 0.95 * amt));
  textAt(S, P, "TS", tx + 0.78 * cw, ty - 0.18 * LH, [255, 255, 255], amt, "uiB", false, 0.62);
  textAt(S, P, ch.tab, tx + 2.9 * cw, ty - 0.14 * LH, [223, 230, 255], amt, "ui", false, 0.8);
  fillQuad(S, P, tx + ch.wTab + 4.6 * cw, ty - 0.46 * LH, tx + ch.wTab + 5.4 * cw, ty - 0.2 * LH, rgba([255, 255, 255], 0.65 * amt));
  const by = ch.crumbY;
  textAt(S, P, ch.tab, tx, by, [135, 145, 196], amt, "ui", false, 0.74);
  const bx = tx + ch.wTab * 0.925 + 0.6 * cw;
  textAt(S, P, ">", bx, by, [95, 104, 160], amt, "codeR", false, 0.7);
  fillQuad(S, P, bx + 1.5 * cw, by - 0.52 * LH, bx + 2.1 * cw, by - 0.14 * LH, rgba([190, 140, 255], 0.9 * amt));
  textAt(S, P, ch.fn, bx + 2.6 * cw, by, [190, 200, 245], amt, "ui", false, 0.74);
}

function drawGutter(S, P, t, cam, lo, hi) {
  const cw = S.cw;
  for (let li = lo; li <= hi; li++) {
    const line = S.doc[li];
    if (line.born > t) continue;
    const yb = li * LH;
    const d = Math.abs(yb - 0.28 * FS - cam.fy) / LH;
    const lam = clamp((d - 1.35) * 1.45 * cam.dof, 0, 5);
    const b = brightAt(d) * (1 - smooth(clamp((lam - 0.3) / 1.2)));
    if (b < 0.02) continue;
    const num = String(li + 1);
    const col = d < 0.55 ? [196, 208, 255] : DIM;
    textAt(S, P, num, -(2 + num.length) * cw, yb, col, b, "codeR", false);
    if (li) fillQuad(S, P, -1.0 * cw, yb - 0.28 * FS - 0.44 * LH, -0.84 * cw, yb - 0.28 * FS + 0.44 * LH, rgba([63, 224, 138], 0.75 * b));
    for (let k = 0; k < line.ind; k++) {
      const gx = k * INDENT * cw + 0.3 * cw;
      fillQuad(S, P, gx, yb - 0.28 * FS - 0.5 * LH, gx + 1.6, yb - 0.28 * FS + 0.5 * LH, rgba([150, 165, 255], (d < 1.2 ? 0.16 : 0.08) * b));
    }
  }
}

function drawMinimap(S, P, t, lo, hi, amt) {
  if (amt < 0.02) return;
  const cw = S.cw;
  const mx = S.mapX;
  S.ctx.setTransform(1, 0, 0, 1, 0, 0);
  for (let li = lo; li <= hi; li++) {
    const line = S.doc[li];
    if (line.born > t) continue;
    const yb = li * LH - 0.28 * FS;
    for (const run of line.runs) {
      const col = COLORS[run.role] || COLORS.pun;
      const x0 = mx + (line.x0 + run.c0) * cw * 0.45;
      fillQuad(S, P, x0, yb - 0.17 * LH, x0 + run.text.length * cw * 0.45 - 1, yb + 0.17 * LH, rgba(col, 0.62 * amt));
    }
  }
  fillQuad(S, P, mx - 0.6 * cw, -0.6 * LH, mx - 0.6 * cw + 2, S.doc.length * LH, rgba([150, 165, 255], 0.16 * amt));
}

function makeSprite(col) {
  const cv = createCanvas(64, 64);
  const c = cv.getContext("2d");
  const g = c.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, rgba(col, 1));
  g.addColorStop(0.35, rgba(col, 0.35));
  g.addColorStop(1, rgba(col, 0));
  c.fillStyle = g;
  c.fillRect(0, 0, 64, 64);
  return cv;
}

async function makeBackground() {
  const cv = createCanvas(W, H);
  const c = cv.getContext("2d");
  const g = c.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, "#0b0922");
  g.addColorStop(0.55, "#06050f");
  g.addColorStop(1, "#030208");
  c.fillStyle = g;
  c.fillRect(0, 0, W, H);
  for (const [x, y, r, col, a] of [
    [0.88, 0.14, 0.75, [120, 70, 255], 0.2],
    [0.06, 0.86, 0.65, [0, 190, 255], 0.12],
    [0.5, 0.5, 0.55, [60, 70, 200], 0.08],
  ]) {
    const rg = c.createRadialGradient(x * W, y * H, 0, x * W, y * H, r * H);
    rg.addColorStop(0, rgba(col, a));
    rg.addColorStop(1, rgba(col, 0));
    c.fillStyle = rg;
    c.fillRect(0, 0, W, H);
  }
  return loadImage(cv.toBuffer("image/png"));
}

function makeLuts(seed) {
  const vig = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const dx = (x - W / 2) / (W / 2);
      const dy = (y - H / 2) / (H / 2);
      const r = Math.sqrt(dx * dx * 0.9 + dy * dy * 0.55);
      vig[y * W + x] = 1 - 0.62 * smooth(clamp((r - 0.38) / 0.95));
    }
  }
  const rnd = makeRng(seed ^ 0x77aa11);
  const noise = new Int8Array(65536);
  for (let i = 0; i < noise.length; i++) noise[i] = Math.round((rnd() + rnd() + rnd() - 1.5) * 4.2);
  const ox = new Int8Array(W);
  const oxS = new Int8Array(W);
  for (let x = 0; x < W; x++) {
    ox[x] = Math.round(((x - W / 2) / (W / 2)) * 2.6);
    oxS[x] = Math.round(((x - W / 2) / (W / 2)) * 6);
  }
  return { vig, noise, ox, oxS };
}

function makeGlowState() {
  const gw = W >> 3;
  const gh = H >> 3;
  const gx0 = new Int16Array(W);
  const gfx = new Float32Array(W);
  for (let x = 0; x < W; x++) {
    const f = (x - 4) / 8;
    const i = clamp(Math.floor(f), 0, gw - 1);
    gx0[x] = i;
    gfx[x] = clamp(f - i, 0, 1);
  }
  const gy0 = new Int16Array(H);
  const gfy = new Float32Array(H);
  for (let y = 0; y < H; y++) {
    const f = (y - 4) / 8;
    const i = clamp(Math.floor(f), 0, gh - 1);
    gy0[y] = i;
    gfy[y] = clamp(f - i, 0, 1);
  }
  return {
    gw,
    gh,
    a8: new Uint8ClampedArray(gw * gh * 4),
    a16: new Uint8ClampedArray((gw >> 1) * (gh >> 1) * 4),
    rb: new Float32Array((gw + 1) * 3),
    gx0,
    gfx,
    gy0,
    gfy,
  };
}

function makeGlow(src, G) {
  const { a8, a16, gw, gh } = G;
  for (let y = 0; y < gh; y++) {
    for (let x = 0; x < gw; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (let k = 0; k < 4; k++) {
        const i = ((y * 8 + (k & 2 ? 6 : 2)) * W + x * 8 + (k & 1 ? 6 : 2)) << 2;
        const rr = src[i];
        const gg = src[i + 1];
        const bb = src[i + 2];
        const v = rr > gg ? (rr > bb ? rr : bb) : gg > bb ? gg : bb;
        if (v > 58) {
          let kk = (v - 58) / 150;
          if (kk > 1) kk = 1;
          kk = kk * kk * 1.3;
          r += rr * kk;
          g += gg * kk;
          b += bb * kk;
        }
      }
      const o = (y * gw + x) << 2;
      a8[o] = r * 0.25;
      a8[o + 1] = g * 0.25;
      a8[o + 2] = b * 0.25;
      a8[o + 3] = 255;
    }
  }
  const w2 = gw >> 1;
  const h2 = gh >> 1;
  for (let y = 0; y < h2; y++) {
    for (let x = 0; x < w2; x++) {
      const o = (y * w2 + x) << 2;
      const i0 = (y * 2 * gw + x * 2) << 2;
      const i1 = i0 + (gw << 2);
      for (let c = 0; c < 3; c++) a16[o + c] = (a8[i0 + c] + a8[i0 + 4 + c] + a8[i1 + c] + a8[i1 + 4 + c]) >> 2;
      a16[o + 3] = 255;
    }
  }
  gaussBlur(a8, gw, gh, 1.7);
  gaussBlur(a16, w2, h2, 1.5);
  for (let y = 0; y < gh; y++) {
    const sy = Math.min(h2 - 1, y >> 1) * w2;
    for (let x = 0; x < gw; x++) {
      const i = (y * gw + x) << 2;
      const j = (sy + Math.min(w2 - 1, x >> 1)) << 2;
      a8[i] = a8[i] * 0.8 + a16[j] * 1.0;
      a8[i + 1] = a8[i + 1] * 0.8 + a16[j + 1] * 1.0;
      a8[i + 2] = a8[i + 2] * 0.8 + a16[j + 2] * 1.0;
    }
  }
  return a8;
}

function finalize(S, _t, fade, flash, gAmt, strong) {
  const src = S.ctx.getImageData(0, 0, W, H).data;
  const G = S.glow;
  const gl = makeGlow(src, G);
  const out = new Uint8ClampedArray(W * H * 4);
  const { vig, noise } = S.luts;
  const ox = strong > 0.5 ? S.luts.oxS : S.luts.ox;
  const nx = (S.rnd() * 256) | 0;
  const ny = (S.rnd() * 256) | 0;
  const gain = fade * (1 + 0.05 * flash);
  const nf = fade >= 0.999 ? 1 : fade;
  const { gw, gh, rb, gx0, gfx, gy0, gfy } = G;

  for (let y = 0; y < H; y++) {
    const row = y * W;
    const nrow = ((y + ny) & 255) << 8;
    const y0 = gy0[y];
    const y1 = y0 + 1 < gh ? y0 + 1 : y0;
    const wy = gfy[y];
    for (let gx = 0; gx < gw; gx++) {
      const i0 = (y0 * gw + gx) << 2;
      const i1 = (y1 * gw + gx) << 2;
      const o = gx * 3;
      rb[o] = (gl[i0] + (gl[i1] - gl[i0]) * wy) * gAmt;
      rb[o + 1] = (gl[i0 + 1] + (gl[i1 + 1] - gl[i0 + 1]) * wy) * gAmt;
      rb[o + 2] = (gl[i0 + 2] + (gl[i1 + 2] - gl[i0 + 2]) * wy) * gAmt;
    }
    rb[gw * 3] = rb[gw * 3 - 3];
    rb[gw * 3 + 1] = rb[gw * 3 - 2];
    rb[gw * 3 + 2] = rb[gw * 3 - 1];
    for (let x = 0; x < W; x++) {
      const i = (row + x) << 2;
      const s = ox[x];
      let xr = x + s;
      let xb = x - s;
      if (xr < 0) xr = 0;
      else if (xr >= W) xr = W - 1;
      if (xb < 0) xb = 0;
      else if (xb >= W) xb = W - 1;
      const k = gx0[x] * 3;
      const f = gfx[x];
      const v = vig[row + x] * gain;
      const n = noise[nrow + ((x + nx) & 255)] * nf;
      out[i] = (src[(row + xr) << 2] + rb[k] + (rb[k + 3] - rb[k]) * f) * v + n;
      out[i + 1] = (src[i + 1] + rb[k + 1] + (rb[k + 4] - rb[k + 1]) * f) * v + n;
      out[i + 2] = (src[((row + xb) << 2) + 2] + rb[k + 2] + (rb[k + 5] - rb[k + 2]) * f) * v + n;
      out[i + 3] = 255;
    }
  }
  return Buffer.from(out.buffer, out.byteOffset, out.byteLength);
}

function drawParticles(S, t, env, front) {
  const ctx = S.ctx;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = "lighter";
  for (const p of S.particles) {
    if (p.front !== front) continue;
    const y = ((((p.y - t * p.vy) % (H + 160)) + H + 160) % (H + 160)) - 80;
    const x = p.x + Math.sin(t * 0.4 + p.ph) * 24;
    const r = p.r * (1 + 0.08 * env.bass);
    ctx.globalAlpha = p.a * (0.7 + 0.5 * env.rms) * (0.7 + 0.3 * Math.sin(t * 0.8 + p.ph));
    ctx.drawImage(S.sprites[p.s], x - r, y - r, r * 2, r * 2);
  }
  ctx.globalAlpha = 1;
}

function drawHud(S, t, fade) {
  const ctx = S.ctx;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = "lighter";
  const label = `${S.track}${S.artist ? "  ·  " + S.artist : ""}`.toUpperCase().slice(0, 44);
  ctx.font = `600 21px "IDESans5", ${UI_FALLBACK}`;
  ctx.textAlign = "center";
  ctx.fillStyle = rgba([190, 200, 255], 0.5 * fade);
  ctx.fillText(label, W / 2, H - 78);
  ctx.textAlign = "left";
  const x0 = W * 0.2;
  const x1 = W * 0.8;
  const p = clamp(t / S.dur);
  ctx.fillStyle = rgba([255, 255, 255], 0.1 * fade);
  ctx.fillRect(x0, H - 56, x1 - x0, 3);
  const g = ctx.createLinearGradient(x0, 0, x1, 0);
  g.addColorStop(0, rgba([199, 146, 255], 0.9 * fade));
  g.addColorStop(1, rgba([95, 220, 255], 0.9 * fade));
  ctx.fillStyle = g;
  ctx.fillRect(x0, H - 56, (x1 - x0) * p, 3);
  ctx.fillStyle = rgba([255, 255, 255], 0.95 * fade);
  ctx.fillRect(x0 + (x1 - x0) * p - 1, H - 59, 3, 9);
  ctx.globalCompositeOperation = "source-over";
}

function envAt(a, f) {
  if (!a) {
    const t = f / FPS;
    return { bass: 0.5 + 0.5 * Math.sin(t * 2 * Math.PI * 1.9) * 0.6, rms: 0.45, onset: 0 };
  }
  const i = Math.min(f, a.bass.length - 1);
  return { bass: a.bass[i], rms: a.rms[i], onset: a.onset[i] };
}

function decodePcmLocal(audioPath, dur) {
  return new Promise((resolve, reject) => {
    const p = spawn(FFMPEG_BIN, ["-v", "error", "-t", String(dur + 0.2), "-i", audioPath, "-vn", "-ac", "1", "-ar", "8000", "-f", "f32le", "pipe:1"], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    const chunks = [];
    const timer = setTimeout(() => {
      p.kill("SIGKILL");
      reject(new Error("decode timeout"));
    }, 60000);
    p.stdout.on("data", (d) => chunks.push(d));
    p.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    p.on("close", (code) => {
      clearTimeout(timer);
      code === 0 ? resolve(Buffer.concat(chunks)) : reject(new Error(`decode exit ${code}`));
    });
  });
}

function buildAudioEnv(buf, frames) {
  const n = Math.floor(buf.length / 4);
  if (n < 800) return null;
  const x = new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + n * 4));
  const spf = 8000 / FPS;
  const rms = new Float32Array(frames);
  const bass = new Float32Array(frames);
  let y = 0;
  for (let f = 0; f < frames; f++) {
    const a = Math.floor(f * spf);
    const b = Math.min(n, Math.floor((f + 1) * spf));
    let s = 0;
    let sb = 0;
    for (let i = a; i < b; i++) {
      y += 0.068 * (x[i] - y);
      s += x[i] * x[i];
      sb += y * y;
    }
    const c = Math.max(1, b - a);
    rms[f] = Math.sqrt(s / c);
    bass[f] = Math.sqrt(sb / c);
  }
  const norm = (arr) => {
    const sorted = Float32Array.from(arr).sort();
    const p = sorted[Math.floor(sorted.length * 0.95)] || 1e-6;
    return arr.map((v) => clamp(v / Math.max(p, 1e-6)));
  };
  const r = norm(rms);
  const bn = norm(bass);
  const sm = new Float32Array(frames);
  const onset = new Float32Array(frames);
  let env = 0;
  for (let f = 0; f < frames; f++) {
    env = Math.max(bn[f], env * 0.86);
    sm[f] = env;
    let mean = 0;
    for (let k = 1; k <= 6; k++) mean += bn[Math.max(0, f - k)];
    onset[f] = clamp((bn[f] - mean / 6 - 0.12) * 3);
  }
  const rs = new Float32Array(frames);
  let acc = 0;
  for (let f = 0; f < frames; f++) {
    acc += (r[f] - acc) * 0.35;
    rs[f] = acc;
  }
  return { bass: sm, rms: rs, onset };
}

function probeVideoFilter() {
  for (const vf of ["scale=out_color_matrix=bt709:out_range=tv,format=yuv420p", "format=yuv420p"]) {
    const r = spawnSync(
      FFMPEG_BIN,
      ["-v", "error", "-f", "lavfi", "-i", "color=c=black:s=64x64:d=0.2:r=10", "-vf", vf, "-c:v", "libx264", "-preset", "ultrafast", "-f", "null", "-"],
      { encoding: "utf8", timeout: 20000 }
    );
    if (r.status === 0) return vf;
  }
  return "format=yuv420p";
}

function startEncoder({ out, audioPath, dur, vf }) {
  const kbps = clamp(Math.floor((14.2 * 8192) / dur) - 170, 1100, 4500);
  const args = ["-y", "-v", "error", "-f", "rawvideo", "-pix_fmt", "rgba", "-s", `${W}x${H}`, "-r", String(FPS), "-i", "pipe:0"];
  if (audioPath) args.push("-t", String(dur), "-i", audioPath);
  args.push("-map", "0:v:0");
  if (audioPath) args.push("-map", "1:a:0");
  args.push("-vf", vf, "-c:v", "libx264", "-preset", "veryfast", "-crf", "21", "-maxrate", `${kbps}k`, "-bufsize", `${kbps * 2}k`);
  args.push("-profile:v", "high", "-pix_fmt", "yuv420p", "-r", String(FPS), "-g", String(FPS * 2));
  if (vf.includes("bt709")) args.push("-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709");
  if (audioPath) {
    args.push("-c:a", "aac", "-b:a", "160k", "-ar", "44100", "-ac", "2");
    args.push("-af", `afade=t=in:st=0:d=0.25,afade=t=out:st=${Math.max(0, dur - 0.6).toFixed(2)}:d=0.6,apad`, "-shortest");
  }
  args.push("-movflags", "+faststart", out);
  const p = spawn(FFMPEG_BIN, args, { stdio: ["pipe", "ignore", "pipe"] });
  let err = "";
  let failed = null;
  p.stderr.on("data", (d) => (err = (err + d.toString()).slice(-600)));
  p.stdin.on("error", (e) => (failed = failed || e));
  p.on("error", (e) => (failed = failed || e));
  const done = new Promise((resolve) => p.on("close", (code) => resolve(code)));
  return {
    write: (buf) =>
      new Promise((resolve, reject) => {
        if (failed) return reject(failed);
        p.stdin.write(buf, (e) => (e ? reject(e) : resolve()));
      }),
    finish: async () => {
      p.stdin.end();
      const code = await done;
      if (code !== 0) throw new Error(`ffmpeg gagal (${code}) ${err.trim().split("\n").slice(-2).join(" ")}`);
    },
    abort: () => {
      try {
        p.kill("SIGKILL");
      } catch {}
    },
  };
}

async function renderFrame(S, f) {
  const t = f / FPS;
  const env = envAt(S.audio, f);
  S.env = env;
  const cam = stepCam(S, t, 1 / FPS);
  const P = makeProj(cam);
  const ctx = S.ctx;
  const doc = S.doc;
  S.curFont = "";
  ctx.globalCompositeOperation = "source-over";
  ctx.globalAlpha = 1;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(S.bg, 0, 0);
  drawParticles(S, t, env, false);

  const car = caretAt(S.tl, t);
  const span = (0.95 * H) / cam.z;
  const lo = clamp(Math.floor((cam.fy - span) / LH), 0, doc.length - 1);
  const hi = clamp(Math.ceil((cam.fy + span) / LH), 0, doc.length - 1);
  const calm = (1 - 0.8 * cam.pull) * (1 - cam.out);

  ctx.globalCompositeOperation = "source-over";
  drawBand(S, P, cam, (0.85 + 0.3 * env.bass) * calm);
  ctx.globalCompositeOperation = "lighter";
  drawReflection(S, P, cam, t, calm);

  for (let li = lo; li <= hi; li++) {
    const line = doc[li];
    if (line.born > t) continue;
    const yb = li * LH;
    const d = Math.abs(yb - 0.28 * FS - cam.fy) / LH;
    const bright = brightAt(d);
    if (bright < 0.015) continue;
    const lam = clamp((d - 1.35) * 1.45 * cam.dof, 0, 5);
    const recent = t < line.t1 + 0.35;
    const bm = recent ? 0 : smooth(clamp((lam - 0.35) / 0.55));
    if (bm < 0.999) drawLineVector(S, P, line, yb, t, bright * (1 - bm), recent);
    if (bm > 0.001) {
      const lf = Math.max(1, lam);
      const l0 = Math.min(5, Math.floor(lf));
      const fr = l0 >= 5 ? 0 : lf - l0;
      ctx.globalCompositeOperation = "lighter";
      drawStrips(S, P, await lineLevel(S, line, l0), yb, bright * bm * (1 - fr));
      if (fr > 0.01) drawStrips(S, P, await lineLevel(S, line, l0 + 1), yb, bright * bm * fr);
    }
  }

  ctx.globalCompositeOperation = "lighter";
  drawGutter(S, P, t, cam, lo, hi);
  drawChrome(S, P, t, 1 - smooth(clamp((Math.abs(S.chrome.tabY - cam.fy) / LH - 1.5) / 3.5)));
  drawMinimap(S, P, t, lo, hi, Math.max(cam.out, cam.pull * 0.45));
  const caretAmt = 1 - 0.7 * cam.out;
  drawBracketBoxes(S, P, t, car, caretAmt);
  ctx.globalCompositeOperation = "source-over";
  drawPopup(S, P, t, car, calm);
  ctx.globalCompositeOperation = "lighter";
  drawCaret(S, P, cam, t, car, caretAmt);
  drawParticles(S, t, env, true);

  const trail = 0.42 * smooth(clamp((cam.speed - 450) / 2400));
  if (trail > 0.01) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = trail;
    ctx.drawImage(S.prev.cv, 0, 0);
    ctx.globalAlpha = 1;
  }
  S.prev.c.globalCompositeOperation = "copy";
  S.prev.c.drawImage(S.canvas, 0, 0);

  const fade = Math.min(smooth(clamp(t / 0.4)), 1 - smooth(clamp((t - (S.dur - 0.5)) / 0.5)));
  drawHud(S, t, fade);
  return finalize(S, t, fade, env.onset, (0.5 + 0.35 * env.rms + 0.25 * env.bass) * (0.6 + 0.4 * fade), trail > 0.2 ? 1 : 0);
}

/**
 * Pure local 3D Macro IDE Lyric renderer (no external download APIs).
 * Adapts directly into `.lk` / `.lirikkode`'s timedLines & trimmed audio pipeline.
 */
export async function renderNeon3dLirikVideo({
  timedLines,
  title = "LirikKode",
  artist = "",
  duration = 20,
  audioPath = null,
  tmpDir,
}) {
  await loadNeonFonts();
  const dur = Math.max(5, Number(duration) || 20);
  const frames = Math.round(dur * FPS);
  const lines = (timedLines || [])
    .filter((l) => l && String(l.text || "").trim())
    .map((l) => ({
      time: Math.max(0.05, Number(l.start) || 0.1),
      end: Math.min(dur - 0.15, Math.max((Number(l.start) || 0.1) + 0.55, Number(l.end) || (Number(l.start) || 0.1) + 2.2)),
      text: String(l.text).replace(/[♪♫♬]+/g, "").trim(),
      words: l.words || null,
    }));

  if (!lines.length) throw new Error("Tidak ada baris lirik valid untuk dirender.");

  const seed = hashStr(`${title}|${artist}|${lines.length}|${Math.round(dur)}`);
  let audioEnv = null;
  if (audioPath) {
    try {
      audioEnv = buildAudioEnv(await decodePcmLocal(audioPath, dur), frames);
    } catch {}
  }

  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  ctx.font = F.code;
  const cw = ctx.measureText("M").width || 24;

  const parts = compileUnits(lines, seed);
  if (!parts.units.length) throw new Error("Lirik tidak bisa dikonversi ke kode 3D.");
  const names = nameParts(title);
  const doc = buildDoc(parts, names);
  doc.forEach((l) => (l.cache = []));
  const tl = buildTimeline(doc, parts.units, dur);
  buildStyles(doc, parts.units, seed);

  const maxCols = Math.max(...doc.map((l) => l.x0 + l.text.length), 24);
  const mapX = (maxCols + 6) * cw;
  const right = mapX + maxCols * 0.45 * cw + 3 * cw;
  const top = -5.6 * LH;
  const bottom = (doc.length + 0.6) * LH;
  const measure = (font, s) => {
    ctx.font = font;
    return ctx.measureText(s).width;
  };
  const titleUpper = String(title || "LYRICS").toUpperCase().slice(0, 30);
  const tab = `${names.file}.ts`;
  const chrome = {
    file: tab,
    sep: "  —  ",
    title: titleUpper,
    tab,
    fn: names.fn,
    wFile: measure(F.uiB, tab),
    wSep: measure(F.ui, "  —  "),
    wTab: measure(F.ui, tab) * 0.8,
    titleY: -5.0 * LH,
    tabY: -3.3 * LH,
    crumbY: -1.7 * LH,
  };

  const luts = makeLuts(seed);
  const rnd = makeRng(seed ^ 0x1234abc);
  const particles = Array.from({ length: 26 }, () => ({
    x: rnd() * W,
    y: rnd() * H,
    r: 8 + rnd() * rnd() * 70,
    vy: 6 + rnd() * 26,
    ph: rnd() * 6.28,
    a: 0.05 + rnd() * 0.16,
    s: rnd() < 0.55 ? 0 : 1,
    front: rnd() < 0.3,
  }));
  const prevCv = createCanvas(W, H);

  const S = {
    canvas,
    ctx,
    cw,
    doc,
    tl,
    seed,
    chrome,
    mapX,
    audio: audioEnv,
    env: { bass: 0, rms: 0, onset: 0 },
    curFont: "",
    zMacro: (0.062 * W) / cw,
    zFit: Math.min((0.8 * H) / (bottom - top), (0.8 * W) / (right + 5 * cw)),
    docCx: (right - 5 * cw) / 2,
    docCy: (top + bottom) / 2,
    titleX: 7 * cw,
    titleY: -3.9 * LH,
    introEnd: clamp(tl.firstBorn - 0.1, 0.7, 1.6),
    bg: await makeBackground(),
    sprites: [makeSprite([90, 200, 255]), makeSprite([210, 110, 255])],
    particles,
    glow: makeGlowState(),
    prev: { cv: prevCv, c: prevCv.getContext("2d") },
    luts,
    rnd,
    track: String(title || ""),
    artist: String(artist || ""),
    dur,
  };
  S.dir = makeDirector(S);

  const vf = probeVideoFilter();
  const outPath = path.join(tmpDir, "lirikkode-neon3d.mp4");
  const enc = startEncoder({ out: outPath, audioPath, dur, vf });
  try {
    const limit = Date.now() + 5 * 60 * 1000;
    for (let f = 0; f < frames; f++) {
      if (Date.now() > limit) throw new Error("Render Neon 3D terlalu lama, coba durasi lebih pendek.");
      await enc.write(await renderFrame(S, f));
    }
    await enc.finish();
  } catch (e) {
    enc.abort();
    throw e;
  }

  return fs.readFile(outPath);
}

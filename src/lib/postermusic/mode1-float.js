import { createCanvas, loadImage } from "@napi-rs/canvas";
import {
  boxBlur,
  boxBlur1,
  clamp,
  cutoutOptional,
  drawCover,
  ellipsize,
  fontStack,
  hasAlpha,
  hash2d,
  hslToRgb,
  invert3,
  loadInterFonts,
  lookupTrack,
  lumaOf,
  mix,
  mixRgb,
  noteGlyph,
  rgbToHsl,
  roundRect,
  scaleRgb,
  speakerIcon,
  squareToQuad,
  timeColon,
  triangle,
  white,
  rgba,
} from "./shared.js";

const W = 1080;
const H = 1920;
const REF_W = 736;
const REF_H = 1308;
const TW = 600;
const TH = 1100;
const RADIUS = 84;
const FOCAL = W * 1.05;
const TRANS = 0.22;
const BEVEL = 28;
const THICK = 21;
const GRAIN = 5.4;

const SLOTS = [
  [[118, 178], [354, 316], [282, 609], [85, 631]],
  [[352, 354], [562, 238], [630, 668], [445, 668]],
  [[86, 697], [322, 706], [300, 1082], [142, 1109]],
  [[405, 808], [626, 786], [583, 1193], [418, 1130]],
];
const SLOTS_CLEAR = [
  SLOTS[0],
  SLOTS[1],
  SLOTS[2].map(([x, y]) => [x - 62, y]),
  SLOTS[3].map(([x, y]) => [x + 92, y]),
];
const SLOTS_CUT = [
  SLOTS[0],
  SLOTS[1],
  SLOTS[2].map(([x, y]) => [x - 28, y]),
  SLOTS[3].map(([x, y]) => [x + 28, y]),
];
const ORDER = { 1: [0], 2: [0, 3], 3: [0, 1, 2], 4: [0, 1, 2, 3] };
const LABELS = ["iPhone", null, "Pro3", null];

const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm3 = (v) => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};

function analyzeArtwork(art) {
  if (!art) {
    return {
      avg: [56, 66, 98],
      dominant: [78, 94, 152],
      accent: [128, 158, 245],
      secondary: [132, 92, 174],
      deep: [16, 20, 34],
      bright: [195, 210, 246],
      avgLum: 74,
      avgSat: 0.34,
      vividSat: 0.48,
      mono: 0,
      warmth: -0.18,
      darkness: 0.45,
      brightness: 0,
      vibrancy: 0.35,
    };
  }

  const sz = 36;
  const c = createCanvas(sz, sz);
  const x = c.getContext("2d");
  x.imageSmoothingQuality = "high";
  x.drawImage(art, 0, 0, sz, sz);
  const d = x.getImageData(0, 0, sz, sz).data;

  const count = sz * sz;
  const bins = Array.from({ length: 12 }, () => ({ w: 0, r: 0, g: 0, b: 0 }));
  const px = [];
  const sats = new Float32Array(count);
  let sr = 0;
  let sg = 0;
  let sb = 0;
  let sLum = 0;
  let sSat = 0;
  let sWarm = 0;
  let accW = 0;
  let accR = 0;
  let accG = 0;
  let accB = 0;

  for (let i = 0; i < count; i++) {
    const r = d[i * 4];
    const g = d[i * 4 + 1];
    const b = d[i * 4 + 2];
    const y = lumaOf(r, g, b);
    const [h, s, l] = rgbToHsl(r, g, b);
    sr += r;
    sg += g;
    sb += b;
    sLum += y;
    sSat += s;
    sWarm += (r - b) / 255;
    sats[i] = s;
    px.push({ r, g, b, y, h, s, l });

    const midWeight = 1 - Math.abs(l - 0.5) * 1.15;
    const binW = (0.18 + Math.pow(s, 1.35) * 1.4) * Math.max(0.12, midWeight);
    const bi = Math.min(11, Math.floor((h % 360) / 30));
    bins[bi].w += binW;
    bins[bi].r += r * binW;
    bins[bi].g += g * binW;
    bins[bi].b += b * binW;

    const aw = Math.pow(s, 1.85) * (0.28 + 0.72 * Math.sin(clamp(l, 0.08, 0.92) * Math.PI));
    if (aw > 0.03) {
      accW += aw;
      accR += r * aw;
      accG += g * aw;
      accB += b * aw;
    }
  }

  const avg = [sr / count, sg / count, sb / count];
  const avgLum = sLum / count;
  const avgSat = sSat / count;
  const sortedSats = Float32Array.from(sats).sort();
  const vividSat = sortedSats[Math.floor(count * 0.86)];
  const mono = clamp(1 - (vividSat - 0.08) / 0.14);
  const warmth = clamp((sWarm / count) * 2.2, -1, 1);

  const byLum = [...px].sort((a, b) => a.y - b.y);
  const meanPx = (list) => {
    const n = Math.max(1, list.length);
    let r = 0;
    let g = 0;
    let b = 0;
    for (const p of list) {
      r += p.r;
      g += p.g;
      b += p.b;
    }
    return [r / n, g / n, b / n];
  };
  let deep = meanPx(byLum.slice(0, Math.max(8, Math.round(count * 0.18))));
  const deepL = lumaOf(...deep);
  if (deepL > 72) deep = scaleRgb(deep, 68 / Math.max(1, deepL));
  else if (deepL < 12) deep = mixRgb(deep, avg, 0.22);

  let bright = meanPx(byLum.slice(-Math.max(8, Math.round(count * 0.14))));
  if (lumaOf(...bright) < 90) bright = mixRgb(bright, [215, 220, 232], 0.45);

  const ranked = bins.map((b, i) => ({ i, w: b.w, rgb: b.w > 1e-4 ? [b.r / b.w, b.g / b.w, b.b / b.w] : avg })).sort((a, b) => b.w - a.w);
  let dominant = ranked[0].w > 0 ? ranked[0].rgb : avg;
  const secHit = ranked.find((b) => {
    const diff = Math.abs(b.i - ranked[0].i);
    return Math.min(diff, 12 - diff) >= 2 && b.w > ranked[0].w * 0.22;
  });
  let secondary;
  if (secHit) secondary = secHit.rgb;
  else {
    const [dh, ds, dl] = rgbToHsl(...dominant);
    secondary = hslToRgb(dh + 32, clamp(ds * 0.9, 0.12, 0.85), clamp(dl * 0.78 + 0.12, 0.18, 0.75));
  }

  let accent = accW > 0.25 ? [accR / accW, accG / accW, accB / accW] : mixRgb(dominant, bright, 0.35);
  if (mono > 0.65) {
    const mL = clamp(avgLum, 60, 210);
    dominant = [mL * 0.78, mL * 0.8, mL * 0.85];
    secondary = [mL * 0.56, mL * 0.58, mL * 0.64];
    accent = [clamp(mL * 1.15 + 32, 135, 236), clamp(mL * 1.17 + 34, 138, 238), clamp(mL * 1.2 + 38, 142, 244)];
  } else {
    const [ah, as, al] = rgbToHsl(...accent);
    accent = hslToRgb(ah, clamp(Math.max(as, 0.42), 0, 0.95), clamp(al, 0.44, 0.74));
  }

  return {
    avg,
    dominant,
    accent,
    secondary,
    deep,
    bright,
    avgLum,
    avgSat,
    vividSat,
    mono,
    warmth,
    darkness: clamp((108 - avgLum) / 76),
    brightness: clamp((avgLum - 152) / 76),
    vibrancy: clamp((vividSat - 0.28) / 0.55),
  };
}

function blurredArt(art, w, h, palette = null) {
  const c = createCanvas(w, h);
  const x = c.getContext("2d");
  x.imageSmoothingQuality = "high";
  if (art) x.drawImage(art, 0, 0, w, h);
  else {
    const p = palette || analyzeArtwork(null);
    const g = x.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, rgba(p.dominant, 1));
    g.addColorStop(0.55, rgba(p.secondary, 1));
    g.addColorStop(1, rgba(p.deep, 1));
    x.fillStyle = g;
    x.fillRect(0, 0, w, h);
  }
  const img = x.getImageData(0, 0, w, h);
  const d = img.data;
  boxBlur(d, w, h, Math.max(4, Math.round(w / 5)), 3);
  const satBoost = palette ? mix(mix(1.38, 1.16, palette.vibrancy), 1.0, palette.mono) : 1.32;
  const brightCap = palette ? mix(66, 98, palette.brightness) : 68;
  for (let i = 0; i < d.length; i += 4) {
    const l = lumaOf(d[i], d[i + 1], d[i + 2]);
    const k = l > brightCap ? (brightCap + (l - brightCap) * 0.42) / Math.max(1, l) : 1;
    for (let n = 0; n < 3; n++) d[i + n] = clamp(clamp(l + (d[i + n] - l) * satBoost, 0, 255) * k, 0, 255);
    d[i + 3] = 255;
  }
  x.putImageData(img, 0, 0);
  return c;
}

const pill = (ctx, x, y, w, h, color, r = h / 2) => {
  ctx.fillStyle = color;
  roundRect(ctx, x, y, w, h, r);
  ctx.fill();
};
const dot = (ctx, x, y, r) => {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
};
const star = (ctx, cx, cy) => {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const r = i % 2 ? 6.5 : 15;
    ctx.lineTo(cx + Math.cos(a) * r, cy + 1 + Math.sin(a) * r);
  }
  ctx.closePath();
  ctx.stroke();
};

function bottomIcons(ctx, y) {
  ctx.strokeStyle = white(0.7);
  ctx.fillStyle = white(0.7);
  ctx.lineWidth = 3.5;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  roundRect(ctx, 136, y - 21, 44, 34, 10);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(146, y + 13);
  ctx.lineTo(146, y + 23);
  ctx.lineTo(158, y + 13);
  ctx.stroke();
  for (const qx of [151, 165]) {
    dot(ctx, qx, y - 8, 4);
    ctx.beginPath();
    ctx.moveTo(qx + 3, y - 8);
    ctx.quadraticCurveTo(qx + 3.5, y, qx - 2, y + 3);
    ctx.stroke();
  }
  for (const r of [11, 21]) {
    ctx.beginPath();
    ctx.arc(TW / 2, y - 2, r, Math.PI * 0.72, Math.PI * 2.28);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.moveTo(TW / 2, y + 2);
  ctx.lineTo(TW / 2 + 13, y + 20);
  ctx.lineTo(TW / 2 - 13, y + 20);
  ctx.closePath();
  ctx.fill();
  for (const dy of [-15, 0, 15]) {
    dot(ctx, 423, y + dy, 3.4);
    ctx.beginPath();
    ctx.moveTo(436, y + dy);
    ctx.lineTo(465, y + dy);
    ctx.stroke();
  }
}

function cardTexture(track, idx, cardTrans) {
  const pal = track.palette;
  const baseCanvas = createCanvas(TW, TH);
  const b = baseCanvas.getContext("2d");
  b.imageSmoothingEnabled = true;
  b.imageSmoothingQuality = "high";
  b.drawImage(blurredArt(track.art, 48, 88, pal), 0, 0, TW, TH);

  const backGlow = b.createRadialGradient(TW * 0.5, 310, 40, TW * 0.5, 330, 430);
  const glowStrength = mix(0.24, 0.14, pal.brightness) * mix(0.75, 1.15, pal.vibrancy);
  backGlow.addColorStop(0, rgba(pal.accent, glowStrength));
  backGlow.addColorStop(0.6, rgba(pal.dominant, glowStrength * 0.45));
  backGlow.addColorStop(1, "rgba(0,0,0,0)");
  b.fillStyle = backGlow;
  b.fillRect(0, 0, TW, TH);

  const darkTint = scaleRgb(pal.deep, 0.52);
  const g = b.createLinearGradient(0, 0, 0, TH);
  g.addColorStop(0, rgba(pal.bright, mix(0.05, 0.11, pal.darkness)));
  g.addColorStop(0.45, rgba(darkTint, mix(0.14, 0.28, pal.brightness)));
  g.addColorStop(1, rgba(darkTint, mix(0.42, 0.62, pal.brightness)));
  b.fillStyle = g;
  b.fillRect(0, 0, TW, TH);

  const rimGrad = b.createLinearGradient(0, 0, TW, TH);
  rimGrad.addColorStop(0, white(0.32));
  rimGrad.addColorStop(0.45, rgba(pal.bright, 0.18));
  rimGrad.addColorStop(1, white(0.08));
  b.strokeStyle = rimGrad;
  b.lineWidth = 3.5;
  roundRect(b, 2, 2, TW - 4, TH - 4, RADIUS - 1.5);
  b.stroke();

  const uiCanvas = createCanvas(TW, TH);
  const x = uiCanvas.getContext("2d");
  x.imageSmoothingEnabled = true;
  x.imageSmoothingQuality = "high";
  pill(x, TW / 2 - 40, 22, 80, 9, white(0.48));

  const left = 44;
  const right = TW - 44;
  const ay = 52;
  const size = right - left;

  x.save();
  x.shadowColor = rgba(scaleRgb(pal.deep, 0.35), 0.62);
  x.shadowBlur = 46;
  x.shadowOffsetY = 20;
  pill(x, left, ay, size, size, "#2a2a30", 28);
  x.restore();

  x.save();
  roundRect(x, left, ay, size, size, 28);
  x.clip();
  if (track.art) drawCover(x, track.art, left, ay, size, size);
  else {
    const ng = x.createLinearGradient(left, ay, left + size, ay + size);
    ng.addColorStop(0, rgba(pal.dominant, 1));
    ng.addColorStop(1, rgba(pal.deep, 1));
    x.fillStyle = ng;
    x.fillRect(left, ay, size, size);
    x.fillStyle = white(0.72);
    noteGlyph(x, left + size / 2, ay + size / 2, 150, true);
  }
  x.restore();

  x.save();
  x.strokeStyle = white(0.2);
  x.lineWidth = 2;
  roundRect(x, left + 1, ay + 1, size - 2, size - 2, 27);
  x.stroke();
  x.restore();

  x.textAlign = "left";
  x.textBaseline = "alphabetic";
  x.fillStyle = "#ffffff";
  x.font = `42px ${fontStack("bold")}`;
  const fittedTitle = ellipsize(x, track.title, 372);
  x.fillText(fittedTitle, left, 634);
  x.lineWidth = 1.6;
  x.strokeStyle = "#ffffff";
  x.strokeText(fittedTitle, left, 634);

  x.font = `35px ${fontStack("reg")}`;
  x.fillStyle = white(0.72);
  x.fillText(ellipsize(x, track.artist, 372), left, 680);

  const iy = 647;
  x.fillStyle = white(0.18);
  dot(x, right - 93, iy, 28);
  dot(x, right - 27, iy, 28);
  x.strokeStyle = "#ffffff";
  x.lineWidth = 3;
  x.lineJoin = "round";
  star(x, right - 93, iy);
  x.fillStyle = "#ffffff";
  for (const d of [-11, 0, 11]) dot(x, right - 27 + d, iy, 3.6);

  const total = track.ms ? Math.round(track.ms / 1000) : 150 + ((track.title.length * 17) % 120);
  const p = 0.18 + ((track.title.length * 7 + idx * 13) % 50) / 100;
  const elapsed = Math.floor(total * p);
  const py = 716;
  pill(x, left, py, size, 12, white(0.28));
  pill(x, left, py, size * p, 12, white(0.88));

  x.font = `23px ${fontStack("reg")}`;
  x.fillStyle = white(0.66);
  x.fillText(timeColon(elapsed), left, py + 46);
  x.textAlign = "right";
  x.fillText(`-${timeColon(total - elapsed)}`, right, py + 46);
  pill(x, TW / 2 - 62, py + 24, 124, 30, white(0.15), 8);
  x.fillStyle = white(0.74);
  x.font = `21px ${fontStack("reg")}`;
  x.textAlign = "center";
  x.fillText("Lossless", TW / 2, py + 46);

  const cy = 836;
  x.fillStyle = "#ffffff";
  x.strokeStyle = "#ffffff";
  triangle(x, TW / 2 - 150 - 16, cy, 33, 40, -1, true);
  triangle(x, TW / 2 - 150 + 16, cy, 33, 40, -1, true);
  pill(x, TW / 2 - 27, cy - 32, 19, 64, "#ffffff", 5);
  pill(x, TW / 2 + 8, cy - 32, 19, 64, "#ffffff", 5);
  triangle(x, TW / 2 + 150 - 16, cy, 33, 40, 1, true);
  triangle(x, TW / 2 + 150 + 16, cy, 33, 40, 1, true);

  const vy = 924;
  speakerIcon(x, left + 12, vy, 1, 0, white(0.68));
  pill(x, left + 46, vy - 6, size - 100, 12, white(0.28));
  pill(x, left + 46, vy - 6, (size - 100) * 0.58, 12, white(0.84));
  speakerIcon(x, right - 24, vy, 1, 2, white(0.68));

  const by = 1006;
  bottomIcons(x, by);
  if (LABELS[idx]) {
    x.fillStyle = white(0.68);
    x.font = `22px ${fontStack("reg")}`;
    x.textAlign = "center";
    x.fillText(LABELS[idx], TW / 2, by + 54);
  }

  const out = createCanvas(TW, TH);
  const o = out.getContext("2d");
  o.globalAlpha = 1 - cardTrans;
  o.drawImage(baseCanvas, 0, 0);
  o.globalAlpha = 1;
  o.drawImage(uiCanvas, 0, 0);
  return o.getImageData(0, 0, TW, TH);
}

function quadBounds(quad) {
  let cx = 0;
  let cy = 0;
  for (const [x, y] of quad) {
    cx += x;
    cy += y;
  }
  cx /= quad.length;
  cy /= quad.length;
  let r = 0;
  for (const [x, y] of quad) r = Math.max(r, Math.hypot(x - cx, y - cy));
  return { cx, cy, r };
}

function renderMusicBackground(ctx, tracks, quads) {
  const hero = tracks.find((t) => t.art) || tracks[0];
  const hp = hero.palette;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(blurredArt(hero.art, 72, 128, hp), 0, 0, W, H);

  const baseGrad = ctx.createLinearGradient(0, 0, W * 0.35, H);
  baseGrad.addColorStop(0, rgba(mixRgb(hp.dominant, hp.bright, 0.25), mix(0.28, 0.16, hp.brightness)));
  baseGrad.addColorStop(0.52, rgba(hp.deep, mix(0.22, 0.34, hp.brightness)));
  baseGrad.addColorStop(1, rgba(scaleRgb(hp.deep, mix(0.68, 0.85, hp.brightness)), mix(0.62, 0.72, hp.brightness)));
  ctx.fillStyle = baseGrad;
  ctx.fillRect(0, 0, W, H);

  ctx.save();
  ctx.globalCompositeOperation = "screen";
  const stageOrbs = [
    { x: W * 0.18, y: H * 0.14, r: W * 0.85, col: hp.accent, a: mix(0.32, 0.2, hp.brightness) },
    { x: W * 0.86, y: H * 0.28, r: W * 0.78, col: (tracks[1] || hero).palette.accent, a: 0.25 },
    { x: W * 0.22, y: H * 0.74, r: W * 0.76, col: (tracks[2] || hero).palette.secondary, a: 0.24 },
    { x: W * 0.82, y: H * 0.82, r: W * 0.72, col: (tracks[3] || tracks[1] || hero).palette.dominant, a: 0.22 },
  ];
  for (const o of stageOrbs) {
    const rg = ctx.createRadialGradient(o.x, o.y, 0, o.x, o.y, o.r);
    rg.addColorStop(0, rgba(o.col, o.a));
    rg.addColorStop(0.5, rgba(o.col, o.a * 0.38));
    rg.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = rg;
    ctx.fillRect(0, 0, W, H);
  }
  quads.forEach((q, i) => {
    const pal = tracks[i].palette;
    const { cx, cy, r } = quadBounds(q);
    const a = mix(0.26, 0.16, hp.brightness) * mix(0.75, 1.1, pal.vibrancy);
    const rg = ctx.createRadialGradient(cx, cy, r * 0.12, cx, cy, r * 1.65);
    rg.addColorStop(0, rgba(pal.accent, a));
    rg.addColorStop(0.52, rgba(pal.dominant, a * 0.4));
    rg.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = rg;
    ctx.fillRect(0, 0, W, H);
  });
  for (let i = 0; i < 7; i++) {
    const pal = tracks[i % tracks.length].palette;
    const bx = (0.1 + hash2d(i * 19 + 3, 71) * 0.8) * W;
    const by = (0.06 + hash2d(i * 31 + 11, 29) * 0.78) * H;
    const br = (0.14 + hash2d(i * 47 + 5, 13) * 0.24) * W;
    const col = i % 2 === 0 ? pal.bright : pal.accent;
    const ba = mix(0.11, 0.06, hp.brightness);
    const rg = ctx.createRadialGradient(bx, by, br * 0.15, bx, by, br);
    rg.addColorStop(0, rgba(col, ba));
    rg.addColorStop(0.72, rgba(col, ba * 0.35));
    rg.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = rg;
    ctx.fillRect(0, 0, W, H);
  }
  ctx.restore();

  const floor = ctx.createLinearGradient(0, H * 0.62, 0, H);
  floor.addColorStop(0, "rgba(0,0,0,0)");
  floor.addColorStop(1, rgba(scaleRgb(hp.deep, 0.45), 0.55));
  ctx.fillStyle = floor;
  ctx.fillRect(0, 0, W, H);
}

function readSceneV1(canvas, isPhoto = true) {
  const w = 72;
  const h = 128;
  const small = createCanvas(w, h);
  const x = small.getContext("2d");
  x.imageSmoothingQuality = "high";
  x.drawImage(canvas, 0, 0, w, h);
  const raw = x.getImageData(0, 0, w, h).data;
  const count = w * h;
  const lums = new Float32Array(count);
  const sats = new Float32Array(count);
  const px = [];
  let sumLum = 0;
  let sumSat = 0;
  let sumWarm = 0;
  let darkCount = 0;
  let brightCount = 0;
  let skyLumSum = 0;
  let skyCount = 0;
  let groundLumSum = 0;
  let groundCount = 0;
  let accW = 0;
  let accR = 0;
  let accG = 0;
  let accB = 0;

  for (let i = 0; i < count; i++) {
    const r = raw[i * 4];
    const g = raw[i * 4 + 1];
    const b = raw[i * 4 + 2];
    const y = lumaOf(r, g, b);
    const [, s, l] = rgbToHsl(r, g, b);
    const py = Math.floor(i / w) / (h - 1);
    const pxn = (i % w) / (w - 1);
    lums[i] = y;
    sats[i] = s;
    sumLum += y;
    sumSat += s;
    sumWarm += (r - b) / 255;
    if (y < 55) darkCount++;
    if (y > 205) brightCount++;
    if (py < 0.3) {
      skyLumSum += y;
      skyCount++;
    }
    if (py > 0.58) {
      groundLumSum += y;
      groundCount++;
    }
    const aw = Math.pow(s, 1.8) * (0.25 + 0.75 * Math.sin(clamp(l, 0.08, 0.92) * Math.PI));
    if (aw > 0.04) {
      accW += aw;
      accR += r * aw;
      accG += g * aw;
      accB += b * aw;
    }
    px.push({ x: pxn, y: py, c: [r, g, b], l: y });
  }

  const sortedLum = Float32Array.from(lums).sort();
  const sortedSat = Float32Array.from(sats).sort();
  const pct = (arr, p) => arr[Math.min(arr.length - 1, Math.floor(arr.length * p))];
  const p10 = pct(sortedLum, 0.1);
  const p50 = pct(sortedLum, 0.5);
  const p88 = pct(sortedLum, 0.88);
  const p90 = pct(sortedLum, 0.9);
  const p85Sat = pct(sortedSat, 0.85);
  const avgLum = sumLum / count;
  const mean = (list) => [0, 1, 2].map((k) => list.reduce((t, p) => t + p.c[k], 0) / Math.max(1, list.length));
  const sortedPx = [...px].sort((a, b) => a.l - b.l);
  const light = mean(sortedPx.slice(-Math.max(12, Math.round(count * 0.1))));
  const dark = mean(sortedPx.slice(0, Math.max(12, Math.round(count * 0.18))));
  const accent = accW > 0.5 ? [accR / accW, accG / accW, accB / accW] : light;

  const hiThresh = Math.max(p88, avgLum + 20);
  let wx = 0;
  let wy = 0;
  let wSum = 0;
  for (const p of px) {
    if (p.l <= hiThresh) continue;
    const k = Math.pow((p.l - hiThresh) / Math.max(12, 255 - hiThresh), 1.5);
    wx += p.x * k;
    wy += p.y * k;
    wSum += k;
  }
  const lightX = wSum > 0.05 ? clamp(wx / wSum, 0.06, 0.94) : 0.5;
  const lightY = wSum > 0.05 ? clamp(wy / wSum, 0.04, 0.88) : 0.14;
  let spread = 0.45;
  if (wSum > 0.05) {
    spread = 0;
    for (const p of px) {
      if (p.l <= hiThresh) continue;
      const k = Math.pow((p.l - hiThresh) / Math.max(12, 255 - hiThresh), 1.5);
      spread += Math.hypot(p.x - lightX, p.y - lightY) * k;
    }
    spread /= wSum;
  }
  const lightFocus = clamp((0.42 - spread) / 0.28);
  let vx = (lightX - 0.5) * 2.4;
  let vy = (lightY - 0.5) * 2.4 - (isPhoto ? 0.24 : 0.35);
  if (Math.hypot(vx, vy) < 0.25) {
    vx = 0.18;
    vy = -0.85;
  }
  const vlen = Math.hypot(vx, vy) || 1;
  const highlightWarmth = clamp((light[0] - light[2]) / 255, -1, 1);
  const overallWarmth = clamp((sumWarm / count) * 2.4, -1, 1);
  const mono = clamp(1 - (p85Sat - 0.08) / 0.14);
  const night = clamp((98 - p50) / 56) * clamp((darkCount / count - 0.18) / 0.46);
  const highKey = clamp((p50 - 152) / 56);
  const skyLum = skyLumSum / Math.max(1, skyCount);
  const groundLum = groundLumSum / Math.max(1, groundCount);
  const outdoorSky = isPhoto ? clamp((skyLum - groundLum - 10) / 72) * clamp((skyLum - 118) / 84) * (1 - night * 0.72) : 0;
  const envBuf = new Uint8ClampedArray(raw);
  const sharpBuf = new Uint8ClampedArray(raw);
  boxBlur(envBuf, w, h, 7, 3);
  boxBlur(sharpBuf, w, h, 2, 2);

  return {
    isPhoto,
    envMap: { map: envBuf, w, h },
    sharpEnv: { map: sharpBuf, w, h },
    light,
    dark,
    accent,
    lx: vx / vlen,
    ly: vy / vlen,
    lightX,
    lightY,
    lightFocus,
    p90,
    p85Sat,
    mono,
    night,
    highKey,
    outdoorSky,
    golden: clamp((highlightWarmth * 0.7 + overallWarmth * 0.3 - 0.05) / 0.26) * (1 - mono),
    cool: clamp((-highlightWarmth * 0.7 - overallWarmth * 0.3 - 0.04) / 0.24) * (1 - mono),
    neon: clamp((p85Sat - 0.52) / 0.34) * clamp(night * 0.82 + (1 - outdoorSky) * 0.38) * (1 - mono),
    flat: clamp((118 - (p90 - p10)) / 68),
    exposure: clamp(p50 / 158, 0.22, 1.2),
  };
}

function sampleMapInto(o, x, y, out) {
  const fx = clamp(x / (W - 1)) * (o.w - 1);
  const fy = clamp(y / (H - 1)) * (o.h - 1);
  const ix = Math.min(o.w - 2, fx | 0);
  const iy = Math.min(o.h - 2, fy | 0);
  const tx = fx - ix;
  const ty = fy - iy;
  const w00 = (1 - tx) * (1 - ty);
  const w10 = tx * (1 - ty);
  const w01 = (1 - tx) * ty;
  const w11 = tx * ty;
  const a = (iy * o.w + ix) * 4;
  const b = a + o.w * 4;
  const m = o.map;
  out[0] = m[a] * w00 + m[a + 4] * w10 + m[b] * w01 + m[b + 4] * w11;
  out[1] = m[a + 1] * w00 + m[a + 5] * w10 + m[b + 1] * w01 + m[b + 5] * w11;
  out[2] = m[a + 2] * w00 + m[a + 6] * w10 + m[b + 2] * w01 + m[b + 6] * w11;
}

function sampleMapCh(o, x, y, ch) {
  const fx = clamp(x / (W - 1)) * (o.w - 1);
  const fy = clamp(y / (H - 1)) * (o.h - 1);
  const ix = Math.min(o.w - 2, fx | 0);
  const iy = Math.min(o.h - 2, fy | 0);
  const tx = fx - ix;
  const ty = fy - iy;
  const a = (iy * o.w + ix) * 4 + ch;
  const b = a + o.w * 4;
  const m = o.map;
  return (m[a] * (1 - tx) + m[a + 4] * tx) * (1 - ty) + (m[b] * (1 - tx) + m[b + 4] * tx) * ty;
}

function blurMap(canvas, w, h, radius) {
  const s = createCanvas(w, h);
  const c = s.getContext("2d");
  c.imageSmoothingQuality = "high";
  c.drawImage(canvas, 0, 0, w, h);
  const map = c.getImageData(0, 0, w, h).data;
  boxBlur(map, w, h, radius, 3);
  return { map, w, h };
}

function pose(quad) {
  const fallback = { n: [0, 0, -1], t: [1, 0, 0], b: [0, 1, 0] };
  try {
    const m = squareToQuad(quad);
    const toCam = (a, b, c) => [(a - (W / 2) * c) / FOCAL, (b - (H / 2) * c) / FOCAL, c];
    const t = norm3(toCam(m[0], m[3], m[6]));
    const raw = norm3(toCam(m[1], m[4], m[7]));
    const k = dot3(t, raw);
    const b = norm3([raw[0] - t[0] * k, raw[1] - t[1] * k, raw[2] - t[2] * k]);
    let n = norm3(cross3(t, b));
    if (n[2] > 0) n = [-n[0], -n[1], -n[2]];
    n = norm3([n[0] * 0.42, n[1] * 0.42, n[2] * 0.42 - 0.58]);
    if (![...n, ...t, ...b].every(Number.isFinite)) return fallback;
    return { n, t, b };
  } catch {
    return fallback;
  }
}

function material(P, scene, backdrop, palette, cardTrans, isMusicBg) {
  const L = norm3([scene.lx * 0.92, scene.ly * 0.92, -0.52]);
  const L2 = norm3([-scene.lx * 0.68, -scene.ly * 0.45 - 0.35, -0.65]);
  const lightRgb = scene.light.map((v) => v / 255);
  const lightPow = clamp(lumaOf(...scene.light) / 255, 0.38, 1);
  const rawEdgeCol = mixRgb(palette.accent, palette.bright, 0.28);
  const edgeGray = lumaOf(...rawEdgeCol);
  const edgeCol = mixRgb(rawEdgeCol, [edgeGray, edgeGray, edgeGray], scene.mono * 0.72);
  const envMult = isMusicBg ? 0.96 : mix(0.72, 1.24, clamp(scene.exposure * 0.85 + scene.outdoorSky * 0.25));
  const edgeGlowPow = isMusicBg
    ? mix(0.42, 0.62, palette.vibrancy)
    : mix(0.18, 0.56, scene.night * 0.75 + scene.neon * 0.35) * (1 - scene.outdoorSky * 0.35);
  const bdLift = isMusicBg ? 8 : mix(3.5, 16, clamp(scene.exposure));
  const bdScale = isMusicBg ? 0.94 : mix(0.84, 0.96, clamp(scene.exposure));
  const dispScale = (1 - scene.mono * 0.55) * (isMusicBg ? 1.15 : 0.92);
  const oledBoost = isMusicBg ? 0.06 : scene.night * 0.12;
  const tintStrength = isMusicBg ? 0.42 : mix(0.38, 0.56, 1 - scene.mono * 0.5);
  const envBuf = [0, 0, 0];
  const sharpBuf = [0, 0, 0];
  const ambBuf = [0, 0, 0];
  const bdBuf = [0, 0, 0];
  const out = [0, 0, 0];

  return (rgb, alpha, u, v, x, y) => {
    const px = u * TW - TW / 2;
    const py = v * TH - TH / 2;
    const qx = Math.abs(px) - (TW / 2 - RADIUS);
    const qy = Math.abs(py) - (TH / 2 - RADIUS);
    let ox = qx > 0 ? qx : 0;
    let oy = qy > 0 ? qy : 0;
    const edge = RADIUS - Math.hypot(ox, oy) - Math.min(qx > qy ? qx : qy, 0);
    if (!ox && !oy) {
      if (qx > qy) ox = 1;
      else oy = 1;
    }
    const ol = Math.hypot(ox, oy) || 1;
    ox = ((px < 0 ? -1 : 1) * ox) / ol;
    oy = ((py < 0 ? -1 : 1) * oy) / ol;
    const t = clamp(1 - edge / BEVEL);
    const s = t * Math.sqrt(t);
    const cs = Math.sqrt(Math.max(0.0001, 1 - s * s));
    const lipD = (t - 0.54) / 0.23;
    const innerLip = Math.exp(-(lipD * lipD));
    const bowX = (u - 0.5) * 0.14;
    const bowY = (v - 0.5) * 0.14;
    let fx = P.n[0] + P.t[0] * bowX + P.b[0] * bowY;
    let fy = P.n[1] + P.t[1] * bowX + P.b[1] * bowY;
    let fz = P.n[2] + P.t[2] * bowX + P.b[2] * bowY;
    const fl = Math.hypot(fx, fy, fz) || 1;
    fx /= fl;
    fy /= fl;
    fz /= fl;
    const sx = P.t[0] * ox + P.b[0] * oy;
    const sy = P.t[1] * ox + P.b[1] * oy;
    const sz = P.t[2] * ox + P.b[2] * oy;
    let nx = fx * cs + sx * s;
    let ny = fy * cs + sy * s;
    let nz = fz * cs + sz * s;
    const nl = Math.hypot(nx, ny, nz) || 1;
    nx /= nl;
    ny /= nl;
    nz /= nl;
    let vx = -(x - W / 2) / FOCAL;
    let vy = -(y - H / 2) / FOCAL;
    let vz = -1;
    const vl = Math.hypot(vx, vy, vz) || 1;
    vx /= vl;
    vy /= vl;
    vz /= vl;
    const ndv = clamp(nx * vx + ny * vy + nz * vz, 0.02, 1);
    const fres = 0.06 + 0.94 * Math.pow(1 - ndv, 4.6);
    const hx = L[0] + vx;
    const hy = L[1] + vy;
    const hz = L[2] + vz;
    const ndh = clamp((nx * hx + ny * hy + nz * hz) / (Math.hypot(hx, hy, hz) || 1));
    const spec = Math.min(1.15, Math.pow(ndh, 110) * 1.65 + Math.pow(ndh, 16) * 0.12);
    const h2x = L2[0] + vx;
    const h2y = L2[1] + vy;
    const h2z = L2[2] + vz;
    const ndh2 = clamp((nx * h2x + ny * h2y + nz * h2z) / (Math.hypot(h2x, h2y, h2z) || 1));
    const fillSpec = Math.pow(ndh2, 26) * 0.24;
    const dotNI = -(nx * vx + ny * vy + nz * vz);
    const rx = -vx - 2 * dotNI * nx;
    const ry = -vy - 2 * dotNI * ny;
    const envX = W * (0.5 + (x / W - 0.5) * 0.46 + rx * 0.82);
    const envY = H * (0.5 + (y / H - 0.5) * 0.46 + ry * 0.82);
    sampleMapInto(scene.envMap, envX, envY, envBuf);
    if (s > 0.06) {
      sampleMapInto(scene.sharpEnv, envX, envY, sharpBuf);
      const sm = clamp(s * 0.85, 0, 0.8);
      for (let n = 0; n < 3; n++) envBuf[n] = mix(envBuf[n], sharpBuf[n], sm);
    }
    sampleMapInto(scene.envMap, x, y, ambBuf);
    const ambLum = Math.max(1, lumaOf(ambBuf[0], ambBuf[1], ambBuf[2]));
    const refX = x - sx * s * 34;
    const refY = y - sy * s * 34;
    if (s > 0.05) {
      const disp = s * (3.2 + fres * 4.4) * dispScale;
      bdBuf[0] = sampleMapCh(backdrop, refX - sx * disp, refY - sy * disp, 0);
      bdBuf[1] = sampleMapCh(backdrop, refX, refY, 1);
      bdBuf[2] = sampleMapCh(backdrop, refX + sx * disp, refY + sy * disp, 2);
    } else sampleMapInto(backdrop, refX, refY, bdBuf);

    const g = clamp((1 - alpha) / cardTrans);
    const gloss = 0.36 + 0.64 * g;
    const microFrost = g > 0.2 ? (hash2d(x, y) - 0.5) * 3.8 * g : 0;
    const side = (u - 0.5) * scene.lx + (v - 0.5) * scene.ly;
    const band = Math.exp(-(((side * 0.72 + (rx * scene.lx + ry * scene.ly) * 0.28 - 0.14) / 0.13) ** 2));
    const facing = sx * scene.lx + sy * scene.ly;
    const seam = 1 - clamp(edge / 2.6);
    const frost = clamp(cardTrans * g * (1.05 + s * 1.7), 0, 0.58);
    const sky = Math.pow(clamp(1.12 - u * 0.62 - v * 0.74), 2.2) * (0.35 + 0.65 * g) * (1 - s);
    const rimLine = Math.exp(-(((edge - 1.7) / 1.15) ** 2)) * (0.3 + 0.7 * clamp(0.5 + facing * 0.9));
    const caustic = Math.exp(-(((u * 0.85 + (1 - v) * 0.55 - 1.18) / 0.07) ** 2)) * (1 - s) * g;
    const rimGlow = (innerLip * 0.65 + s * s * 0.55) * edgeGlowPow * (0.45 + 0.55 * g);

    for (let n = 0; n < 3; n++) {
      const tint = clamp(ambBuf[n] / ambLum, 0.68, 1.42);
      let c = rgb[n] * (1 + (tint - 1) * tintStrength);
      c = c * 0.89 + scene.dark[n] * (isMusicBg ? 0.07 : 0.09) + ambBuf[n] * 0.06;
      c = mix(c, rgb[n] * (1 + oledBoost), (1 - g) * 0.42);
      if (side < 0) c *= 1 + side * (isMusicBg ? 0.28 : 0.36);
      c = mix(c, bdBuf[n] * bdScale + bdLift + microFrost, frost);
      const add =
        envBuf[n] * fres * 1.18 * envMult * gloss +
        (spec * 185 * lightPow + band * 24 * lightPow) * gloss * lightRgb[n] +
        fillSpec * 55 * (scene.accent[n] / 255) * (0.4 + 0.6 * s) +
        (s * s * Math.max(0, facing) * 52 + innerLip * Math.max(0, facing + 0.3) * 28) * lightPow * lightRgb[n] +
        edgeCol[n] * rimGlow +
        (sky * 15 * lightRgb[n] + rimLine * 46 * (0.55 + 0.45 * lightRgb[n]) + caustic * 18 * (palette.bright[n] / 255)) * lightPow * gloss;
      c += 108 * (1 - Math.exp(-add / 108));
      c *= 1 - s * Math.max(0, -facing) * 0.14;
      c *= 1 - seam * 0.06;
      out[n] = clamp(c, 0, 255);
    }
    return out;
  };
}

function warpShader(dst, tex, quad, shade) {
  const inv = invert3(squareToQuad(quad));
  const xs = quad.map((p) => p[0]);
  const ys = quad.map((p) => p[1]);
  const x0 = Math.max(0, Math.floor(Math.min(...xs)) - 2);
  const x1 = Math.min(W - 1, Math.ceil(Math.max(...xs)) + 2);
  const y0 = Math.max(0, Math.floor(Math.min(...ys)) - 2);
  const y1 = Math.min(H - 1, Math.ceil(Math.max(...ys)) + 2);
  const td = tex.data;
  const dd = dst.data;
  const offs = [0.25, 0.75];
  const innerX = TW / 2 - RADIUS;
  const innerY = TH / 2 - RADIUS;
  const rgbSample = [0, 0, 0];

  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      let ar = 0;
      let ag = 0;
      let ab = 0;
      let aa = 0;
      let hits = 0;
      for (const oy of offs) {
        for (const ox of offs) {
          const X = x + ox;
          const Y = y + oy;
          const w = inv[6] * X + inv[7] * Y + inv[8];
          const u = (inv[0] * X + inv[1] * Y + inv[2]) / w;
          const v = (inv[3] * X + inv[4] * Y + inv[5]) / w;
          if (u < 0 || u >= 1 || v < 0 || v >= 1) continue;
          const qx = Math.abs(u * TW - TW / 2) - innerX;
          const qy = Math.abs(v * TH - TH / 2) - innerY;
          if (Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) > RADIUS) continue;
          hits++;
          const fx = u * TW - 0.5;
          const fy = v * TH - 0.5;
          const ix = Math.max(0, Math.min(TW - 2, Math.floor(fx)));
          const iy = Math.max(0, Math.min(TH - 2, Math.floor(fy)));
          const tx = Math.max(0, Math.min(1, fx - ix));
          const ty = Math.max(0, Math.min(1, fy - iy));
          const p00 = (iy * TW + ix) * 4;
          const p10 = p00 + 4;
          const p01 = p00 + TW * 4;
          const p11 = p01 + 4;
          const w00 = (1 - tx) * (1 - ty);
          const w10 = tx * (1 - ty);
          const w01 = (1 - tx) * ty;
          const w11 = tx * ty;
          ar += td[p00] * w00 + td[p10] * w10 + td[p01] * w01 + td[p11] * w11;
          ag += td[p00 + 1] * w00 + td[p10 + 1] * w10 + td[p01 + 1] * w01 + td[p11 + 1] * w11;
          ab += td[p00 + 2] * w00 + td[p10 + 2] * w10 + td[p01 + 2] * w01 + td[p11 + 2] * w11;
          aa += td[p00 + 3] * w00 + td[p10 + 3] * w10 + td[p01 + 3] * w01 + td[p11 + 3] * w11;
        }
      }
      if (!hits) continue;
      const o = (y * W + x) * 4;
      const A = hits / 4;
      const k = inv[6] * (x + 0.5) + inv[7] * (y + 0.5) + inv[8];
      const u = clamp((inv[0] * (x + 0.5) + inv[1] * (y + 0.5) + inv[2]) / k);
      const v = clamp((inv[3] * (x + 0.5) + inv[4] * (y + 0.5) + inv[5]) / k);
      rgbSample[0] = ar / hits;
      rgbSample[1] = ag / hits;
      rgbSample[2] = ab / hits;
      const lit = shade(rgbSample, aa / hits / 255, u, v, x, y);
      dd[o] = dd[o] * (1 - A) + lit[0] * A;
      dd[o + 1] = dd[o + 1] * (1 - A) + lit[1] * A;
      dd[o + 2] = dd[o + 2] * (1 - A) + lit[2] * A;
    }
  }
}

function outline(quad) {
  const m = squareToQuad(quad);
  const corners = [
    [RADIUS, RADIUS, 180],
    [TW - RADIUS, RADIUS, 270],
    [TW - RADIUS, TH - RADIUS, 0],
    [RADIUS, TH - RADIUS, 90],
  ];
  return corners.flatMap(([cx, cy, start]) =>
    Array.from({ length: 9 }, (_, i) => {
      const a = ((start + i * 11.25) * Math.PI) / 180;
      const u = (cx + Math.cos(a) * RADIUS) / TW;
      const v = (cy + Math.sin(a) * RADIUS) / TH;
      const w = m[6] * u + m[7] * v + 1;
      return [(m[0] * u + m[1] * v + m[2]) / w, (m[3] * u + m[4] * v + m[5]) / w];
    })
  );
}

const trace = (ctx, pts, dx = 0) => {
  pts.forEach(([x, y], i) => (i ? ctx.lineTo(x + dx, y) : ctx.moveTo(x + dx, y)));
  ctx.closePath();
};

function drawCardSpill(ctx, quads, tracks, scene, isMusicBg) {
  const baseStrength = isMusicBg ? 0.24 : mix(0.06, 0.28, clamp(scene.night * 0.85 + scene.neon * 0.35)) * (1 - scene.outdoorSky * 0.45);
  if (baseStrength <= 0.02) return;
  ctx.save();
  ctx.globalCompositeOperation = "screen";
  quads.forEach((q, i) => {
    const pal = tracks[i].palette;
    const { cx, cy, r } = quadBounds(q);
    let col = mixRgb(pal.accent, pal.dominant, 0.32);
    if (scene.mono > 0.6) {
      const l = lumaOf(...col);
      col = mixRgb(col, [l, l, l], scene.mono * 0.78);
    }
    const a = baseStrength * mix(0.78, 1.15, pal.vibrancy);
    const rg = ctx.createRadialGradient(cx, cy, r * 0.2, cx, cy, r * 1.55);
    rg.addColorStop(0, rgba(col, a));
    rg.addColorStop(0.48, rgba(col, a * 0.38));
    rg.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = rg;
    ctx.fillRect(0, 0, W, H);
  });
  ctx.restore();
}

function shadowPath(ctx, quad, scene, palette, isMusicBg, backdrop) {
  const OFF = 6000;
  const here = [0, 0, 0];
  const bb = quadBounds(quad);
  sampleMapInto(backdrop, bb.cx, bb.cy, here);
  const soft = mixRgb(scaleRgb(here, 0.52), scaleRgb(palette.deep, 0.7), isMusicBg ? 0.5 : 0.32);
  const [r, g, b] = mixRgb(soft, scene.dark, 0.18).map(Math.round);
  const dirScale = isMusicBg ? 0.82 : mix(0.75, 1.18, clamp(scene.outdoorSky * 0.7 + scene.lightFocus * 0.4));
  const blurScale = isMusicBg ? 1.15 : mix(1.18, 0.84, clamp(scene.outdoorSky * 0.65 + scene.lightFocus * 0.35));
  const alphaScale = isMusicBg ? 1.05 : mix(0.82, 1.08, clamp(scene.exposure * 0.85));
  const pts = outline(quad);
  ctx.save();
  for (const [alpha, blur, distance] of [[0.3, 120, 58], [0.24, 38, 22], [0.22, 10, 5]]) {
    ctx.shadowColor = `rgba(${r},${g},${b},${clamp(alpha * alphaScale, 0.1, 0.5)})`;
    ctx.shadowBlur = blur * blurScale;
    ctx.shadowOffsetX = OFF - scene.lx * distance * dirScale;
    ctx.shadowOffsetY = -scene.ly * distance * dirScale;
    ctx.fillStyle = "#000";
    ctx.beginPath();
    trace(ctx, pts, -OFF);
    ctx.fill();
  }
  ctx.restore();
}

function avgColor(tex) {
  const d = tex.data;
  let r = 0;
  let g = 0;
  let b = 0;
  let n = 0;
  for (let i = 0; i < d.length; i += 64) {
    r += d[i];
    g += d[i + 1];
    b += d[i + 2];
    n++;
  }
  return [r / n, g / n, b / n];
}

function wall(ctx, quad, P, scene, palette, isMusicBg, backdrop) {
  const pts = outline(quad);
  const cx = pts.reduce((t, p) => t + p[0], 0) / pts.length;
  const cy = pts.reduce((t, p) => t + p[1], 0) / pts.length;
  const nz = -P.n[2];
  let dx = -(P.n[0] + ((cx - W / 2) / FOCAL) * nz) * THICK;
  let dy = -(P.n[1] + ((cy - H / 2) / FOCAL) * nz) * THICK;
  const len = Math.hypot(dx, dy);
  if (len < 1e-3) {
    dx = -scene.lx * 3;
    dy = -scene.ly * 3;
  } else if (len < 3.5) {
    dx *= 3.5 / len;
    dy *= 3.5 / len;
  } else if (len > 15) {
    dx *= 15 / len;
    dy *= 15 / len;
  }

  let area = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    area += a[0] * b[1] - b[0] * a[1];
  }
  const sgn = area > 0 ? 1 : -1;
  const here = [0, 0, 0];
  sampleMapInto(backdrop, cx, cy, here);
  let glassCol = mixRgb(palette.dominant, palette.accent, isMusicBg ? 0.48 : 0.34);
  if (scene.mono > 0.6) {
    const gl = lumaOf(...glassCol);
    glassCol = mixRgb(glassCol, [gl, gl, gl], scene.mono * 0.72);
  }
  const base = mixRgb(glassCol, [255, 255, 255], 0.22).map((v, n) => v * 0.5 + scene.light[n] * 0.2 + here[n] * 0.3);
  const edgeGlow = isMusicBg ? 0.32 : mix(0.14, 0.34, scene.night * 0.7 + scene.neon * 0.3);

  ctx.save();
  ctx.lineJoin = "round";
  ctx.lineWidth = 1.15;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const ex = b[0] - a[0];
    const ey = b[1] - a[1];
    const el = Math.hypot(ex, ey) || 1;
    const ox = (sgn * ey) / el;
    const oy = (-sgn * ex) / el;
    if (ox * dx + oy * dy <= 0) continue;
    const faceLight = clamp(0.5 + 0.5 * (ox * scene.lx + oy * scene.ly));
    const lit = 0.62 + 0.5 * faceLight;
    const mx = (a[0] + b[0]) / 2;
    const my = (a[1] + b[1]) / 2;
    const grad = ctx.createLinearGradient(mx, my, mx + dx, my + dy);
    const c1 = base.map((v, n) => Math.round(clamp(v * lit * 1.12 + palette.accent[n] * edgeGlow * 0.4 + 14, 0, 255)));
    const c2 = base.map((v, n) => Math.round(clamp(v * lit * 0.82 + here[n] * 0.3, 0, 255)));
    grad.addColorStop(0, `rgba(${c1},0.96)`);
    grad.addColorStop(0.55, `rgba(${c2},0.78)`);
    grad.addColorStop(1, `rgba(${c2},0.34)`);
    ctx.fillStyle = grad;
    ctx.strokeStyle = grad;
    ctx.beginPath();
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
    ctx.lineTo(b[0] + dx, b[1] + dy);
    ctx.lineTo(a[0] + dx, a[1] + dy);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.strokeStyle = rgba(mixRgb(scene.light, palette.bright, 0.3), 0.22 + faceLight * 0.55);
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.moveTo(a[0] + dx, a[1] + dy);
    ctx.lineTo(b[0] + dx, b[1] + dy);
    ctx.stroke();
    if (faceLight > 0.5) {
      ctx.strokeStyle = rgba(mixRgb(scene.light, [255, 255, 255], 0.4), (faceLight - 0.46) * 0.95);
      ctx.lineWidth = 1.7;
      ctx.beginPath();
      ctx.moveTo(a[0], a[1]);
      ctx.lineTo(b[0], b[1]);
      ctx.stroke();
    }
    ctx.lineWidth = 1.15;
  }
  ctx.restore();
}

function photoShader(canvas, scene) {
  const w = 135;
  const h = 240;
  const small = createCanvas(w, h);
  const s = small.getContext("2d");
  s.imageSmoothingQuality = "high";
  s.drawImage(canvas, 0, 0, w, h);
  const src = s.getImageData(0, 0, w, h).data;
  const count = w * h;
  const bloomTight = new Uint8ClampedArray(count * 4);
  const bloomWide = new Uint8ClampedArray(count * 4);
  const threshold = clamp(Math.max(mix(178, 128, scene.night * 0.75 + scene.neon * 0.35), scene.p90 * 0.92), 118, 232);
  const invRange = 1 / Math.max(20, 255 - threshold);

  for (let i = 0; i < count; i++) {
    const y = lumaOf(src[i * 4], src[i * 4 + 1], src[i * 4 + 2]);
    const m = clamp((y - threshold) * invRange);
    const mPow = m * Math.sqrt(m);
    const o = i * 4;
    bloomTight[o] = bloomWide[o] = src[o] * mPow;
    bloomTight[o + 1] = bloomWide[o + 1] = src[o + 1] * mPow;
    bloomTight[o + 2] = bloomWide[o + 2] = src[o + 2] * mPow;
    bloomTight[o + 3] = bloomWide[o + 3] = 255;
  }
  boxBlur(bloomTight, w, h, 3, 2);
  boxBlur(bloomWide, w, h, 9, 3);

  const sunNormX = scene.lightX;
  const sunNormY = scene.outdoorSky > 0.3 ? mix(scene.lightY, Math.min(scene.lightY, 0.08), scene.outdoorSky * 0.7) : scene.lightY;
  const glowX = sunNormX * w;
  const glowY = sunNormY * h;
  const haloGlowPow = mix(0.14, 0.44, scene.outdoorSky * 0.65 + scene.lightFocus * 0.5) * (1 - scene.night * 0.45);
  const bloomTightPow = mix(0.28, 0.44, scene.night * 0.6 + scene.neon * 0.45 + scene.highKey * 0.25);
  const bloomWidePow = mix(0.32, 0.56, scene.night * 0.55 + scene.neon * 0.5 + scene.golden * 0.2);
  const vigPow = mix(0.46, 0.26, scene.night * 0.75);
  const curvePower = mix(0.14, 0.34, scene.flat) * (1 - scene.night * 0.32);
  const curve = Array.from({ length: 256 }, (_, v) => {
    let t = v / 255;
    t = t + (t * t * (3 - 2 * t) - t) * curvePower;
    if (scene.highKey > 0.2) t -= Math.max(0, t - 0.78) * scene.highKey * 0.14;
    return clamp(t * 255, 0, 255);
  });

  const monoScale = 1 - scene.mono;
  let lightTint = mixRgb([255, 255, 255], scene.light, 0.65);
  if (scene.golden > 0.2) lightTint = mixRgb(lightTint, [255, 214, 152], scene.golden * 0.55);
  else if (scene.cool > 0.2) lightTint = mixRgb(lightTint, [175, 212, 255], scene.cool * 0.48);
  else if (scene.neon > 0.25) lightTint = mixRgb(lightTint, scene.accent, scene.neon * 0.42);
  const ltL = lumaOf(...lightTint);
  lightTint = mixRgb(lightTint, [ltL, ltL, ltL], scene.mono);

  return (context) => {
    const img = context.getImageData(0, 0, W, H);
    const d = img.data;
    const invGlowRad = 1 / (H * 0.62);
    const gxW = sunNormX * W;
    const gyH = sunNormY * H;
    for (let y = 0; y < H; y++) {
      const fy = (y / (H - 1)) * (h - 1);
      const iy = Math.min(h - 2, fy | 0);
      const ty = fy - iy;
      const dy = y / (H * 0.5) - 1;
      for (let x = 0; x < W; x++) {
        const o = (y * W + x) * 4;
        if (!d[o + 3]) continue;
        const fx = (x / (W - 1)) * (w - 1);
        const ix = Math.min(w - 2, fx | 0);
        const tx = fx - ix;
        const w00 = (1 - tx) * (1 - ty);
        const w10 = tx * (1 - ty);
        const w01 = (1 - tx) * ty;
        const w11 = tx * ty;
        const a = (iy * w + ix) * 4;
        const b = a + w * 4;
        const r0 = d[o];
        const g0 = d[o + 1];
        const b0 = d[o + 2];
        const l = lumaOf(r0, g0, b0);
        const far = Math.hypot(x - gxW, y - gyH) * invGlowRad;
        const radialHalo = far < 1 ? (1 - far) * (1 - far) * haloGlowPow : 0;
        const atmoLight = clamp(radialHalo * clamp(scene.exposure + 0.25, 0.35, 1), 0, 0.65);
        const dx = x / (W * 0.5) - 1;
        const edge = clamp(dx * dx * 0.54 + dy * dy * 0.48 - 0.24);
        const satMul = 1 + mix(0.2, 0.05, clamp(scene.p85Sat / 0.85)) * monoScale * 0.7;
        for (let n = 0; n < 3; n++) {
          let c = curve[Math.round(clamp(l + (d[o + n] - l) * satMul, 0, 255))];
          const bt = (bloomTight[a + n] * w00 + bloomTight[a + 4 + n] * w10 + bloomTight[b + n] * w01 + bloomTight[b + 4 + n] * w11) / 255;
          const bw = (bloomWide[a + n] * w00 + bloomWide[a + 4 + n] * w10 + bloomWide[b + n] * w01 + bloomWide[b + 4 + n] * w11) / 255;
          c = 255 - (255 - c) * (1 - clamp(bt * bloomTightPow + bw * bloomWidePow, 0, 0.85));
          c += (255 - c) * atmoLight * (lightTint[n] / 255);
          c = c * (1 - edge * vigPow) + scene.dark[n] * edge * 0.14;
          d[o + n] = clamp(c, 0, 255);
        }
      }
    }
    context.putImageData(img, 0, 0);
  };
}

function musicShader(canvas, scene, tracks) {
  const hero = tracks.find((t) => t.art) || tracks[0];
  const hp = hero.palette;
  const w = 135;
  const h = 240;
  const small = createCanvas(w, h);
  const s = small.getContext("2d");
  s.imageSmoothingQuality = "high";
  s.drawImage(canvas, 0, 0, w, h);
  const src = s.getImageData(0, 0, w, h).data;
  const bloom = new Uint8ClampedArray(w * h * 4);
  const thresh = mix(118, 165, hp.brightness);
  const invR = 1 / Math.max(24, 255 - thresh);
  for (let i = 0; i < w * h; i++) {
    const o = i * 4;
    const m = clamp((lumaOf(src[o], src[o + 1], src[o + 2]) - thresh) * invR);
    bloom[o] = src[o] * m;
    bloom[o + 1] = src[o + 1] * m;
    bloom[o + 2] = src[o + 2] * m;
    bloom[o + 3] = 255;
  }
  boxBlur(bloom, w, h, 8, 3);
  const veilCol = hp.mono > 0.65 ? [225, 228, 236] : mixRgb(hp.accent, hp.bright, 0.5);
  const deepTint = scaleRgb(hp.deep, 0.42);
  const curve = Array.from({ length: 256 }, (_, v) => {
    const t = v / 255;
    return clamp((t + (t * t * (3 - 2 * t) - t) * 0.24) * 255, 0, 255);
  });
  const keyX = scene.lightX * W;
  const keyY = Math.min(0.32, scene.lightY) * H;
  const invDome = 1 / (H * 0.72);

  return (context) => {
    const img = context.getImageData(0, 0, W, H);
    const d = img.data;
    for (let y = 0; y < H; y++) {
      const fy = (y / (H - 1)) * (h - 1);
      const iy = Math.min(h - 2, fy | 0);
      const ty = fy - iy;
      const ny = y / H;
      const dy = y / (H * 0.5) - 1;
      for (let x = 0; x < W; x++) {
        const o = (y * W + x) * 4;
        if (!d[o + 3]) continue;
        const fx = (x / (W - 1)) * (w - 1);
        const ix = Math.min(w - 2, fx | 0);
        const tx = fx - ix;
        const w00 = (1 - tx) * (1 - ty);
        const w10 = tx * (1 - ty);
        const w01 = (1 - tx) * ty;
        const w11 = tx * ty;
        const a = (iy * w + ix) * 4;
        const b = a + w * 4;
        const far = Math.hypot(x - keyX, y - keyY) * invDome;
        const dome = far < 1 ? (1 - far) * (1 - far) * 0.28 : 0;
        const veilWave = Math.sin(((x / W) * 2.4 + ny * 1.15) * Math.PI) * 0.5 + 0.5;
        const stageLight = clamp(dome + veilWave * veilWave * (1 - ny * 0.68) * 0.12, 0, 0.42) * mix(0.85, 0.5, hp.brightness);
        const dx = x / (W * 0.5) - 1;
        const edge = clamp(dx * dx * 0.5 + dy * dy * 0.46 - 0.18);
        const l = lumaOf(d[o], d[o + 1], d[o + 2]);
        const satBoost = hp.mono > 0.65 ? 1.0 : mix(1.12, 1.04, hp.vibrancy);
        for (let n = 0; n < 3; n++) {
          let c = curve[Math.round(clamp(l + (d[o + n] - l) * satBoost, 0, 255))];
          const soft = (bloom[a + n] * w00 + bloom[a + 4 + n] * w10 + bloom[b + n] * w01 + bloom[b + 4 + n] * w11) / 255;
          c = 255 - (255 - c) * (1 - soft * 0.42);
          c += (255 - c) * stageLight * (veilCol[n] / 255);
          d[o + n] = clamp(c * (1 - edge * 0.3) + deepTint[n] * edge * 0.3, 0, 255);
        }
      }
    }
    context.putImageData(img, 0, 0);
  };
}

function finishV1(canvas, scene, isMusicBg, heroPalette) {
  const ctx = canvas.getContext("2d");
  const img = ctx.getImageData(0, 0, W, H);
  const d = img.data;
  const src = new Uint8ClampedArray(d);
  const w = 135;
  const h = 240;
  const small = createCanvas(w, h);
  const s = small.getContext("2d");
  s.imageSmoothingQuality = "high";
  s.drawImage(canvas, 0, 0, w, h);
  const base = s.getImageData(0, 0, w, h).data;
  const thresh = isMusicBg ? 158 : mix(148, 184, clamp(scene.exposure));
  const invSpan = 1 / Math.max(30, 255 - thresh);
  for (let i = 0; i < base.length; i += 4) {
    const k = Math.pow(clamp((lumaOf(base[i], base[i + 1], base[i + 2]) - thresh) * invSpan), 1.45);
    base[i] *= k;
    base[i + 1] *= k;
    base[i + 2] *= k;
  }
  const tight = new Uint8ClampedArray(base);
  const wide = new Uint8ClampedArray(base);
  boxBlur(tight, w, h, 2, 2);
  boxBlur(wide, w, h, 8, 3);
  const halo =
    scene.mono > 0.65
      ? [5, 5, 5]
      : isMusicBg
        ? scaleRgb(heroPalette.accent, 0.032)
        : scene.neon > 0.35
          ? scaleRgb(scene.accent, 0.035)
          : scene.cool > scene.golden
            ? [2, 5, 9]
            : mixRgb([7, 4, 2], [11, 4, 1.5], scene.golden);
  const tightPow = isMusicBg ? 0.28 : mix(0.24, 0.34, scene.night * 0.6 + scene.neon * 0.4);
  const widePow = isMusicBg ? 0.4 : mix(0.32, 0.48, scene.night * 0.55 + scene.golden * 0.25 + scene.neon * 0.35);
  const grainBase = GRAIN * (isMusicBg ? 0.92 : mix(1.05, 0.72, clamp(scene.exposure)));

  for (let y = 0; y < H; y++) {
    const fy = (y / (H - 1)) * (h - 1);
    const iy = Math.min(h - 2, fy | 0);
    const ty = fy - iy;
    const ny = y / (H * 0.5) - 1;
    for (let x = 0; x < W; x++) {
      const o = (y * W + x) * 4;
      const fx = (x / (W - 1)) * (w - 1);
      const ix = Math.min(w - 2, fx | 0);
      const tx = fx - ix;
      const a = (iy * w + ix) * 4;
      const b = a + w * 4;
      const w00 = (1 - tx) * (1 - ty);
      const w10 = tx * (1 - ty);
      const w01 = (1 - tx) * ty;
      const w11 = tx * ty;
      const nx = x / (W * 0.5) - 1;
      const sh = Math.max(0, nx * nx + ny * ny - 0.28) * 1.55;
      const xr = clamp(Math.round(x + nx * sh), 0, W - 1);
      const yr = clamp(Math.round(y + ny * sh), 0, H - 1);
      const xb = clamp(Math.round(x - nx * sh), 0, W - 1);
      const yb = clamp(Math.round(y - ny * sh), 0, H - 1);
      const ir = (yr * W + xr) * 4;
      const ib = (yb * W + xb) * 4;
      const t = lumaOf(src[o], src[o + 1], src[o + 2]) / 255;
      const grain = (hash2d(x, y) - 0.5 + (hash2d(x >> 1, y >> 1) - 0.5) * 0.75) * grainBase * (0.48 + 2.0 * t * (1 - t));
      for (let n = 0; n < 3; n++) {
        let c = src[(n === 0 ? ir : n === 1 ? o : ib) + n];
        const gt = tight[a + n] * w00 + tight[a + 4 + n] * w10 + tight[b + n] * w01 + tight[b + 4 + n] * w11;
        const gw = wide[a + n] * w00 + wide[a + 4 + n] * w10 + wide[b + n] * w01 + wide[b + 4 + n] * w11;
        const glow = clamp((gt * tightPow + gw * widePow) / 255, 0, 0.78);
        c = 255 - (255 - c) * (1 - glow) + (gw / 255) * halo[n];
        d[o + n] = clamp(c + grain, 0, 255);
      }
    }
  }
  ctx.putImageData(img, 0, 0);
}

export async function renderMode1Float({ queries, photoBuffer }) {
  await loadInterFonts();
  const tracks = (await Promise.all(queries.slice(0, 4).map((q) => lookupTrack(q)))).map((t) => ({
    ...t,
    palette: analyzeArtwork(t.art),
  }));

  let bg = null;
  let cut = null;
  let person = null;
  if (photoBuffer) {
    const img = await loadImage(photoBuffer).catch(() => {
      throw new Error("Foto tidak valid.");
    });
    if (!img.width || !img.height || img.width * img.height > 25000000) throw new Error("Dimensi gambar tidak valid.");
    if (hasAlpha(img)) person = img;
    else {
      bg = img;
      cut = await cutoutOptional(photoBuffer, 2);
    }
  }

  const sx = W / REF_W;
  const sy = H / REF_H;
  const slots = bg && !cut ? SLOTS_CLEAR : cut || person ? SLOTS_CUT : SLOTS;
  const order = ORDER[tracks.length];
  const quads = order.map((i) => slots[i].map(([x, y]) => [x * sx, y * sy]));
  const isMusicBg = !bg;

  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  if (bg) drawCover(ctx, bg, 0, 0, W, H);
  else renderMusicBackground(ctx, tracks, quads);

  const scene = readSceneV1(canvas, Boolean(bg));
  (bg ? photoShader(canvas, scene) : musicShader(canvas, scene, tracks))(ctx);

  const shaded = createCanvas(W, H);
  shaded.getContext("2d").drawImage(canvas, 0, 0);
  const smallShaded = createCanvas(72, 128);
  smallShaded.getContext("2d").drawImage(shaded, 0, 0, 72, 128);
  const rawEnv = smallShaded.getContext("2d").getImageData(0, 0, 72, 128).data;
  const envBuf = new Uint8ClampedArray(rawEnv);
  const sharpBuf = new Uint8ClampedArray(rawEnv);
  boxBlur(envBuf, 72, 128, 7, 3);
  boxBlur(sharpBuf, 72, 128, 2, 2);
  scene.envMap = { map: envBuf, w: 72, h: 128 };
  scene.sharpEnv = { map: sharpBuf, w: 72, h: 128 };
  const backdrop = blurMap(shaded, 135, 240, 5);

  const cardTrans = clamp(isMusicBg ? TRANS + 0.03 : mix(TRANS - 0.03, TRANS + 0.03, scene.exposure), 0.16, 0.27);
  const texs = quads.map((q, i) => cardTexture(tracks[i], order[i], cardTrans));
  const colors = texs.map((tex, i) => mixRgb(avgColor(tex), tracks[i].palette.accent, 0.45));
  const poses = quads.map(pose);

  drawCardSpill(ctx, quads, tracks, scene, isMusicBg);
  quads.forEach((q, i) => shadowPath(ctx, q, scene, tracks[i].palette, isMusicBg, backdrop));
  quads.forEach((q, i) => wall(ctx, q, poses[i], scene, tracks[i].palette, isMusicBg, backdrop));

  const frame = ctx.getImageData(0, 0, W, H);
  quads.forEach((q, i) => warpShader(frame, texs[i], q, material(poses[i], scene, backdrop, tracks[i].palette, cardTrans, isMusicBg)));
  ctx.putImageData(frame, 0, 0);

  const heroPalette = (tracks.find((t) => t.art) || tracks[0]).palette;

  if ((bg && cut) || person) {
    const layer = createCanvas(W, H);
    const pen = layer.getContext("2d");
    pen.imageSmoothingQuality = "high";
    if (person) {
      const k = Math.min((H * 0.62) / person.height, (W * 0.62) / person.width);
      pen.drawImage(person, (W - person.width * k) / 2, H - person.height * k, person.width * k, person.height * k);
    } else {
      pen.drawImage(shaded, 0, 0);
      const k = Math.max(W / bg.width, H / bg.height);
      pen.globalCompositeOperation = "destination-in";
      pen.drawImage(cut, (W - bg.width * k) / 2, (H - bg.height * k) / 2, bg.width * k, bg.height * k);
    }

    // Person shadow onto cards
    const mask = createCanvas(180, 320);
    const m = mask.getContext("2d");
    m.drawImage(layer, 0, 0, 180, 320);
    const mImg = m.getImageData(0, 0, 180, 320);
    boxBlur(mImg.data, 180, 320, 4, 3);
    const op = mix(0.28, 0.42, clamp(scene.exposure));
    for (let i = 0; i < mImg.data.length; i += 4) {
      for (let n = 0; n < 3; n++) mImg.data[i + n] = scene.dark[n] * 0.5;
      mImg.data[i + 3] *= op;
    }
    m.putImageData(mImg, 0, 0);

    ctx.save();
    ctx.beginPath();
    quads.forEach((q) => trace(ctx, outline(q)));
    ctx.clip();
    ctx.globalAlpha = 0.78;
    ctx.drawImage(mask, -scene.lx * 38, -scene.ly * 38, W, H);
    ctx.globalAlpha = 0.52;
    ctx.drawImage(mask, -scene.lx * 12, -scene.ly * 12, W, H);
    ctx.restore();

    // Rim glow subtle highlight from cards
    try {
      const gw = 135;
      const gh = 240;
      const gcCanvas = createCanvas(gw, gh);
      const gx = gcCanvas.getContext("2d");
      quads.forEach((q, i) => {
        gx.fillStyle = rgba(colors[i], 1);
        gx.beginPath();
        outline(q).forEach(([px, py], j) => (j ? gx.lineTo((px * gw) / W, (py * gh) / H) : gx.moveTo((px * gw) / W, (py * gh) / H)));
        gx.closePath();
        gx.fill();
      });
      const gImg = gx.getImageData(0, 0, gw, gh);
      boxBlur(gImg.data, gw, gh, 7, 3);
      gx.putImageData(gImg, 0, 0);

      const rw = 270;
      const rh = 480;
      const smallL = createCanvas(rw, rh);
      smallL.getContext("2d").drawImage(layer, 0, 0, rw, rh);
      const sd = smallL.getContext("2d").getImageData(0, 0, rw, rh).data;
      const alphaTight = new Float32Array(rw * rh);
      for (let i = 0; i < rw * rh; i++) alphaTight[i] = sd[i * 4 + 3] / 255;
      boxBlur1(alphaTight, rw, rh, 3, 2);
      const full = pen.getImageData(0, 0, W, H);
      const fd = full.data;
      const rimPow = isMusicBg ? 0.85 : mix(0.5, 0.9, clamp(scene.night * 0.8 + scene.neon * 0.35));
      for (let y = 0; y < H; y++) {
        const iy = Math.min(rh - 1, Math.floor((y / H) * rh));
        for (let x = 0; x < W; x++) {
          const o = (y * W + x) * 4;
          if (fd[o + 3] < 4) continue;
          const ix = Math.min(rw - 1, Math.floor((x / W) * rw));
          const edge = clamp((sd[(iy * rw + ix) * 4 + 3] / 255 - alphaTight[iy * rw + ix]) * 3);
          if (edge < 0.05) continue;
          for (let n = 0; n < 3; n++) {
            const c = fd[o + n];
            const rim = edge * rimPow * 95;
            fd[o + n] = clamp(255 - ((255 - c) * (255 - rim)) / 255, 0, 255);
          }
        }
      }
      pen.putImageData(full, 0, 0);
    } catch {}

    ctx.drawImage(layer, 0, 0);
  }

  try {
    finishV1(canvas, scene, isMusicBg, heroPalette);
  } catch {}

  const buffer = await canvas.encode("jpeg", 94);
  return { kind: "image", buffer, tracks, warnCutout: Boolean(bg && !cut) };
}

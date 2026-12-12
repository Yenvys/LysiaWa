import { createCanvas, loadImage } from "@napi-rs/canvas";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import DATA_PATHS from "../../paths.js";
import {
  alphaBox,
  boxBlur,
  clamp,
  cutoutOptional,
  easeInOutSine,
  easeOutQuint,
  ellipsize,
  fontStack,
  grab,
  hasAlpha,
  loadInterFonts,
  lookupTrack,
  mix,
  pipeRawVideoToMp4,
  roundRect,
  timeColon,
  triangle,
  white,
} from "./shared.js";

const BASE_W = 1080;
const BASE_H = 1920;
const VIDEO_W = 720;
const VIDEO_H = 1280;
const VIDEO_FPS = 24;

const ZX = 44;
const ZW = 992;
const ZTOP = 66;
const MAXF = 310;
const CARD_X = 46;
const CARD_Y = 904;
const CARD_W = 988;
const CARD_H = 488;
const CARD_R = 86;
const CARD_PAD = 150;
const TEXT_GAP = 44;
const ZH = CARD_Y - TEXT_GAP - ZTOP;
const TILTS = [0.016, -0.022, 0.012, -0.019, 0.021, -0.014, 0.017, -0.02, 0.013];
const EQ = [0.34, 0.62, 1, 0.74, 0.5, 0.86, 0.4];

function partitionWords(ws, space, k) {
  const n = ws.length;
  const pre = [0];
  ws.forEach((w) => pre.push(pre[pre.length - 1] + w));
  const span = (i, j) => pre[j] - pre[i] + (j - i - 1) * space;
  const target = span(0, n) / k;
  const INF = 1e18;
  const best = Array.from({ length: k + 1 }, () => new Array(n + 1).fill(INF));
  const cut = Array.from({ length: k + 1 }, () => new Array(n + 1).fill(0));
  best[0][0] = 0;
  for (let l = 1; l <= k; l++) {
    for (let j = l; j <= n; j++) {
      for (let i = l - 1; i < j; i++) {
        if (best[l - 1][i] >= INF) continue;
        const c = best[l - 1][i] + (span(i, j) - target) ** 2;
        if (c < best[l][j]) {
          best[l][j] = c;
          cut[l][j] = i;
        }
      }
    }
  }
  const out = [];
  let j = n;
  for (let l = k; l >= 1; l--) {
    const i = cut[l][j];
    out.unshift([i, j]);
    j = i;
  }
  return out;
}

const drawHeart = (c, cx, cy, s) => {
  c.beginPath();
  c.moveTo(cx, cy + s * 0.95);
  c.bezierCurveTo(cx - s * 1.55, cy - s * 0.1, cx - s * 0.75, cy - s * 1.25, cx, cy - s * 0.38);
  c.bezierCurveTo(cx + s * 0.75, cy - s * 1.25, cx + s * 1.55, cy - s * 0.1, cx, cy + s * 0.95);
  c.closePath();
  c.fill();
};

const drawListIcon = (c, cx, cy) => {
  c.lineCap = "round";
  c.lineWidth = 5;
  for (const dy of [-17, 0, 17]) {
    c.beginPath();
    c.arc(cx - 26, cy + dy, 3.6, 0, Math.PI * 2);
    c.fill();
    c.beginPath();
    c.moveTo(cx - 12, cy + dy);
    c.lineTo(cx + 28, cy + dy);
    c.stroke();
  }
};

const drawEqualizer = (c, cx, cy, t, live) => {
  c.lineCap = "round";
  c.lineWidth = 5;
  EQ.forEach((v, i) => {
    const k = live ? 0.3 + 0.7 * Math.abs(Math.sin(t * (2.1 + i * 0.37) + i * 1.3)) : v;
    const hh = 8 + 40 * k * (i === 0 || i === EQ.length - 1 ? 0.55 : 1);
    const x = cx + (i - (EQ.length - 1) / 2) * 11;
    c.beginPath();
    c.moveTo(x, cy - hh / 2);
    c.lineTo(x, cy + hh / 2);
    c.stroke();
  });
};

export async function renderMode3Typo({ posterText, songQuery, photoBuffer, output = "image", duration = 8 }) {
  if (!photoBuffer) throw new Error("Mode 3 (Poster Teks) membutuhkan foto! Kirim atau reply foto terlebih dahulu.");
  if (!posterText || !songQuery) throw new Error("Format Mode 3: `mode=3 <teks poster> | <judul lagu>`");

  const isVideo = output === "video";
  const img = await loadImage(photoBuffer).catch(() => {
    throw new Error("Foto tidak valid.");
  });
  if (!img.width || !img.height || img.width * img.height > 25000000) throw new Error("Dimensi gambar tidak valid.");

  const imgHasAlpha = hasAlpha(img);
  const bg = imgHasAlpha ? null : img;
  const cutPromise = imgHasAlpha ? Promise.resolve(img) : cutoutOptional(photoBuffer, 2);
  const metaP = lookupTrack(songQuery, { needArt: false });
  const audioP = isVideo ? metaP.then((mt) => (mt.previewUrl ? grab(mt.previewUrl, 25000).catch(() => null) : null)) : Promise.resolve(null);

  const [meta, , cutImg, audioBuf] = await Promise.all([metaP, loadInterFonts(), cutPromise, audioP]);
  const person = imgHasAlpha ? img : cutImg;
  const baseImg = bg || person;
  const iw = baseImg.width;
  const ih = baseImg.height;

  const OW = isVideo ? VIDEO_W : BASE_W;
  const OH = isVideo ? VIDEO_H : BASE_H;
  const K = OW / BASE_W;

  const box = person ? alphaBox(person, { w: 96, alphaThresh: 24, minCoverage: 0.01 }) : null;
  const focusX = box ? clamp((box.x0 + box.x1) / 2, 0.15, 0.85) : 0.5;
  const scale = Math.max(OW / iw, OH / ih);
  const geo = {
    w: iw * scale,
    h: ih * scale,
    x: clamp(OW / 2 - focusX * iw * scale, OW - iw * scale, 0),
    y: clamp((OH - ih * scale) / 2, OH - ih * scale, 0),
  };

  const grade = (c) => {
    c.save();
    c.globalCompositeOperation = "source-atop";
    c.fillStyle = "rgba(0,0,0,0.14)";
    c.fillRect(0, 0, OW, OH);
    const g = c.createLinearGradient(0, 0, 0, OH);
    g.addColorStop(0, "rgba(0,0,0,0.5)");
    g.addColorStop(0.45, "rgba(0,0,0,0.12)");
    g.addColorStop(0.7, "rgba(0,0,0,0)");
    g.addColorStop(1, "rgba(0,0,0,0.42)");
    c.fillStyle = g;
    c.fillRect(0, 0, OW, OH);
    c.restore();
  };

  const photoLayer = createCanvas(OW, OH);
  {
    const c = photoLayer.getContext("2d");
    c.imageSmoothingEnabled = true;
    c.imageSmoothingQuality = "high";
    if (bg) c.drawImage(bg, geo.x, geo.y, geo.w, geo.h);
    else {
      const avg = createCanvas(1, 1).getContext("2d");
      avg.drawImage(person, 0, 0, 1, 1);
      const a = avg.getImageData(0, 0, 1, 1).data;
      const tone = [mix(a[0], 34, 0.55), mix(a[1], 38, 0.55), mix(a[2], 48, 0.55)].map(Math.round);
      const g = c.createLinearGradient(0, 0, OW * 0.4, OH);
      g.addColorStop(0, `rgb(${tone[0] + 22},${tone[1] + 24},${tone[2] + 30})`);
      g.addColorStop(0.55, `rgb(${tone})`);
      g.addColorStop(1, "#0b0c10");
      c.fillStyle = g;
      c.fillRect(0, 0, OW, OH);
      const rg = c.createRadialGradient(OW * 0.7, OH * 0.2, 0, OW * 0.7, OH * 0.2, OW * 0.9);
      rg.addColorStop(0, `rgba(${tone[0] + 70},${tone[1] + 70},${tone[2] + 80},0.38)`);
      rg.addColorStop(1, "rgba(0,0,0,0)");
      c.fillStyle = rg;
      c.fillRect(0, 0, OW, OH);
    }
    grade(c);
  }

  let personLayer = null;
  if (person) {
    personLayer = createCanvas(OW, OH);
    const c = personLayer.getContext("2d");
    c.imageSmoothingEnabled = true;
    c.imageSmoothingQuality = "high";
    c.drawImage(person, geo.x, geo.y, geo.w, geo.h);
    grade(c);
  }

  const thumb = (() => {
    const side = Math.min(iw, ih);
    if (!box) return [(iw - side) / 2, (ih - side) * 0.3, side, side];
    const bw = (box.x1 - box.x0) * iw;
    const bh = (box.y1 - box.y0) * ih;
    const s = clamp(Math.max(bw * 1.15, bh * 0.5), side * 0.3, side);
    const cx = ((box.x0 + box.x1) / 2) * iw;
    return [clamp(cx - s / 2, 0, iw - s), clamp(box.y0 * ih - s * 0.06, 0, ih - s), s, s];
  })();

  const title = meta.title;
  const artist = meta.artist;
  const total = meta.ms ? Math.max(40, Math.round(meta.ms / 1000)) : 190 + ((title.length * 13) % 80);
  const baseElapsed = Math.max(8, Math.floor(total * (0.12 + ((title.length * 7) % 16) / 100)));

  const mc = createCanvas(16, 16).getContext("2d");
  const SPACE = 0.3;
  const lineWidth = (label, size) => {
    mc.font = `${size}px ${fontStack("black")}`;
    const parts = label.split(" ");
    return parts.reduce((t, w) => t + mc.measureText(w).width, 0) + (parts.length - 1) * size * SPACE;
  };
  const lineMetrics = (label, size, idx) => {
    const lw = lineWidth(label, size);
    const tilt = TILTS[idx % TILTS.length];
    const amp = size * 0.022;
    const shift = Math.ceil((Math.abs(tilt) * lw) / 2 + amp + size * 0.03);
    return { lw, tilt, amp, shift, slot: size * 0.73 + shift * 2 + 14 };
  };

  const words = posterText.toUpperCase().split(" ").filter(Boolean);
  mc.font = `100px ${fontStack("black")}`;
  const ws = words.map((w) => mc.measureText(w).width);
  let best = null;
  for (let k = 1; k <= Math.min(words.length, 9); k++) {
    const labels = partitionWords(ws, 100 * SPACE, k).map(([i, j]) => words.slice(i, j).join(" "));
    const sizes = labels.map((l) => Math.min(MAXF, (ZW * 100) / Math.max(1, lineWidth(l, 100))));
    const mets = labels.map((l, i) => lineMetrics(l, sizes[i], i));
    const sum = mets.reduce((t, mt) => t + mt.slot, 0);
    const fits = sum <= ZH;
    if (!best || (fits && (!best.fits || sum > best.sum)) || (!fits && !best.fits && sum < best.sum)) best = { labels, sizes, sum, fits };
  }
  let { labels, sizes, sum } = best;
  if (sum > ZH) {
    const f = (ZH / sum) * 0.97;
    sizes = sizes.map((s) => s * f);
  }
  const mets = labels.map((l, i) => lineMetrics(l, sizes[i], i));
  sum = mets.reduce((t, mt) => t + mt.slot, 0);
  let cursor = ZTOP + Math.max(0, ZH - sum) * 0.28;
  const lines = labels.map((label, idx) => {
    const size = sizes[idx];
    const met = mets[idx];
    const center = cursor + met.slot / 2;
    cursor += met.slot;
    const { lw, tilt, amp, shift } = met;
    const padX = Math.ceil(size * 0.24);
    const padY = Math.ceil(size * 0.24);
    const cw = Math.ceil(lw + padX * 2);
    const chh = Math.ceil(size * 0.9) + padY * 2;
    const raw = createCanvas(Math.ceil(cw * K), Math.ceil(chh * K));
    const rc = raw.getContext("2d");
    rc.scale(K, K);
    rc.font = `${size}px ${fontStack("black")}`;
    rc.textBaseline = "alphabetic";
    rc.fillStyle = "#ffffff";
    const by = padY + size * 0.76;
    const wList = label.split(" ");
    const paint = () => {
      let x = padX;
      for (const w of wList) {
        rc.fillText(w, x, by);
        x += rc.measureText(w).width + size * SPACE;
      }
    };
    rc.shadowColor = "rgba(255,255,255,0.62)";
    rc.shadowBlur = size * 0.2 * K;
    paint();
    rc.shadowColor = "rgba(255,255,255,0.5)";
    rc.shadowBlur = size * 0.05 * K;
    paint();
    rc.shadowColor = "transparent";
    rc.shadowBlur = 0;
    paint();

    const cyc = 0.7 + 0.35 * (idx % 3);
    const ph = idx * 1.37;
    const persp = (idx % 2 ? 1 : -1) * 0.05;
    const out = createCanvas(raw.width, Math.ceil((chh + shift * 2) * K));
    const oc = out.getContext("2d");
    oc.imageSmoothingEnabled = true;
    oc.imageSmoothingQuality = "high";
    for (let sx = 0; sx < raw.width; sx += 2) {
      const sw = Math.min(2, raw.width - sx);
      const xb = (sx + sw / 2) / K;
      const u = xb / cw;
      const dy = tilt * (xb - cw / 2) + amp * Math.sin(Math.PI * 2 * cyc * u + ph);
      const sy = 1 + persp * (u - 0.5);
      const dh = raw.height * sy;
      oc.drawImage(raw, sx, 0, sw, raw.height, sx, (shift + dy) * K - (dh - raw.height) / 2, sw, dh);
    }
    return { canvas: out, x: ZX - padX, y: center - (shift + padY + size * 0.4), w: out.width / K, h: out.height / K, idx, start: 0.12 + idx * 0.17 };
  });

  // Build glass player card canvas
  const cardCanvas = (() => {
    const cw = CARD_W + CARD_PAD * 2;
    const ch = CARD_H + CARD_PAD * 2;
    const canvas = createCanvas(Math.ceil(cw * K), Math.ceil(ch * K));
    const c = canvas.getContext("2d");
    c.imageSmoothingEnabled = true;
    c.imageSmoothingQuality = "high";
    c.scale(K, K);
    c.translate(CARD_PAD, CARD_PAD);
    c.save();
    c.shadowColor = "rgba(0,0,0,0.55)";
    c.shadowBlur = 80 * K;
    c.shadowOffsetY = 28 * K;
    c.fillStyle = "#000";
    roundRect(c, 0, 0, CARD_W, CARD_H, CARD_R);
    c.fill();
    c.restore();
    c.save();
    c.globalCompositeOperation = "destination-out";
    c.fillStyle = "#000";
    roundRect(c, 0, 0, CARD_W, CARD_H, CARD_R);
    c.fill();
    c.restore();

    const M = 70;
    const rx = Math.max(0, Math.floor((CARD_X - M) * K));
    const ry = Math.max(0, Math.floor((CARD_Y - M) * K));
    const rw = Math.min(OW - rx, Math.ceil((CARD_W + M * 2) * K));
    const rh = Math.min(OH - ry, Math.ceil((CARD_H + M * 2) * K));
    const bw = Math.max(8, Math.round(rw / 4));
    const bh = Math.max(8, Math.round(rh / 4));
    const bc = createCanvas(bw, bh);
    const bx = bc.getContext("2d");
    bx.imageSmoothingEnabled = true;
    bx.imageSmoothingQuality = "high";
    bx.drawImage(photoLayer, rx, ry, rw, rh, 0, 0, bw, bh);
    const bi = bx.getImageData(0, 0, bw, bh);
    boxBlur(bi.data, bw, bh, 6, 3);
    bx.putImageData(bi, 0, 0);

    c.save();
    roundRect(c, 0, 0, CARD_W, CARD_H, CARD_R);
    c.clip();
    c.drawImage(bc, 0, 0, bw, bh, rx / K - CARD_X, ry / K - CARD_Y, rw / K, rh / K);
    c.fillStyle = "rgba(8,10,14,0.2)";
    c.fillRect(0, 0, CARD_W, CARD_H);
    c.fillStyle = "rgba(236,241,250,0.1)";
    c.fillRect(0, 0, CARD_W, CARD_H);
    const sheen = c.createLinearGradient(0, 0, CARD_W * 0.62, CARD_H);
    sheen.addColorStop(0, "rgba(255,255,255,0.2)");
    sheen.addColorStop(0.35, "rgba(255,255,255,0.05)");
    sheen.addColorStop(0.62, "rgba(255,255,255,0)");
    sheen.addColorStop(1, "rgba(255,255,255,0.08)");
    c.fillStyle = sheen;
    c.fillRect(0, 0, CARD_W, CARD_H);
    roundRect(c, 0, 0, CARD_W, CARD_H, CARD_R);
    c.lineJoin = "round";
    for (const [lw, a] of [[44, 0.03], [28, 0.05], [15, 0.08], [6, 0.14]]) {
      c.lineWidth = lw;
      c.strokeStyle = white(a);
      c.stroke();
    }
    c.restore();

    const rim = c.createLinearGradient(0, 0, CARD_W, CARD_H);
    rim.addColorStop(0, white(0.78));
    rim.addColorStop(0.3, white(0.22));
    rim.addColorStop(0.7, white(0.16));
    rim.addColorStop(1, white(0.55));
    c.strokeStyle = rim;
    c.lineWidth = 3.5;
    roundRect(c, 1.75, 1.75, CARD_W - 3.5, CARD_H - 3.5, CARD_R - 1.75);
    c.stroke();

    c.save();
    c.shadowColor = "rgba(0,0,0,0.38)";
    c.shadowBlur = 24 * K;
    c.shadowOffsetY = 8 * K;
    c.fillStyle = "#2a2a30";
    roundRect(c, 52, 66, 158, 158, 26);
    c.fill();
    c.restore();
    c.save();
    roundRect(c, 52, 66, 158, 158, 26);
    c.clip();
    c.drawImage(baseImg, thumb[0], thumb[1], thumb[2], thumb[3], 52, 66, 158, 158);
    c.restore();
    c.strokeStyle = white(0.24);
    c.lineWidth = 2;
    roundRect(c, 53, 67, 156, 156, 25);
    c.stroke();

    c.textAlign = "left";
    c.textBaseline = "alphabetic";
    c.fillStyle = "#ffffff";
    c.font = `41px ${fontStack("bold")}`;
    c.fillText(ellipsize(c, title, 560), 244, 140);
    c.font = `35px ${fontStack("reg")}`;
    c.fillStyle = white(0.7);
    c.fillText(ellipsize(c, artist, 560), 244, 192);

    const iy = 415;
    c.fillStyle = "#ffffff";
    c.strokeStyle = "#ffffff";
    drawHeart(c, 138, iy - 2, 24);
    triangle(c, 316 - 17, iy, 33, 40, -1, true);
    triangle(c, 316 + 17, iy, 33, 40, -1, true);
    for (const dx of [-26, 8]) {
      c.fillStyle = "#ffffff";
      roundRect(c, 494 + dx, iy - 29, 18, 58, 5);
      c.fill();
    }
    triangle(c, 672 - 17, iy, 33, 40, 1, true);
    triangle(c, 672 + 17, iy, 33, 40, 1, true);
    drawListIcon(c, 850, iy);
    return canvas;
  })();

  const drawText = (ctx, t, mul, still) => {
    for (const ln of lines) {
      const p = still ? 1 : easeOutQuint((t - ln.start) / 0.95);
      if (p <= 0.001) continue;
      const bob = still ? 0 : Math.sin(t * 0.9 + ln.idx * 0.8) * 4;
      const slide = (1 - p) * 70 * (ln.idx % 2 ? 1 : -1);
      ctx.globalAlpha = p * mul;
      ctx.drawImage(ln.canvas, ln.x + slide, ln.y + bob, ln.w, ln.h);
    }
    ctx.globalAlpha = 1;
  };

  const drawCard = (ctx, t, still) => {
    const p = still ? 1 : easeOutQuint((t - 0.55) / 0.9);
    if (p <= 0.001) return;
    const bob = still ? 0 : Math.sin(t * 1.3) * 5 * p;
    ctx.save();
    ctx.globalAlpha = p;
    ctx.translate(CARD_X - CARD_PAD, CARD_Y - CARD_PAD + (1 - p) * 150 + bob);
    ctx.drawImage(cardCanvas, 0, 0, CARD_W + CARD_PAD * 2, CARD_H + CARD_PAD * 2);
    ctx.translate(CARD_PAD, CARD_PAD);

    const el = clamp(baseElapsed + (still ? 0 : t), 0, total - 1);
    const prog = clamp(el / total, 0.02, 0.99);
    ctx.fillStyle = white(0.34);
    roundRect(ctx, 150, 297, 674, 9, 4.5);
    ctx.fill();
    ctx.fillStyle = white(0.97);
    roundRect(ctx, 150, 297, Math.max(9, 674 * prog), 9, 4.5);
    ctx.fill();

    ctx.font = `32px ${fontStack("reg")}`;
    ctx.fillStyle = white(0.9);
    ctx.textBaseline = "alphabetic";
    ctx.textAlign = "left";
    ctx.fillText(timeColon(el), 56, 312);
    ctx.textAlign = "right";
    ctx.fillText(`-${timeColon(total - el)}`, CARD_W - 52, 312);
    ctx.textAlign = "left";
    ctx.strokeStyle = white(0.95);
    drawEqualizer(ctx, 884, 123, t, !still);

    if (!still) {
      ctx.save();
      roundRect(ctx, 0, 0, CARD_W, CARD_H, CARD_R);
      ctx.clip();
      const sx = -200 + ((t * 0.28) % 1.7) * (CARD_W + 400);
      ctx.transform(1, 0, -0.35, 1, CARD_H * 0.35 * 0.5, 0);
      const g = ctx.createLinearGradient(sx - 110, 0, sx + 110, 0);
      g.addColorStop(0, "rgba(255,255,255,0)");
      g.addColorStop(0.5, "rgba(255,255,255,0.14)");
      g.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = g;
      ctx.fillRect(sx - 110, 0, 220, CARD_H);
      ctx.restore();
    }
    ctx.restore();
  };

  let ghost = 0;
  if (personLayer) {
    const w = 108;
    const h = Math.round((w * OH) / OW);
    const tl = createCanvas(OW, OH);
    const tc = tl.getContext("2d");
    tc.setTransform(K, 0, 0, K, 0, 0);
    drawText(tc, 99, 1, true);
    const readAlpha = (src) => {
      const s = createCanvas(w, h).getContext("2d");
      s.drawImage(src, 0, 0, w, h);
      return s.getImageData(0, 0, w, h).data;
    };
    const a = readAlpha(tl);
    const b = readAlpha(personLayer);
    let all = 0;
    let hidden = 0;
    for (let i = 3; i < a.length; i += 4) {
      const ta = a[i] / 255;
      all += ta;
      hidden += ta * (b[i] / 255);
    }
    if (all > 0 && hidden / all > 0.45) ghost = 0.3;
  }

  const drawFrame = (ctx, t, still) => {
    const z = still ? 1 : 1 + 0.04 * easeInOutSine(t / duration);
    const drawPhoto = (layer) => {
      ctx.setTransform(z, 0, 0, z, (OW - OW * z) / 2, (OH - OH * z) / 2);
      ctx.drawImage(layer, 0, 0);
    };
    ctx.globalAlpha = 1;
    drawPhoto(photoLayer);
    ctx.setTransform(K, 0, 0, K, 0, 0);
    drawText(ctx, t, 1, still);
    drawCard(ctx, t, still);
    if (personLayer) {
      drawPhoto(personLayer);
      if (ghost) {
        ctx.setTransform(K, 0, 0, K, 0, 0);
        drawText(ctx, t, ghost, still);
      }
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  };

  const out = createCanvas(OW, OH);
  const octx = out.getContext("2d");
  octx.imageSmoothingEnabled = true;
  octx.imageSmoothingQuality = "high";

  if (!isVideo) {
    drawFrame(octx, 99, true);
    return {
      kind: "image",
      buffer: out.toBuffer("image/jpeg", 95),
      pngBuffer: out.toBuffer("image/png"),
      dims: `${OW}x${OH}`,
      tracks: [meta],
      warnCutout: !person,
    };
  }

  const tmpDir = path.join(DATA_PATHS.tmpDir, `pm3-${crypto.randomUUID()}`);
  await fs.mkdir(tmpDir, { recursive: true });
  try {
    let audioPath = null;
    if (audioBuf?.length > 2000) {
      audioPath = path.join(tmpDir, "preview.m4a");
      await fs.writeFile(audioPath, audioBuf);
    }
    const fadeOut = Math.max(0, duration - 0.5).toFixed(2);
    const videoBuffer = await pipeRawVideoToMp4({
      width: OW,
      height: OH,
      fps: VIDEO_FPS,
      duration,
      audioPath,
      outPath: path.join(tmpDir, "out.mp4"),
      extraVf: `fade=t=in:st=0:d=0.4,fade=t=out:st=${fadeOut}:d=0.5,format=yuv420p`,
      renderNextFrame: (f) => {
        drawFrame(octx, f / VIDEO_FPS, false);
        return Buffer.from(out.data());
      },
    });
    return { kind: "video", buffer: videoBuffer, tracks: [meta], duration, warnCutout: !person, noAudio: !audioPath };
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

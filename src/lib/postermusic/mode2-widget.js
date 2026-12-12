import { createCanvas, loadImage } from "@napi-rs/canvas";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import DATA_PATHS from "../../paths.js";
import {
  airplayIcon,
  alphaBox,
  audioEnergy,
  bar,
  black,
  clamp,
  cleanEdge,
  cutVideoFrames,
  cutoutStrict,
  drawArt,
  drawCover,
  easeInOutSine,
  easeOutQuart,
  ellipsize,
  finishPostFrame,
  fitText,
  fontCss,
  harmonizeSubject,
  hasAlpha,
  invert3,
  loadInterFonts,
  lookupTrack,
  lumaOf,
  makeFx,
  makeMap,
  mix,
  mixRgb,
  pauseIcon,
  pipeRawVideoToMp4,
  prepareTrack,
  readScene,
  resolveVideoAudioPath,
  rgba,
  roundRect,
  runFfmpeg,
  sampleMap,
  shadeBackground,
  skipIcon,
  speakerIcon,
  squareToQuad,
  timeColon,
  timeDot,
  twoLines,
  videoInfo,
  white,
} from "./shared.js";

const STATIC_W = 1080;
const STATIC_H = 1920;
const VIDEO_W = 720;
const VIDEO_H = 1280;
const FPS = 24;
const CUTOUT_FPS = 10;
const REF_W = 736;
const TW = 600;
const TRANS = 0.2;
const BEVEL = 26;
const CORNER = 46;

const CARDS = [
  { quad: [[125, -8], [398, 178], [264, 538], [13, 524]], th: 1000, art: [24, 40, 552, 516], enter: [-60, -70] },
  { quad: [[398, 271], [622, 106], [737, 590], [542, 607]], th: 1080, art: [40, 28, 520, 524], enter: [70, -55] },
  { quad: [[-2, 622], [300, 588], [405, 1022], [150, 1163]], th: 1050, art: [22, 36, 522, 526], enter: [-90, 30] },
  { quad: [[468, 697], [724, 640], [732, 1196], [425, 1075]], th: 950, art: [42, 40, 528, 514], enter: [90, 40] },
];
const WIDGET = { x: 237, y: 878, s: 1 };
const WW = 355;
const WH = 155;
const ORDER = { 1: [0], 2: [0, 3], 3: [0, 1, 2], 4: [0, 1, 2, 3] };

function equalizerV2(ctx, x, y, h, t, color, pulse) {
  ctx.fillStyle = color;
  const base = [0.2, 0.55, 1, 0.65, 0.85, 0.25];
  for (let i = 0; i < base.length; i++) {
    const wob = t === null ? 1 : Math.abs(Math.sin(t * (5 + i) + i * 1.7));
    const v =
      t === null
        ? base[i]
        : pulse === null
          ? base[i] * (0.55 + 0.45 * wob)
          : clamp(base[i] * (0.25 + 0.95 * pulse * (0.55 + 0.45 * wob)), 0.12, 1);
    const bh = Math.max(h * 0.14, h * v);
    ctx.fillRect(x + i * h * 0.22, y - bh / 2, h * 0.11, bh);
  }
}

function projectCard(card, x, y) {
  const m = card.m;
  const u = x / TW;
  const v = y / card.th;
  const w = m[6] * u + m[7] * v + 1;
  return [(m[0] * u + m[1] * v + m[2]) / w, (m[3] * u + m[4] * v + m[5]) / w];
}

function onCard(ctx, card, x, y, draw) {
  const p = projectCard(card, x, y);
  const px = projectCard(card, x + 20, y);
  const py = projectCard(card, x, y + 20);
  ctx.save();
  ctx.transform((px[0] - p[0]) / 20, (px[1] - p[1]) / 20, (py[0] - p[0]) / 20, (py[1] - p[1]) / 20, p[0], p[1]);
  draw();
  ctx.restore();
}

function warpQuad(texture, quad, shade = null) {
  const tw = texture.width;
  const th = texture.height;
  const src = texture.getContext("2d").getImageData(0, 0, tw, th).data;
  const inv = invert3(squareToQuad(quad));
  const xs = quad.map((p) => p[0]);
  const ys = quad.map((p) => p[1]);
  const x0 = Math.floor(Math.min(...xs)) - 1;
  const y0 = Math.floor(Math.min(...ys)) - 1;
  const bw = Math.ceil(Math.max(...xs)) - x0 + 2;
  const bh = Math.ceil(Math.max(...ys)) - y0 + 2;
  const canvas = createCanvas(bw, bh);
  const ctx = canvas.getContext("2d");
  const img = ctx.createImageData(bw, bh);
  const out = img.data;
  const SUB = [0.25, 0.75];
  const px = [0, 0, 0];

  for (let y = 0; y < bh; y++) {
    for (let x = 0; x < bw; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let cnt = 0;
      let su = 0;
      let sv = 0;
      for (const oy of SUB) {
        for (const ox of SUB) {
          const X = x0 + x + ox;
          const Y = y0 + y + oy;
          const w = inv[6] * X + inv[7] * Y + inv[8];
          const u = (inv[0] * X + inv[1] * Y + inv[2]) / w;
          const v = (inv[3] * X + inv[4] * Y + inv[5]) / w;
          if (u < 0 || u > 1 || v < 0 || v > 1) continue;
          cnt++;
          su += u;
          sv += v;
          const sx = clamp(u * tw - 0.5, 0, tw - 1.001);
          const sy = clamp(v * th - 0.5, 0, th - 1.001);
          const ix = sx | 0;
          const iy = sy | 0;
          const fx = sx - ix;
          const fy = sy - iy;
          for (let k = 0; k < 4; k++) {
            const i = ((iy + (k >> 1)) * tw + ix + (k & 1)) * 4;
            const wt = (k & 1 ? fx : 1 - fx) * (k >> 1 ? fy : 1 - fy) * src[i + 3];
            r += src[i] * wt;
            g += src[i + 1] * wt;
            b += src[i + 2] * wt;
            a += wt;
          }
        }
      }
      if (a <= 0) continue;
      const o = (y * bw + x) * 4;
      if (shade) {
        px[0] = r / a;
        px[1] = g / a;
        px[2] = b / a;
        const alpha = shade(px, a / (255 * cnt), su / cnt, sv / cnt, x0 + x + 0.5, y0 + y + 0.5);
        out[o] = px[0];
        out[o + 1] = px[1];
        out[o + 2] = px[2];
        out[o + 3] = alpha * 255 * (cnt / 4);
      } else {
        out[o] = r / a;
        out[o + 1] = g / a;
        out[o + 2] = b / a;
        out[o + 3] = a / 4;
      }
    }
  }
  ctx.putImageData(img, 0, 0);
  return { canvas, x: x0, y: y0 };
}

function safeWidth(card, x, y, maxW, dir, block) {
  for (let d = 0; d <= maxW; d += 5) {
    for (const dy of [-34, 10]) {
      const [px, py] = projectCard(card, x + dir * d, y + dy);
      if (px > block.x0 && px < block.x1 && py > block.y0 && py < block.y1) return d - 14;
    }
  }
  return maxW;
}

function cardBackground(ctx, slot, track, th) {
  const [r, g, b] = track.tint;
  const shade = (k) => `rgb(${Math.round(r * k)},${Math.round(g * k)},${Math.round(b * k)})`;
  const peak = Math.max(r, g, b, 1);
  const grad = ctx.createLinearGradient(0, 0, 0, th);
  if (slot === 0) {
    grad.addColorStop(0, shade(26 / peak));
    grad.addColorStop(0.55, shade(48 / peak));
    grad.addColorStop(1, shade(98 / peak));
  } else if (slot === 1) {
    grad.addColorStop(0, "#515154");
    grad.addColorStop(0.55, "#1d1d1f");
    grad.addColorStop(1, "#0b0b0c");
  } else if (slot === 2) {
    grad.addColorStop(0, "#131315");
    grad.addColorStop(0.65, "#101012");
    grad.addColorStop(1, shade(42 / peak));
  } else {
    grad.addColorStop(0, "#b6b6b8");
    grad.addColorStop(0.6, "#9a9a9c");
    grad.addColorStop(1, "#858588");
  }
  ctx.fillStyle = grad;
  ctx.globalAlpha = 1 - TRANS;
  ctx.fillRect(0, 0, TW, th);
  ctx.globalAlpha = 1;
}

function cardTexture(card, block) {
  const { slot, th, track } = card;
  const tex = createCanvas(TW, th);
  const x = tex.getContext("2d");
  roundRect(x, 0, 0, TW, th, CORNER);
  x.clip();
  cardBackground(x, slot, track, th);
  const [ax, ay, aw, ah] = CARDS[slot].art;
  drawArt(x, track, ax, ay, aw, ah, 26);
  const dim = white(0.62);
  const say = (str, px, py, maxW, size, bold, color, align) => {
    const span = fitText(x, str, px, py, maxW, size, bold, color, align);
    if (span) card.guard.push([span[0] - 10, py - size, span[1] - span[0] + 20, size * 1.4]);
  };
  const controls = (cx, cy) => {
    skipIcon(x, cx - 160, cy, 38, -1, white(slot === 0 || slot === 1 ? 0.38 : 0.7));
    pauseIcon(x, cx, cy, 70, "#fff");
    skipIcon(x, cx + 160, cy, 38, 1, "#fff");
  };

  if (slot === 0) {
    say("iPhone", 40, 622, 200, 28, false, dim);
    say(track.title, 40, 664, safeWidth(card, 40, 664, 490, 1, block), 46, true, "#fff");
    airplayIcon(x, 556, 694, 13, white(0.75));
    bar(x, 38, 744, 524, 9, white(0.26));
    controls(306, 842);
    speakerIcon(x, 48, 936, 1.05, 0, dim);
    bar(x, 86, 932, 430, 9, white(0.3));
    bar(x, 86, 932, 145, 9, white(0.9));
    x.fillStyle = "#fff";
    x.beginPath();
    x.arc(231, 936, 24, 0, Math.PI * 2);
    x.fill();
    speakerIcon(x, 546, 936, 1.05, 2, dim);
    card.guard.push([30, 660, 540, 60], [30, 760, 540, 44]);
    x.fillStyle = "#1ed760";
    x.beginPath();
    x.arc(544, 524, 17, 0, Math.PI * 2);
    x.fill();
  } else if (slot === 1) {
    say(track.title, 38, 610, safeWidth(card, 38, 610, 440, 1, block), 33, true, "#fff");
    say(track.artist, 38, 648, safeWidth(card, 38, 648, 440, 1, block), 29, false, white(0.48));
    bar(x, 40, 693, 520, 11, white(0.24));
    controls(306, 820);
    speakerIcon(x, 48, 933, 0.8, 0, dim);
    bar(x, 82, 929, 436, 8, white(0.32));
    bar(x, 82, 929, 24, 8, white(0.9));
    speakerIcon(x, 540, 933, 0.95, 2, dim);
    card.guard.push([30, 715, 540, 42]);
    bar(x, 218, 985, 184, 54, white(0.13));
    airplayIcon(x, 250, 1011, 12, white(0.6));
    say("iPhone", 328, 1022, 120, 28, false, dim, "center");
  } else if (slot === 2) {
    say("Pro3", 24, 606, safeWidth(card, 24, 606, 200, 1, block), 28, false, dim);
    say(track.title, 24, 648, safeWidth(card, 24, 648, 520, 1, block), 46, true, "#fff");
    say(track.artist, 24, 690, safeWidth(card, 24, 690, 520, 1, block), 40, false, white(0.55));
    bar(x, 104, 743, 456, 14, white(0.24));
    controls(300, 857);
    speakerIcon(x, 48, 973, 1.05, 0, dim);
    bar(x, 92, 967, 468, 13, white(0.28));
    bar(x, 92, 967, 270, 13, white(0.9));
    card.guard.push([20, 750, 260, 42]);
  } else {
    const maxW = safeWidth(card, 558, 640, 500, -1, block);
    if (maxW >= 40) {
      const lines = twoLines(x, track.title, maxW, 34);
      lines.forEach((line, i) => say(line, 558, 646 - (lines.length - 1 - i) * 36, maxW, 34, true, "#fff", "right"));
    }
    say(track.artist, 558, 682, safeWidth(card, 558, 682, 500, -1, block), 28, false, white(0.78), "right");
    bar(x, 40, 700, 520, 11, white(0.3));
    controls(276, 815);
    airplayIcon(x, 530, 808, 32, white(0.8));
    speakerIcon(x, 40, 904, 0.9, 0, white(0.85));
    bar(x, 70, 898, 440, 12, white(0.3));
    bar(x, 70, 898, 150, 12, "#fff");
    speakerIcon(x, 540, 904, 1.1, 2, white(0.85));
    card.guard.push([420, 712, 150, 46]);
  }
  return tex;
}

function glassShader(look, backdrop, card, W, H, S) {
  const th = card.th;
  const o0 = projectCard(card, 0, 0);
  const o1 = projectCard(card, 60, 0);
  const o2 = projectCard(card, 0, 60);
  let tx = o1[0] - o0[0];
  let ty = o1[1] - o0[1];
  let bx = o2[0] - o0[0];
  let by = o2[1] - o0[1];
  const tl = Math.hypot(tx, ty) || 1;
  const bl = Math.hypot(bx, by) || 1;
  tx /= tl;
  ty /= tl;
  bx /= bl;
  by /= bl;
  let lu = look.lx * tx + look.ly * ty;
  let lv = look.lx * bx + look.ly * by;
  const ll = Math.hypot(lu, lv) || 1;
  lu /= ll;
  lv /= ll;
  const L = look.light.map((v) => v / 255);
  const lightPow = clamp(lumaOf(...look.light) / 255, 0.38, 1);
  const edgeBase = mixRgb(card.track.accent, look.light, 0.28);
  const eg = lumaOf(...edgeBase);
  const edgeCol = mixRgb(edgeBase, [eg, eg, eg], look.mono * 0.72);
  const envMult = mix(0.72, 1.24, clamp(look.exposure * 0.85 + look.outdoorSky * 0.25));
  const edgeGlow = mix(0.18, 0.56, look.night * 0.75 + look.neon * 0.35) * (1 - look.outdoorSky * 0.35);
  const bdLift = mix(2.5, 10, clamp(look.exposure));
  const bdScale = mix(0.78, 0.9, clamp(look.exposure));
  const edgeCap = mix(30, 60, clamp(look.night * 0.8 + look.neon * 0.5));
  const tintStrength = mix(0.38, 0.56, 1 - look.mono * 0.5);
  const amb = [0, 0, 0];
  const refl = [0, 0, 0];
  const bd = [0, 0, 0];

  return (c, texA, u, v, X, Y) => {
    const px = u * TW;
    const py = v * th;
    const qx = Math.abs(px - TW / 2) - (TW / 2 - CORNER);
    const qy = Math.abs(py - th / 2) - (th / 2 - CORNER);
    let ox = qx > 0 ? qx : 0;
    let oy = qy > 0 ? qy : 0;
    const edge = CORNER - Math.hypot(ox, oy) - Math.min(qx > qy ? qx : qy, 0);
    if (!ox && !oy) {
      if (qx > qy) ox = 1;
      else oy = 1;
    }
    const ol = Math.hypot(ox, oy) || 1;
    ox = ((px < TW / 2 ? -1 : 1) * ox) / ol;
    oy = ((py < th / 2 ? -1 : 1) * oy) / ol;
    const t = clamp(1 - edge / BEVEL);
    const s = t * Math.sqrt(t);
    const g = clamp((1 - texA) / TRANS);
    const facing = ox * lu + oy * lv;
    const ocx = ox * tx + oy * bx;
    const ocy = ox * ty + oy * by;
    const nu = X / W;
    const nv = Y / H;
    sampleMap(look.env, nu, nv, amb);
    sampleMap(look.env, nu + ocx * 0.08, nv + ocy * 0.045, refl);
    sampleMap(backdrop, (X - ocx * s * 34 * S) / W, (Y - ocy * s * 34 * S) / H, bd);
    const ambL = Math.max(1, lumaOf(amb[0], amb[1], amb[2]));
    const side = ((px - TW / 2) * lu + (py - th / 2) * lv) / TW;
    const band = Math.exp(-(((side * 0.72 - 0.1) / 0.13) ** 2));
    const lipD = (t - 0.54) / 0.23;
    const lip = Math.exp(-(lipD * lipD));
    const fres = 0.04 + 0.96 * s * s * s;
    const frost = clamp(TRANS * g * (1.05 + s * 1.1), 0, 0.34);
    const cap = edgeCap * (0.3 + 0.7 * g);
    const lit = Math.max(0, facing);
    const rimGlow = (lip * 0.65 + s * s * 0.55) * edgeGlow * (0.45 + 0.55 * g);

    for (let n = 0; n < 3; n++) {
      const tint = clamp(amb[n] / ambL, 0.68, 1.42);
      let k = c[n] * (1 + (tint - 1) * tintStrength * (0.4 + 0.6 * g));
      k = k * 0.92 + (look.dark[n] * 0.05 + amb[n] * 0.03) * g;
      k = mix(k, bd[n] * bdScale + bdLift, frost);
      const add =
        refl[n] * fres * 0.55 * envMult * (0.35 + 0.65 * g) +
        band * 15 * lightPow * L[n] * g +
        (s * s * lit * 30 + lip * Math.max(0, facing + 0.3) * 13) * lightPow * L[n] +
        edgeCol[n] * rimGlow;
      k += 108 * (1 - Math.exp(-add / 108));
      const rise = k - c[n];
      if (rise > 0) k = c[n] + cap * (1 - Math.exp(-rise / cap));
      k *= 1 - s * Math.max(0, -facing) * 0.14;
      c[n] = clamp(k, 0, 255);
    }
    return clamp(texA / (1 - TRANS));
  };
}

function drawSky(ctx, W, H) {
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, "#8fb3d4");
  g.addColorStop(0.14, "#cfdce8");
  g.addColorStop(0.4, "#e9edf1");
  g.addColorStop(0.72, "#dde3e8");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  for (let i = 0; i < 26; i++) {
    const x = (((i * 293) % 100) / 100) * W;
    const y = (0.03 + ((i * 131) % 34) / 100) * H;
    const r = (0.06 + ((i * 57) % 11) / 100) * W;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(2.4, 0.55);
    const c = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
    c.addColorStop(0, white(0.34));
    c.addColorStop(1, white(0));
    ctx.fillStyle = c;
    ctx.fillRect(-r, -r, r * 2, r * 2);
    ctx.restore();
  }
  ctx.fillStyle = "#0b1220";
  ctx.beginPath();
  ctx.moveTo(0, H * 0.68);
  for (let i = 0; i <= 24; i++) ctx.lineTo((i / 24) * W, H * (0.7 - 0.025 * Math.sin(i * 0.9) - ((i * 7) % 5) * 0.004));
  ctx.lineTo(W, H);
  ctx.lineTo(0, H);
  ctx.fill();
}

function placement(iw, ih, box, W, H) {
  const headY = H * 0.37;
  const centerX = W * 0.52;
  const k = Math.max(W / iw, (H - headY) / (ih * (1 - box.y0)));
  const cx = ((box.x0 + box.x1) / 2) * iw * k;
  const dx = clamp(centerX - cx, W - iw * k, 0);
  const dy = headY - box.y0 * ih * k;
  const fits = (box.x1 - box.x0) * iw * k <= W * 0.8 && Math.abs(dx + cx - centerX) <= W * 0.08 && dy <= H * 0.3;
  return { fits, dx, dy, w: iw * k, h: ih * k };
}

function drawRearranged(ctx, W, H, cut, box) {
  const sw = (box.x1 - box.x0) * cut.width;
  const sh = (box.y1 - box.y0) * cut.height;
  const k = Math.min((W * 0.72) / sw, (H * 0.63) / sh);
  ctx.drawImage(cut, box.x0 * cut.width, box.y0 * cut.height, sw, sh, W * 0.52 - (sw * k) / 2, H - sh * k, sw * k, sh * k);
}

async function preparePhotoV2(W, H, photoBuffer) {
  const background = createCanvas(W, H);
  const bg = background.getContext("2d");
  bg.imageSmoothingQuality = "high";
  drawSky(bg, W, H);
  let subject = null;

  if (photoBuffer) {
    let img = await loadImage(photoBuffer).catch(() => {
      throw new Error("Foto tidak valid.");
    });
    if (!img.width || !img.height || img.width * img.height > 25000000) throw new Error("Dimensi gambar tidak valid.");
    subject = createCanvas(W, H);
    const pen = subject.getContext("2d");
    pen.imageSmoothingQuality = "high";

    if (hasAlpha(img)) {
      const box = alphaBox(img);
      if (!box) subject = null;
      else drawRearranged(pen, W, H, img, box);
    } else {
      const k = Math.min(1, 1920 / Math.max(img.width, img.height));
      const small = createCanvas(Math.round(img.width * k), Math.round(img.height * k));
      small.getContext("2d").drawImage(img, 0, 0, small.width, small.height);
      const input = await small.encode("jpeg", 92);
      img = await loadImage(input);
      const cut = await loadImage(await cutoutStrict(input));
      const box = alphaBox(cut);
      drawCover(bg, img, W, H);
      if (!box) subject = null;
      else {
        const spot = placement(img.width, img.height, box, W, H);
        if (spot.fits) {
          if (spot.dy <= 0) bg.drawImage(img, spot.dx, spot.dy, spot.w, spot.h);
          else {
            const strip = createCanvas(24, 3);
            strip.getContext("2d").drawImage(img, 0, 0, img.width, Math.max(2, img.height * 0.015), 0, 0, 24, 3);
            bg.drawImage(strip, spot.dx, 0, spot.w, spot.dy + H * 0.08);
            const layer = createCanvas(W, H);
            const lc = layer.getContext("2d");
            lc.drawImage(img, spot.dx, spot.dy, spot.w, spot.h);
            const fade = lc.createLinearGradient(0, spot.dy, 0, spot.dy + H * 0.07);
            fade.addColorStop(0, black(0));
            fade.addColorStop(1, black(1));
            lc.globalCompositeOperation = "destination-in";
            lc.fillStyle = fade;
            lc.fillRect(0, 0, W, H);
            bg.drawImage(layer, 0, 0);
          }
          pen.drawImage(cut, spot.dx, spot.dy, spot.w, spot.h);
        } else {
          const blur = createCanvas(54, 96);
          drawCover(blur.getContext("2d"), img, 54, 96);
          bg.drawImage(blur, -W * 0.03, -H * 0.03, W * 1.06, H * 1.06);
          drawRearranged(pen, W, H, cut, box);
        }
      }
    }
    if (subject) cleanEdge(subject);
  }

  return { background, subject, look: readScene(background) };
}

function insideQuad(quad, x, y) {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const [ax, ay] = quad[i];
    const [bx, by] = quad[(i + 1) % 4];
    const c = (bx - ax) * (y - ay) - (by - ay) * (x - ax);
    if (c === 0) continue;
    if (sign && Math.sign(c) !== sign) return false;
    sign = Math.sign(c);
  }
  return true;
}

function makeScene({ W, H, tracks, widgetTrack, background, subject, mask, moving = false, look, average = null, clip = null, energy = null }) {
  const S = W / REF_W;
  const block = { x0: (WIDGET.x - 6) * S, x1: (WIDGET.x + WW + 6) * S, y0: (WIDGET.y - 6) * S, y1: (WIDGET.y + WH + 6) * S };
  const order = ORDER[tracks.length];
  const cards = tracks.map((track, i) => {
    const slot = order[i];
    const def = CARDS[slot];
    const quad = def.quad.map(([x, y]) => [x * S, y * S]);
    const card = { slot, th: def.th, track, quad, m: squareToQuad(quad), enter: def.enter, seam: null, guard: [], block };
    card.cx = quad.reduce((s, p) => s + p[0], 0) / 4;
    card.cy = quad.reduce((s, p) => s + p[1], 0) / 4;
    const pts = [];
    const corners = [
      [CORNER, CORNER, Math.PI, 1.5 * Math.PI],
      [TW - CORNER, CORNER, 1.5 * Math.PI, 2 * Math.PI],
      [TW - CORNER, card.th - CORNER, 0, 0.5 * Math.PI],
      [CORNER, card.th - CORNER, 0.5 * Math.PI, Math.PI],
    ];
    for (const [cx, cy, a0, a1] of corners) {
      for (let k = 0; k <= 6; k++) {
        const a = a0 + ((a1 - a0) * k) / 6;
        pts.push(projectCard(card, cx + Math.cos(a) * CORNER, cy + Math.sin(a) * CORNER));
      }
    }
    card.outline = pts;
    card.rad = Math.max(...quad.map(([x, y]) => Math.hypot(x - card.cx, y - card.cy)));
    card.lineW = slot === 0 ? safeWidth(card, 36, 704, 480, 1, block) : 0;
    return card;
  });

  const scene = { W, H, S, background, subject, cards, widgetTrack, moving, look, energy, pulse: null, shadow: null, fx: makeFx() };

  const paint = (first) => {
    shadeBackground(background, look);
    if (first) look.env = makeMap(background, 72, 128, 7, 3);
    if (!subject) return;
    harmonizeSubject(subject, look);

    const k = W / 1080;
    const f = Math.max(3, Math.round(7 * k));
    const band = createCanvas(W, H);
    const bc = band.getContext("2d");
    bc.imageSmoothingQuality = "high";
    bc.drawImage(subject, 0, 0);
    bc.globalCompositeOperation = "destination-out";
    bc.drawImage(subject, 0, 0, W, H, 0, 0, Math.max(2, Math.round(W / f)), Math.max(2, Math.round(H / f)));
    const shrinkBand = createCanvas(Math.max(2, Math.round(W / f)), Math.max(2, Math.round(H / f)));
    shrinkBand.getContext("2d").drawImage(subject, 0, 0, shrinkBand.width, shrinkBand.height);
    bc.globalCompositeOperation = "source-over";
    bc.drawImage(subject, 0, 0);
    bc.globalCompositeOperation = "destination-out";
    bc.drawImage(shrinkBand, 0, 0, W, H);

    const glow = createCanvas(Math.round(W / 16), Math.round(H / 16));
    const gc = glow.getContext("2d");
    gc.lineJoin = "round";
    gc.lineWidth = 2.4;
    for (const card of cards) {
      const col = mixRgb(card.track.accent, [255, 255, 255], 0.16);
      gc.fillStyle = rgba(col, 1);
      gc.strokeStyle = rgba(col, 0.55);
      gc.beginPath();
      card.outline.forEach(([x, y], i) => (i ? gc.lineTo(x / 16, y / 16) : gc.moveTo(x / 16, y / 16)));
      gc.closePath();
      gc.fill();
      gc.stroke();
    }
    const rim = createCanvas(W, H);
    const rc = rim.getContext("2d");
    rc.imageSmoothingQuality = "high";
    rc.drawImage(glow, 0, 0, W, H);
    rc.globalCompositeOperation = "destination-in";
    rc.drawImage(band, 0, 0);

    const sc = subject.getContext("2d");
    sc.save();
    sc.globalCompositeOperation = "screen";
    sc.globalAlpha = mix(0.54, 0.96, clamp(look.night * 0.8 + look.neon * 0.35)) * (1 - look.highKey * 0.25) * 0.55;
    sc.drawImage(rim, 0, 0);
    sc.restore();
    scene.pulse = rim;

    const sh = createCanvas(Math.max(2, Math.round(W / 10)), Math.max(2, Math.round(H / 10)));
    const sx = sh.getContext("2d");
    sx.drawImage(subject, 0, 0, sh.width, sh.height);
    sx.globalCompositeOperation = "source-in";
    sx.fillStyle = rgba(mixRgb(look.dark, [0, 0, 0], 0.62), mix(0.32, 0.46, clamp(look.exposure)));
    sx.fillRect(0, 0, sh.width, sh.height);
    scene.shadow = sh;
  };
  paint(true);
  if (clip) clip.after = () => paint(false);

  let source = average;
  if (!source) {
    source = createCanvas(W, H);
    const sc = source.getContext("2d");
    sc.drawImage(background, 0, 0);
    if (subject) sc.drawImage(subject, 0, 0);
  }
  const backdrop = makeMap(source, 54, 96, 2, 3);
  for (const card of cards) {
    const warped = warpQuad(cardTexture(card, card.block), card.quad, glassShader(look, backdrop, card, W, H, S));
    const pad = Math.round(100 * S);
    const padded = createCanvas(warped.canvas.width + pad * 2, warped.canvas.height + pad * 2);
    padded.getContext("2d").drawImage(warped.canvas, pad, pad);
    const sprite = createCanvas(padded.width, padded.height);
    const c = sprite.getContext("2d");
    const shadow = mixRgb(look.dark, [0, 0, 0], 0.55);
    const weight = mix(0.8, 1.1, clamp(look.exposure));
    for (const [alpha, blur, dist] of [[0.3, 46, 26], [0.26, 12, 5]]) {
      c.save();
      c.shadowColor = rgba(shadow, clamp(alpha * weight, 0.1, 0.5));
      c.shadowBlur = blur * S;
      c.shadowOffsetX = -look.lx * dist * S;
      c.shadowOffsetY = -look.ly * dist * S;
      c.drawImage(padded, 0, 0);
      c.restore();
    }
    c.drawImage(warped.canvas, pad, pad);
    card.sprite = sprite;
    card.sx = warped.x - pad;
    card.sy = warped.y - pad;
  }

  if (mask) {
    const alpha = mask.getContext("2d").getImageData(0, 0, W, H).data;
    const solid = (x, y) => x >= 0 && x < W && y >= 0 && y < H && alpha[(Math.floor(y) * W + Math.floor(x)) * 4 + 3] > 60;
    const left = (WIDGET.x + 3) * S;
    const right = (WIDGET.x + WW - 3) * S;
    for (const card of cards) {
      if (card.slot < 2) continue;
      const middle = (WIDGET.y + WH / 2) * S;
      let best = middle;
      let bestScore = Infinity;
      for (let off = 0; off <= WH / 2 - 10; off += 6) {
        for (const y of [middle + off * S, middle - off * S]) {
          let n = 0;
          for (let x = 0; x < W; x += 3) {
            if (x > left && x < right) continue;
            if (insideQuad(card.quad, x, y) && solid(x, y)) n++;
          }
          const score = n + off * 0.05;
          if (score < bestScore) {
            bestScore = score;
            best = y;
          }
        }
      }
      card.seam = best;
    }
  }
  return scene;
}

function renderSceneFrame(ctx, scene, t, duration) {
  const { W, H, S, background, subject, cards, widgetTrack, moving, look } = scene;
  const frame = t === null ? 0 : Math.round(t * FPS);
  const e = t !== null && scene.energy ? scene.energy[Math.min(scene.energy.length - 1, frame)] : null;
  const zoom = t === null || moving ? 1 : 1 + 0.022 * easeInOutSine(t / duration);

  ctx.save();
  ctx.translate(W / 2, H * 0.52);
  ctx.scale(zoom, zoom);
  ctx.translate(-W / 2, -H * 0.52);
  ctx.drawImage(background, 0, 0);

  // Card spill
  const baseSpill = mix(0.06, 0.28, clamp(look.night * 0.85 + look.neon * 0.35)) * (1 - look.outdoorSky * 0.45);
  const str = baseSpill * (1 + (e || 0) * 0.55);
  if (str > 0.02) {
    ctx.save();
    ctx.globalCompositeOperation = "screen";
    for (const card of cards) {
      let col = mixRgb(card.track.accent, look.tint, 0.18);
      if (look.mono > 0.6) {
        const l = lumaOf(...col);
        col = mixRgb(col, [l, l, l], look.mono * 0.78);
      }
      const rg = ctx.createRadialGradient(card.cx, card.cy, card.rad * 0.2, card.cx, card.cy, card.rad * (1.55 + (e || 0) * 0.14));
      rg.addColorStop(0, rgba(col, str));
      rg.addColorStop(0.48, rgba(col, str * 0.38));
      rg.addColorStop(1, rgba(col, 0));
      ctx.fillStyle = rg;
      ctx.fillRect(0, 0, W, H);
    }
    ctx.restore();
  }

  const placeCard = (card) => {
    if (t === null) return;
    const k = easeOutQuart(t / 0.9);
    const ph = card.slot * 1.7;
    const dx = (Math.cos(t * 0.9 + ph) * 2 + card.enter[0] * (1 - k)) * S;
    const dy = (Math.sin(t * 1.25 + ph) * 3.5 + card.enter[1] * (1 - k)) * S;
    ctx.translate(card.cx + dx, card.cy + dy);
    ctx.rotate(Math.sin(t * 0.8 + ph) * 0.005);
    ctx.translate(-card.cx, -card.cy);
  };

  const drawLive = (card) => {
    const { slot, track } = card;
    const cur = Math.min(track.total - 1, track.start + (t || 0));
    const p = clamp(cur / track.total, 0.04, 0.98);
    const left = track.total - Math.floor(cur);
    const label = (text, x, y, size, alpha, align = "left") =>
      onCard(ctx, card, x, y, () => {
        ctx.font = fontCss(size);
        ctx.textAlign = align;
        ctx.textBaseline = "alphabetic";
        ctx.fillStyle = white(alpha);
        ctx.fillText(text, 0, 0);
      });
    const progress = (x, y, w, h, color) => {
      const r = h / 2;
      const end = x + Math.max(h, w * p);
      ctx.beginPath();
      for (let k = 0; k <= 16; k++) {
        const right = k > 8;
        const a = Math.PI / 2 + ((right ? k - 9 : k) / (right ? 7 : 8)) * Math.PI + (right ? Math.PI : 0);
        ctx.lineTo(...projectCard(card, (right ? end - r : x + r) + Math.cos(a) * r, y + r + Math.sin(a) * r));
      }
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();
    };
    if (slot === 0) {
      progress(38, 744, 524, 9, white(0.95));
      label(timeDot(cur), 40, 786, 26, 0.45);
      label(`-${timeDot(left)}`, 560, 786, 22, 0.3, "right");
      if (card.lineW >= 40) {
        const text = track.album ? `${track.artist} — ${track.album}` : track.artist;
        const strip = createCanvas(Math.round(card.lineW), 52);
        const c = strip.getContext("2d");
        c.font = fontCss(36);
        c.fillStyle = white(0.8);
        const tw = c.measureText(text).width;
        if (tw <= card.lineW) c.fillText(text, 0, 38);
        else if (t === null) c.fillText(ellipsize(c, text, card.lineW), 0, 38);
        else {
          const gap = 70;
          const shift = (Math.max(0, t - 1.2) * 55) % (tw + gap);
          c.fillText(text, -shift, 38);
          c.fillText(text, tw + gap - shift, 38);
        }
        const quad = [
          [36, 666],
          [36 + strip.width, 666],
          [36 + strip.width, 718],
          [36, 718],
        ].map(([x, y]) => projectCard(card, x, y));
        const line = warpQuad(strip, quad);
        ctx.drawImage(line.canvas, line.x, line.y);
      }
    } else if (slot === 1) {
      onCard(ctx, card, 522, 590, () => equalizerV2(ctx, 0, 0, 30, t, white(0.6), e));
      progress(40, 693, 520, 11, white(0.45));
      label(timeDot(cur), 40, 745, 24, 0.7);
      label(`-${timeDot(left)}`, 558, 745, 30, 0.9, "right");
    } else if (slot === 2) {
      progress(104, 743, 456, 14, white(0.92));
      label(timeDot(cur), 26, 778, 30, 0.75);
    } else {
      progress(40, 700, 520, 11, white(0.85));
      label(`-${timeDot(left)}`, 558, 748, 34, 0.95, "right");
    }
  };

  const drawCard = (card, fromY = null, guard = false) => {
    ctx.save();
    if (fromY !== null) {
      ctx.beginPath();
      ctx.rect(-W, fromY, W * 3, H * 2);
      ctx.clip();
    }
    placeCard(card);
    if (guard) {
      ctx.beginPath();
      for (const [gx, gy, gw, gh] of card.guard) {
        [
          [gx, gy],
          [gx + gw, gy],
          [gx + gw, gy + gh],
          [gx, gy + gh],
        ].forEach(([u, v], i) => {
          const [px, py] = projectCard(card, u, v);
          if (i) ctx.lineTo(px, py);
          else ctx.moveTo(px, py);
        });
        ctx.closePath();
      }
      ctx.clip();
    }
    if (t !== null && (guard || card.seam === null)) ctx.globalAlpha = clamp(t / 0.35);
    ctx.drawImage(card.sprite, card.sx, card.sy);
    if (!guard) {
      const lightPow = clamp(lumaOf(...look.light) / 255, 0.38, 1);
      const pos = t === null ? 0.05 : ((t / 7 + card.slot * 0.23) % 1) * 2.8 - 1.4;
      const R = card.rad;
      const a = 0.09 * lightPow * (1 + (e || 0) * 0.6) * (t === null ? 1 : clamp(t / 0.6));
      const g = ctx.createLinearGradient(
        card.cx + look.lx * R * (pos - 0.38),
        card.cy + look.ly * R * (pos - 0.38),
        card.cx + look.lx * R * (pos + 0.38),
        card.cy + look.ly * R * (pos + 0.38)
      );
      g.addColorStop(0, rgba(look.tint, 0));
      g.addColorStop(0.5, rgba(look.tint, a));
      g.addColorStop(1, rgba(look.tint, 0));
      ctx.save();
      ctx.beginPath();
      card.outline.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.closePath();
      ctx.clip();
      ctx.globalCompositeOperation = "screen";
      ctx.fillStyle = g;
      ctx.fillRect(card.cx - R, card.cy - R, R * 2, R * 2);
      ctx.restore();
    }
    drawLive(card);
    ctx.restore();
  };

  cards.forEach((c) => drawCard(c));
  if (subject) {
    for (const card of cards) {
      ctx.save();
      placeCard(card);
      ctx.beginPath();
      card.outline.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.closePath();
      ctx.clip();
      ctx.imageSmoothingQuality = "high";
      ctx.globalAlpha = 0.78;
      ctx.drawImage(scene.shadow, -look.lx * 38 * S, -look.ly * 38 * S, W, H);
      ctx.globalAlpha = 0.52;
      ctx.drawImage(scene.shadow, -look.lx * 12 * S, -look.ly * 12 * S, W, H);
      ctx.restore();
    }
    ctx.drawImage(subject, 0, 0);
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    ctx.globalAlpha = t === null ? 0.3 : 0.12 + 0.6 * (e === null ? 0.4 : e);
    ctx.drawImage(scene.pulse, 0, 0);
    ctx.restore();
    cards.filter((c) => c.seam !== null).forEach((c) => drawCard(c, c.seam));
    cards.forEach((c) => drawCard(c, null, true));
  }

  // Central floating widget
  const cur = Math.min(widgetTrack.total - 1, widgetTrack.start + (t || 0));
  const p = clamp(cur / widgetTrack.total, 0.04, 0.98);
  ctx.save();
  ctx.translate(WIDGET.x * S, WIDGET.y * S);
  ctx.scale(S * WIDGET.s, S * WIDGET.s);
  ctx.save();
  ctx.shadowColor = black(0.35);
  ctx.shadowBlur = 24 * S;
  ctx.shadowOffsetY = 8 * S;
  const wg = ctx.createLinearGradient(0, 0, WW, WH);
  wg.addColorStop(0, "#a9a9aa");
  wg.addColorStop(0.45, "#bcbcbd");
  wg.addColorStop(1, "#a6a6a7");
  ctx.fillStyle = wg;
  roundRect(ctx, 0, 0, WW, WH, 5);
  ctx.fill();
  ctx.restore();
  drawArt(ctx, widgetTrack, 7, 12, 52, 52, 7);
  fitText(ctx, widgetTrack.title, 71, 35, 232, 15, true, "#0d0d0f");
  fitText(ctx, widgetTrack.artist, 71, 54, 232, 14, false, "#565659");
  equalizerV2(ctx, 326, 34, 14, t, "#454548", e);
  ctx.textBaseline = "alphabetic";
  ctx.font = fontCss(10);
  ctx.fillStyle = "#4a4a4d";
  ctx.textAlign = "left";
  ctx.fillText(timeColon(cur), 11, 87);
  ctx.textAlign = "right";
  ctx.fillText(`-${timeColon(widgetTrack.total - Math.floor(cur))}`, 347, 87);
  bar(ctx, 46, 81, 260, 6, "#858588");
  bar(ctx, 46, 81, 260 * p, 6, "#38383b");
  skipIcon(ctx, 101, 122, 14, -1, "#0b0b0c");
  pauseIcon(ctx, 178, 122, 29, "#0b0b0c");
  skipIcon(ctx, 255, 122, 14, 1, "#0b0b0c");
  airplayIcon(ctx, 331, 121, 12, "#48484b");
  ctx.restore();

  ctx.restore();
  finishPostFrame(ctx, scene, frame, e, true, "high");
}

export async function renderMode2Widget({ queries, photoBuffer, videoBuffer, output = "video", duration = 10, audioIdx = 0, originalAudio = false, onProgress }) {
  await loadInterFonts();
  const list = queries.slice(0, 5);
  const tracks = (await Promise.all(list.map((q) => lookupTrack(q)))).map(prepareTrack);
  const effectiveAudioIdx = audioIdx !== null && audioIdx < tracks.length ? audioIdx : tracks.length >= 5 ? 4 : 0;

  const tmpDir = path.join(DATA_PATHS.tmpDir, `pm2-${crypto.randomUUID()}`);
  await fs.mkdir(tmpDir, { recursive: true });

  try {
    if (output === "image") {
      let photo = photoBuffer;
      if (videoBuffer && !photo) {
        const input = path.join(tmpDir, "in.bin");
        const first = path.join(tmpDir, "first.jpg");
        await fs.writeFile(input, videoBuffer);
        await runFfmpeg(["-y", "-loglevel", "error", "-i", input, "-frames:v", "1", "-q:v", "2", first]);
        photo = await fs.readFile(first);
      }
      const layers = await preparePhotoV2(STATIC_W, STATIC_H, photo);
      const scene = makeScene({
        W: STATIC_W,
        H: STATIC_H,
        tracks: tracks.slice(0, 4),
        widgetTrack: tracks[4] || tracks[0],
        ...layers,
        mask: layers.subject,
      });
      const canvas = createCanvas(STATIC_W, STATIC_H);
      const ctx = canvas.getContext("2d");
      ctx.imageSmoothingQuality = "high";
      renderSceneFrame(ctx, scene, null, 0);
      return { kind: "image", buffer: await canvas.encode("jpeg", 94), tracks };
    }

    let frames = [];
    let inputPath = null;
    let inputHasAudio = false;
    let finalDur = duration;

    if (videoBuffer) {
      inputPath = path.join(tmpDir, "in.bin");
      await fs.writeFile(inputPath, videoBuffer);
      const info = await videoInfo(inputPath);
      inputHasAudio = info.hasAudio;
      if (info.seconds > 0) finalDur = Math.min(finalDur, Math.round(info.seconds * 10) / 10);
      await runFfmpeg([
        "-y", "-hide_banner", "-loglevel", "error", "-i", inputPath, "-t", String(finalDur),
        "-vf", `fps=${CUTOUT_FPS},scale=${VIDEO_W}:${VIDEO_H}:force_original_aspect_ratio=increase,crop=${VIDEO_W}:${VIDEO_H}`,
        "-q:v", "3", path.join(tmpDir, "f%04d.jpg"),
      ]);
      frames = (await fs.readdir(tmpDir)).filter((f) => /^f\d+\.jpg$/.test(f)).sort();
      if (!frames.length) throw new Error("Video tidak bisa dibaca.");
      finalDur = Math.min(finalDur, frames.length / CUTOUT_FPS);
    }

    const { audioPath, audioTrack } = await resolveVideoAudioPath({
      tmpDir,
      tracks,
      audioIdx: effectiveAudioIdx,
      originalAudio,
      inputPath,
      inputHasAudio,
    });

    const widgetTrack = tracks[4] || tracks[effectiveAudioIdx] || tracks[0];
    let clip = null;
    let layers;

    if (videoBuffer) {
      await onProgress?.(`⏳ Menghapus background ${frames.length} frame video...`);
      const indices = frames.map((_, i) => i);
      const masks = await cutVideoFrames(tmpDir, frames, indices, 3);
      let box = null;
      for (const file of masks) {
        const b = alphaBox(await loadImage(await fs.readFile(file)));
        if (b) box = box ? { x0: Math.min(box.x0, b.x0), y0: Math.min(box.y0, b.y0), x1: Math.max(box.x1, b.x1), y1: Math.max(box.y1, b.y1) } : b;
      }
      let spot = { dx: 0, dy: 0, w: VIDEO_W, h: VIDEO_H };
      if (box) {
        const wanted = placement(VIDEO_W, VIDEO_H, box, VIDEO_W, VIDEO_H);
        if (wanted.fits && wanted.dy <= 0) spot = wanted;
      }
      const union = createCanvas(VIDEO_W, VIDEO_H);
      const uc = union.getContext("2d");
      for (const file of masks) uc.drawImage(await loadImage(await fs.readFile(file)), spot.dx, spot.dy, spot.w, spot.h);

      const background = createCanvas(VIDEO_W, VIDEO_H);
      const subject = createCanvas(VIDEO_W, VIDEO_H);
      const bg = background.getContext("2d");
      const pen = subject.getContext("2d");
      clip = { background, subject, union, look: null, average: null, after: null };
      let shown = -1;
      clip.show = async (i) => {
        if (i === shown) return;
        shown = i;
        const frame = await loadImage(await fs.readFile(path.join(tmpDir, frames[i])));
        const mask = await loadImage(await fs.readFile(masks[i]));
        bg.drawImage(frame, spot.dx, spot.dy, spot.w, spot.h);
        pen.globalCompositeOperation = "source-over";
        pen.clearRect(0, 0, VIDEO_W, VIDEO_H);
        pen.drawImage(frame, spot.dx, spot.dy, spot.w, spot.h);
        pen.globalCompositeOperation = "destination-in";
        pen.drawImage(mask, spot.dx, spot.dy, spot.w, spot.h);
        cleanEdge(subject);
        if (clip.after) clip.after();
      };
      await clip.show(0);
      clip.look = readScene(background);

      const avg = createCanvas(135, 240);
      const ac = avg.getContext("2d");
      ac.imageSmoothingQuality = "high";
      const picks = [...new Set([0, 0.25, 0.5, 0.75, 0.97].map((f) => Math.floor(f * frames.length)))];
      for (let n = 0; n < picks.length; n++) {
        const img = await loadImage(await fs.readFile(path.join(tmpDir, frames[picks[n]])));
        ac.globalAlpha = 1 / (n + 1);
        ac.drawImage(img, (spot.dx * 135) / VIDEO_W, (spot.dy * 240) / VIDEO_H, (spot.w * 135) / VIDEO_W, (spot.h * 240) / VIDEO_H);
      }
      clip.average = avg;
      layers = clip;
    } else {
      layers = await preparePhotoV2(VIDEO_W, VIDEO_H, photoBuffer);
    }

    const energy = audioPath ? await audioEnergy(audioPath, finalDur, FPS).catch(() => null) : null;
    const scene = makeScene({
      W: VIDEO_W,
      H: VIDEO_H,
      tracks: tracks.slice(0, 4),
      widgetTrack,
      background: layers.background,
      subject: layers.subject,
      look: layers.look,
      average: clip ? clip.average : null,
      clip,
      energy,
      mask: clip ? clip.union : layers.subject,
      moving: Boolean(clip),
    });

    const canvas = createCanvas(VIDEO_W, VIDEO_H);
    const ctx = canvas.getContext("2d");
    ctx.imageSmoothingQuality = "high";

    const buffer = await pipeRawVideoToMp4({
      width: VIDEO_W,
      height: VIDEO_H,
      fps: FPS,
      duration: finalDur,
      audioPath,
      outPath: path.join(tmpDir, "out.mp4"),
      renderNextFrame: async (f) => {
        if (clip) await clip.show(Math.min(frames.length - 1, Math.floor((f * CUTOUT_FPS) / FPS)));
        renderSceneFrame(ctx, scene, f / FPS, finalDur);
        const data = ctx.getImageData(0, 0, VIDEO_W, VIDEO_H).data;
        return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
      },
    });

    return { kind: "video", buffer, tracks, audioTrack, duration: finalDur };
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

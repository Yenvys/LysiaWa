import { createCanvas, loadImage } from "@napi-rs/canvas";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import DATA_PATHS from "../../paths.js";
import {
  alphaBox,
  audioEnergy,
  clamp,
  cleanEdge,
  cutVideoFrames,
  cutoutStrict,
  drawArt,
  easeOutCubic,
  finishPostFrame,
  fitText,
  fontCss,
  harmonizeSubject,
  hasAlpha,
  loadInterFonts,
  lookupTrack,
  lumaOf,
  makeFx,
  makeMap,
  mix,
  mixRgb,
  noteGlyph,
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
  triangle,
  videoInfo,
  white,
} from "./shared.js";

const STATIC_W = 1080;
const STATIC_H = 1920;
const VIDEO_W = 720;
const VIDEO_H = 1280;
const FPS = 24;
const TW = 740;
const TH = 400;
const RAD = 38;
const BARS = 43;
const SPIN = 0.5;

const STYLES = [
  { kind: "spotify", neon: [52, 238, 136] },
  { kind: "spotify", neon: [255, 92, 164] },
  { kind: "apple", neon: [222, 230, 240] },
  { kind: "spotify", neon: [52, 238, 136] },
  { kind: "apple", neon: [255, 96, 152] },
  { kind: "spotify", neon: [70, 214, 255] },
  { kind: "apple", neon: [222, 230, 240] },
  { kind: "spotify", neon: [255, 92, 164] },
  { kind: "apple", neon: [255, 188, 92] },
];

function outlineUV(inset, lineN, arcN) {
  const r = RAD - inset;
  const x0 = inset;
  const y0 = inset;
  const x1 = TW - inset;
  const y1 = TH - inset;
  const pts = [];
  const line = (ax, ay, bx, by) => {
    for (let i = 0; i < lineN; i++) pts.push([ax + ((bx - ax) * i) / lineN, ay + ((by - ay) * i) / lineN]);
  };
  const arc = (cx, cy, a0) => {
    for (let i = 0; i <= arcN; i++) {
      const a = a0 + (Math.PI / 2) * (i / arcN);
      pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
    }
  };
  line(x0 + r, y0, x1 - r, y0);
  arc(x1 - r, y0 + r, -Math.PI / 2);
  arc(x1 - r, y1 - r, 0);
  line(x1 - r, y1, x0 + r, y1);
  arc(x0 + r, y1 - r, Math.PI / 2);
  arc(x0 + r, y0 + r, Math.PI);
  return pts;
}

const OUT = outlineUV(0, 14, 6);
const OUT_IN = outlineUV(8, 14, 6);
const OUT_SIM = outlineUV(0, 4, 3);
const ORB_UV = Array.from({ length: 18 }, (_, i) => [Math.cos((i / 18) * Math.PI * 2), Math.sin((i / 18) * Math.PI * 2)]);

function spotifyGlyph(g, cx, cy, r) {
  g.fillStyle = "#1ed760";
  g.beginPath();
  g.arc(cx, cy, r, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = "#07130c";
  g.lineCap = "round";
  for (const [k, w] of [[0.98, 0.17], [0.74, 0.15], [0.5, 0.13]]) {
    g.lineWidth = r * w;
    g.beginPath();
    g.arc(cx, cy + r * 0.78, r * k, Math.PI * 1.2, Math.PI * 1.8);
    g.stroke();
  }
}

function appleGlyph(g, x, y, s) {
  const grad = g.createLinearGradient(x, y, x, y + s);
  grad.addColorStop(0, "#ff6b87");
  grad.addColorStop(1, "#f9243f");
  g.fillStyle = grad;
  roundRect(g, x, y, s, s, s * 0.25);
  g.fill();
  g.fillStyle = white(1);
  noteGlyph(g, x + s * 0.5, y + s * 0.5, s * 0.5, true);
}

function cardBase(track, style) {
  const c = createCanvas(TW, TH);
  const g = c.getContext("2d");
  g.imageSmoothingQuality = "high";
  g.textBaseline = "alphabetic";
  g.textAlign = "left";
  if (style.kind === "spotify") {
    spotifyGlyph(g, 54, 56, 21);
    g.font = fontCss(28, true);
    g.fillStyle = white(0.96);
    g.fillText("Spotify", 86, 66);
    spotifyGlyph(g, TW - 58, 56, 27);
  } else {
    appleGlyph(g, 32, 36, 40);
    g.font = fontCss(28, true);
    g.fillStyle = white(0.96);
    g.fillText("Music", 82, 66);
    g.fillStyle = rgba(style.neon, 0.95);
    noteGlyph(g, TW - 58, 56, 30, true);
  }
  drawArt(g, track, 34, 106, 172, 172, 22);
  g.strokeStyle = white(0.24);
  g.lineWidth = 2;
  roundRect(g, 34, 106, 172, 172, 22);
  g.stroke();
  fitText(g, track.title, 232, 172, TW - 232 - 34, 46, true, white(0.98));
  fitText(g, track.artist, 232, 218, TW - 232 - 34, 32, false, white(0.72));
  g.fillStyle = white(0.96);
  triangle(g, 52, 338, 26, 30, 1);
  return c;
}

function waveShape(seedText) {
  let s = 2166136261;
  for (const ch of seedText) s = Math.imul(s ^ ch.charCodeAt(0), 16777619) >>> 0;
  const rnd = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
  const raw = [];
  let v = 0.55;
  for (let i = 0; i < BARS; i++) {
    v = clamp(v + (rnd() - 0.5) * 0.95, 0.1, 1);
    raw.push(v);
  }
  return raw.map((x, i) => 0.5 * x + 0.25 * (raw[Math.max(0, i - 1)] + raw[Math.min(BARS - 1, i + 1)]));
}

function projector(pose) {
  const { cx, cy, sc, yaw, roll, bulge, persp } = pose;
  const cyw = Math.cos(yaw);
  const syw = Math.sin(yaw);
  const cr = Math.cos(roll);
  const sr = Math.sin(roll);
  const wc = TW * sc;
  const D = persp * wc;
  return (u, v) => {
    const X = (u - TW / 2) * sc;
    const r = (2 * X) / wc;
    const zb = bulge * wc * (1 - r * r);
    const k = D / (D - (X * syw + zb * cyw));
    const x = (X * cyw - zb * syw) * k;
    const y = (v - TH / 2) * sc * k;
    return [cx + x * cr - y * sr, cy + x * sr + y * cr];
  };
}

const trace = (g, pts) => {
  g.beginPath();
  g.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]);
  g.closePath();
};

const boundsOf = (pts) => {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const [x, y] of pts) {
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  return { x0, y0, x1, y1 };
};

function layerFor(item, w, h) {
  let l = item.layer;
  if (!l || l.width < w || l.height < h) {
    l = item.layer = createCanvas(Math.ceil(w * 1.2) + 4, Math.ceil(h * 1.2) + 4);
    item.soft = [];
  }
  const g = l.getContext("2d");
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.globalAlpha = 1;
  g.globalCompositeOperation = "source-over";
  g.shadowBlur = 0;
  g.imageSmoothingQuality = "high";
  g.clearRect(0, 0, w + 2, h + 2);
  return g;
}

function poseAt(ring, item, t, e, grow = 1, spin = 0) {
  const phi = item.phi + ring.omega * t + spin;
  const s = Math.sin(phi);
  const c = Math.cos(phi);
  const k = ring.scale * grow * (1 + 0.016 * e);
  const pw = 1 + 0.26 * c;
  const py = 1 + 0.16 * c;
  return {
    cx: ring.cx + ring.Rx * k * s * (1 + 0.12 * c),
    cy: ring.cy + ring.Ry * k * c * py + item.lift * ring.rise * k + ring.bob * Math.sin(t * 1.35 + item.phase),
    sc: (ring.card * item.size * pw * grow) / TW,
    yaw: ring.yaw * s,
    roll: item.roll0 + 0.025 * Math.sin(t * 0.8 + item.phase),
    bulge: 0.17 * c,
    persp: 2.4,
    c,
    s,
    phi,
  };
}

function segDist(p, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l = dx * dx + dy * dy;
  const k = l ? clamp(((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l) : 0;
  return Math.hypot(p[0] - a[0] - k * dx, p[1] - a[1] - k * dy);
}

function segCross(a, b, c, d) {
  const side = (p, q, r) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  return side(a, b, c) !== side(a, b, d) && side(c, d, a) !== side(c, d, b);
}

function insidePoly(pt, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > pt[1] !== yj > pt[1] && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function polyGap(A, B) {
  let best = Infinity;
  for (let i = 0; i < A.length; i++) {
    const a0 = A[i];
    const a1 = A[(i + 1) % A.length];
    for (let j = 0; j < B.length; j++) {
      const b0 = B[j];
      const b1 = B[(j + 1) % B.length];
      if (segCross(a0, a1, b0, b1)) return 0;
      best = Math.min(best, segDist(b0, a0, a1), segDist(a0, b0, b1));
    }
  }
  if (insidePoly(A[0], B) || insidePoly(B[0], A)) return 0;
  return best;
}

function fitRing(items, W, H, box) {
  const cx = box ? clamp(mix(((box.x0 + box.x1) / 2) * W, W / 2, 0.55), W * 0.42, W * 0.58) : W / 2;
  const top = box ? box.y0 * H : H * 0.18;
  const height = box ? (box.y1 - box.y0) * H : H * 0.7;
  const cy = clamp(top + height * 0.42, H * 0.4, H * 0.52);
  const margin = W * 0.02;
  const need = W * 0.015 + H * 0.008;
  const make = (Ry, rise, card) => ({
    cx,
    cy,
    Ry,
    rise,
    card,
    Rx: clamp(Math.min(cx, W - cx) - margin - card * 0.62, W * 0.12, W * 0.42),
    omega: SPIN,
    scale: 1,
    bob: H * 0.004,
    yaw: 0.55,
  });
  const gapOf = (ring) => {
    const steps = 180;
    const period = (Math.PI * 2) / ring.omega;
    let best = Infinity;
    let worst = 0;
    for (let k = 0; k < steps; k++) {
      const t = (k / steps) * period;
      const polys = items.map((it) => {
        const pose = poseAt(ring, it, t, 0);
        if (it.kind === "orb") {
          const r = pose.sc * TW * 0.5;
          return ORB_UV.map(([x, y]) => [pose.cx + x * r, pose.cy + y * r]);
        }
        const P = projector(pose);
        return OUT_SIM.map(([u, v]) => P(u, v));
      });
      const boxes = polys.map(boundsOf);
      for (let i = 0; i < boxes.length; i++) {
        const a = boxes[i];
        worst = Math.max(worst, margin - a.x0, a.x1 - (W - margin), margin - a.y0, a.y1 - (H - margin));
        for (let j = i + 1; j < boxes.length; j++) {
          const b = boxes[j];
          const dx = Math.max(b.x0 - a.x1, a.x0 - b.x1, 0);
          const dy = Math.max(b.y0 - a.y1, a.y0 - b.y1, 0);
          if (Math.hypot(dx, dy) > best) continue;
          best = Math.min(best, polyGap(polys[i], polys[j]));
        }
      }
    }
    return worst > 0 ? -1 - worst : best;
  };
  let best = null;
  let fallback = null;
  for (const k of [0.27, 0.23, 0.19]) {
    for (const r of [0.02, 0.05, 0.08]) {
      let lo = W * 0.1;
      let hi = W * 0.4;
      const first = make(H * k, H * r, lo);
      const g0 = gapOf(first);
      if (!fallback || g0 > fallback.gap) fallback = { ring: first, gap: g0 };
      if (g0 < need) continue;
      for (let i = 0; i < 7; i++) {
        const mid = (lo + hi) / 2;
        if (gapOf(make(H * k, H * r, mid)) >= need) lo = mid;
        else hi = mid;
      }
      if (!best || lo > best.card * 1.02) best = make(H * k, H * r, lo);
    }
  }
  return best || fallback.ring;
}

function drawNight(ctx, W, H) {
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, "#04060f");
  g.addColorStop(0.45, "#0a1230");
  g.addColorStop(0.78, "#141a34");
  g.addColorStop(1, "#0a0d18");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  const cols = [[255, 196, 96], [255, 92, 164], [90, 210, 255], [255, 232, 170]];
  for (let i = 0; i < 38; i++) {
    const x = (((i * 197) % 100) / 100) * W;
    const y = (0.16 + ((i * 89) % 50) / 100) * H;
    const r = (0.012 + ((i * 53) % 7) / 100) * W;
    const c = ctx.createRadialGradient(x, y, 0, x, y, r);
    c.addColorStop(0, rgba(cols[i % 4], 0.8));
    c.addColorStop(1, rgba(cols[i % 4], 0));
    ctx.fillStyle = c;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  const floor = ctx.createLinearGradient(0, H * 0.72, 0, H);
  floor.addColorStop(0, "rgba(10,14,28,0)");
  floor.addColorStop(1, "rgba(6,8,16,0.85)");
  ctx.fillStyle = floor;
  ctx.fillRect(0, H * 0.72, W, H * 0.28);
}

async function preparePhotoV4(W, H, photoBuffer) {
  const background = createCanvas(W, H);
  const bg = background.getContext("2d");
  bg.imageSmoothingQuality = "high";
  if (!photoBuffer) {
    drawNight(bg, W, H);
    return { background, subject: null, box: null, look: readScene(background) };
  }
  let img = await loadImage(photoBuffer).catch(() => {
    throw new Error("Foto tidak valid.");
  });
  if (!img.width || !img.height || img.width * img.height > 25000000) throw new Error("Dimensi gambar tidak valid.");
  const subject = createCanvas(W, H);
  const pen = subject.getContext("2d");
  pen.imageSmoothingQuality = "high";

  if (hasAlpha(img)) {
    const box = alphaBox(img);
    drawNight(bg, W, H);
    if (!box) return { background, subject: null, box: null, look: readScene(background) };
    const sw = (box.x1 - box.x0) * img.width;
    const sh = (box.y1 - box.y0) * img.height;
    const k = Math.min((W * 0.6) / sw, (H * 0.72) / sh);
    pen.drawImage(img, box.x0 * img.width, box.y0 * img.height, sw, sh, W / 2 - (sw * k) / 2, H * 0.9 - sh * k, sw * k, sh * k);
  } else {
    const k0 = Math.min(1, 1920 / Math.max(img.width, img.height));
    const small = createCanvas(Math.round(img.width * k0), Math.round(img.height * k0));
    small.getContext("2d").drawImage(img, 0, 0, small.width, small.height);
    const input = await small.encode("jpeg", 92);
    img = await loadImage(input);
    const cut = await loadImage(await cutoutStrict(input));
    const box = alphaBox(cut);
    let k = Math.max(W / img.width, H / img.height);
    let ox = (W - img.width * k) / 2;
    let oy = (H - img.height * k) / 2;
    if (box) {
      const ph = (box.y1 - box.y0) * img.height * k;
      if (ph < H * 0.55) k *= Math.min(1.6, (H * 0.55) / ph);
      ox = clamp(W / 2 - ((box.x0 + box.x1) / 2) * img.width * k, W - img.width * k, 0);
      oy = clamp(H * 0.52 - ((box.y0 + box.y1) / 2) * img.height * k, H - img.height * k, 0);
    }
    bg.drawImage(img, ox, oy, img.width * k, img.height * k);
    if (!box) return { background, subject: null, box: null, look: readScene(background) };
    pen.drawImage(cut, ox, oy, img.width * k, img.height * k);
  }
  cleanEdge(subject);
  return { background, subject, box: alphaBox(subject), look: readScene(background) };
}

function buildScene({ W, H, tracks, background, subject, box, look, energy = null, clip = null }) {
  const items = tracks.map((track, i) => {
    const style = STYLES[i % STYLES.length];
    const tex = createCanvas(TW, TH);
    return {
      kind: "card",
      track,
      style,
      base: cardBase(track, style),
      tex,
      ctx: tex.getContext("2d"),
      wave: waveShape(`${track.title}${track.artist}`),
      head0: 0.3 + ((i * 37) % 40) / 100,
      roll0: (i % 2 ? 1 : -1) * (0.025 + ((i * 13) % 5) * 0.011),
      phase: i * 1.9,
      size: 1,
    };
  });
  items.splice(Math.min(items.length, Math.round((items.length + 1) / 4)), 0, {
    kind: "orb",
    style: STYLES[2],
    phase: 4.2,
    roll0: 0,
    size: 0.4,
  });
  const n = items.length;
  items.forEach((it, i) => {
    it.slot = i;
    it.lift = it.kind === "orb" ? 0 : i % 2 ? 1 : -1;
    it.phi = Math.PI / n + (Math.PI * 2 * i) / n;
  });

  const ring = fitRing(items, W, H, box);
  for (const it of items) it.neon = mixRgb(it.style.neon, look.accent, 0.1);
  const glow = mix(0.62, 1, clamp(look.night * 0.8 + look.neon * 0.4 + (1 - look.exposure) * 0.3));
  const region = box
    ? { x: Math.floor(clamp(box.x0 - 0.03) * W), y: Math.floor(clamp(box.y0 - 0.03) * H), w: 0, h: 0 }
    : { x: 0, y: 0, w: W, h: H };
  if (box) {
    region.w = Math.min(W - region.x, Math.ceil((clamp(box.x1 + 0.03) - clamp(box.x0 - 0.03)) * W));
    region.h = Math.min(H - region.y, Math.ceil((clamp(box.y1 + 0.03) - clamp(box.y0 - 0.03)) * H));
  }

  const scene = { W, H, S: W / 1080, items, ring, background, subject, look, energy, glow, region, fx: makeFx(), lit: null };
  scene.paint = (first) => {
    shadeBackground(background, look);
    if (first) look.env = makeMap(background, 72, 128, 7, 3);
    if (subject) harmonizeSubject(subject, look);
    scene.tick = (scene.tick || 0) + 1;
    if (first || scene.tick % 3 === 0) {
      scene.gs ??= [createCanvas(40, 71), createCanvas(40, 71)];
      const [a, b] = scene.gs;
      const ga = a.getContext("2d");
      const gb = b.getContext("2d");
      ga.imageSmoothingQuality = "high";
      gb.imageSmoothingQuality = "high";
      ga.clearRect(0, 0, 40, 71);
      gb.clearRect(0, 0, 40, 71);
      ga.drawImage(background, 0, 0, 40, 71);
      gb.drawImage(background, 0, 0, 40, 71);
      if (subject) gb.drawImage(subject, 0, 0, 40, 71);
      scene.glassBack = a;
      scene.glassAll = b;
      scene.map = makeMap(b, 40, 71, 1, 2);
    }
  };
  scene.paint(true);
  if (clip) clip.after = () => scene.paint(false);
  return scene;
}

function paintCardItem(scene, item, pose, t, e, front) {
  const { W, H, look } = scene;
  const P = projector(pose);
  const pts = OUT.map(([u, v]) => P(u, v));
  const inner = OUT_IN.map(([u, v]) => P(u, v));
  const b = boundsOf(pts);
  const pad = Math.ceil(pose.sc * 100 + 8);
  const lx = Math.floor(b.x0 - pad);
  const ly = Math.floor(b.y0 - pad);
  const lw = Math.ceil(b.x1 - b.x0 + pad * 2);
  const lh = Math.ceil(b.y1 - b.y0 + pad * 2);
  const g = layerFor(item, lw, lh);
  g.translate(-lx, -ly);

  const tmp = [0, 0, 0];
  sampleMap(scene.map, clamp(pose.cx / W), clamp(pose.cy / H), tmp);
  const back = lumaOf(tmp[0], tmp[1], tmp[2]);
  const dark = mixRgb(look.dark, [0, 0, 0], 0.55);
  const neon = item.neon;
  const a0 = clamp(0.34 + 0.3 * (back / 255), 0.38, 0.7);
  const tl = P(0, 0);
  const br = P(TW, TH);

  g.save();
  trace(g, pts);
  g.clip();
  g.globalAlpha = 0.96;
  g.drawImage(front ? scene.glassAll : scene.glassBack, 0, 0, W, H);
  g.globalAlpha = 1;
  const body = g.createLinearGradient(tl[0], tl[1], br[0], br[1]);
  body.addColorStop(0, rgba(mixRgb(dark, neon, 0.42), a0));
  body.addColorStop(1, rgba(mixRgb(dark, neon, 0.16), Math.min(0.9, a0 + 0.1)));
  g.fillStyle = body;
  g.fillRect(b.x0 - 2, b.y0 - 2, b.x1 - b.x0 + 4, b.y1 - b.y0 + 4);
  const spec = g.createRadialGradient(tl[0], tl[1], 0, tl[0], tl[1], pose.sc * TW * 0.9);
  spec.addColorStop(0, white(0.17));
  spec.addColorStop(1, white(0));
  g.fillStyle = spec;
  g.fillRect(b.x0 - 2, b.y0 - 2, b.x1 - b.x0 + 4, b.y1 - b.y0 + 4);
  if (t !== null) {
    const pos = ((t * 0.16 + item.phase * 0.13) % 1.4) - 0.2;
    const sheen = g.createLinearGradient(tl[0], tl[1], br[0], br[1]);
    sheen.addColorStop(clamp(pos - 0.14), rgba(look.light, 0));
    sheen.addColorStop(clamp(pos), rgba(look.light, 0.15));
    sheen.addColorStop(clamp(pos + 0.14), rgba(look.light, 0));
    g.fillStyle = sheen;
    g.fillRect(b.x0 - 2, b.y0 - 2, b.x1 - b.x0 + 4, b.y1 - b.y0 + 4);
  }
  g.restore();

  // Waveform texture
  const tg = item.ctx;
  tg.clearRect(0, 0, TW, TH);
  tg.drawImage(item.base, 0, 0);
  const head = t === null ? item.head0 : (item.head0 + t * 0.11) % 1;
  const x0 = 98;
  const pitch = (TW - 34 - x0) / BARS;
  const bw = pitch * 0.58;
  for (let i = 0; i < BARS; i++) {
    const d = i / (BARS - 1) - head;
    const bump = Math.exp(-(((d * BARS) / 2.6) ** 2));
    const live = t === null ? 0 : 0.12 * e * Math.sin(t * 8 + i * 0.9);
    const h = (14 + item.wave[i] * 58) * (1 + bump * (0.22 + 0.5 * e) + live);
    tg.fillStyle = d <= 0 ? white(0.96) : white(0.4);
    roundRect(tg, x0 + i * pitch, 338 - h / 2, bw, h, bw / 2);
    tg.fill();
  }

  const strips = clamp(Math.round((pose.sc * TW) / 9), 12, 32);
  const du = TW / strips;
  for (let i = 0; i < strips; i++) {
    const u0 = i * du;
    const a = P(u0, 0);
    const c = P(u0, TH);
    const d = P(u0 + du, 0);
    const ax = (d[0] - a[0]) / du;
    const ay = (d[1] - a[1]) / du;
    const bx = (c[0] - a[0]) / TH;
    const by = (c[1] - a[1]) / TH;
    const sw = Math.min(du + 0.9, TW - u0);
    g.setTransform(ax, ay, bx, by, a[0] - ax * u0 - lx, a[1] - ay * u0 - ly);
    g.drawImage(item.tex, u0, 0, sw, TH, u0, 0, sw, TH);
  }
  g.setTransform(1, 0, 0, 1, -lx, -ly);

  const wide = Math.max(1.8, 7.5 * pose.sc);
  const glowK = scene.glow * (0.82 + 0.4 * e);
  g.lineJoin = "round";
  g.save();
  trace(g, pts);
  g.clip();
  g.strokeStyle = rgba(neon, 0.2 * glowK);
  g.lineWidth = wide * 4.5;
  trace(g, pts);
  g.stroke();
  g.restore();
  g.save();
  g.shadowColor = rgba(neon, clamp(0.95 * glowK));
  g.shadowBlur = 46 * pose.sc * (0.85 + 0.45 * e);
  g.strokeStyle = rgba(neon, 0.9);
  g.lineWidth = wide;
  trace(g, pts);
  g.stroke();
  g.restore();
  g.strokeStyle = rgba(mixRgb(neon, [255, 255, 255], 0.62), 0.94);
  g.lineWidth = wide * 0.42;
  trace(g, pts);
  g.stroke();
  g.strokeStyle = white(0.2);
  g.lineWidth = wide * 0.3;
  trace(g, inner);
  g.stroke();
  return { lx, ly, lw, lh };
}

function paintOrbItem(scene, item, pose, t, e) {
  const r = pose.sc * TW * 0.5 * (1 + 0.09 * e);
  const pad = Math.ceil(r * 0.9 + 10);
  const c = Math.ceil(r + pad);
  const size = c * 2;
  const g = layerFor(item, size, size);
  const glowK = scene.glow * (0.82 + 0.4 * e);
  g.save();
  g.shadowColor = rgba(mixRgb(item.neon, [255, 255, 255], 0.5), clamp(0.85 * glowK));
  g.shadowBlur = r * 0.9;
  const fill = g.createRadialGradient(c - r * 0.3, c - r * 0.35, r * 0.05, c, c, r);
  fill.addColorStop(0, white(0.98));
  fill.addColorStop(1, "rgba(214,224,238,0.9)");
  g.fillStyle = fill;
  g.beginPath();
  g.arc(c, c, r, 0, Math.PI * 2);
  g.fill();
  g.restore();
  g.strokeStyle = white(0.85);
  g.lineWidth = Math.max(1.5, r * 0.05);
  g.beginPath();
  g.arc(c, c, r * 0.94, 0, Math.PI * 2);
  g.stroke();
  const on = t === null ? true : Math.floor(t / 2.2 + item.phase) % 2 === 0;
  g.fillStyle = "rgba(38,44,58,0.94)";
  if (on) pauseIcon(g, c, c, r * 0.72, "rgba(38,44,58,0.94)");
  else triangle(g, c + r * 0.06, c, r * 0.62, r * 0.74, 1);
  return { lx: Math.round(pose.cx - c), ly: Math.round(pose.cy - c), lw: size, lh: size };
}

function renderOrbitFrame(ctx, scene, t, grain = true) {
  const { items, ring, background, subject } = scene;
  const still = t === null;
  const frame = still ? 0 : Math.round(t * FPS);
  const e = still ? 0.5 : scene.energy ? scene.energy[Math.min(frame, scene.energy.length - 1)] : 0.38 + 0.2 * Math.sin(t * 5.2) * Math.sin(t * 1.3 + 1);
  const tt = still ? 0 : t;
  const dt = still ? 0.16 : 0.07;
  const intro = (s) => {
    const k = clamp(s / 1.7);
    return { grow: 0.5 + 0.5 * easeOutCubic(k), spin: (1 - easeOutCubic(k)) * 2.6 };
  };
  const now = still ? { grow: 1, spin: 0 } : intro(t);
  const before = still ? now : intro(t - dt);
  const poses = items.map((it) => poseAt(ring, it, tt, e, now.grow, now.spin));
  const prevs = items.map((it) => poseAt(ring, it, tt - dt, e, before.grow, before.spin));
  const k = now.grow * (1 + 0.016 * e);
  const order = items.map((_, i) => i).sort((a, b) => poses[a].c - poses[b].c);
  const alphaOf = (i) => (still ? 1 : clamp((t - 0.08 * i) / 0.55)) * (1 - 0.32 * Math.max(0, -poses[i].c));

  const drawItem = (i, front) => {
    const item = items[i];
    const pose = poses[i];
    const prev = prevs[i];
    const alpha = alphaOf(i);
    // Trail
    const steps = 16;
    const span = 0.62;
    const lift = item.lift * ring.rise * k;
    const baseW = pose.sc * TH * 0.2 * (1 + 0.15 * pose.c);
    const pts = [];
    for (let sIdx = 0; sIdx <= steps; sIdx++) {
      const phi = pose.phi - (span * sIdx) / steps;
      const c = Math.cos(phi);
      pts.push([ring.cx + ring.Rx * k * Math.sin(phi) * (1 + 0.12 * c), ring.cy + ring.Ry * k * c * (1 + 0.16 * c) + lift]);
    }
    const left = [];
    const right = [];
    for (let sIdx = 0; sIdx <= steps; sIdx++) {
      const a = pts[Math.max(0, sIdx - 1)];
      const b = pts[Math.min(steps, sIdx + 1)];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const nx = -(b[1] - a[1]) / len;
      const ny = (b[0] - a[0]) / len;
      const w = Math.max(1.2 * scene.S, baseW * Math.pow(1 - sIdx / steps, 0.8)) / 2;
      left.push([pts[sIdx][0] + nx * w, pts[sIdx][1] + ny * w]);
      right.push([pts[sIdx][0] - nx * w, pts[sIdx][1] - ny * w]);
    }
    const grad = ctx.createLinearGradient(pts[0][0], pts[0][1], pts[steps][0], pts[steps][1]);
    const peak = alpha * scene.glow * (0.36 + 0.4 * e);
    grad.addColorStop(0, rgba(item.neon, peak));
    grad.addColorStop(0.45, rgba(item.neon, peak * 0.32));
    grad.addColorStop(1, rgba(item.neon, 0));
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(left[0][0], left[0][1]);
    for (let sIdx = 1; sIdx <= steps; sIdx++) ctx.lineTo(left[sIdx][0], left[sIdx][1]);
    for (let sIdx = steps; sIdx >= 0; sIdx--) ctx.lineTo(right[sIdx][0], right[sIdx][1]);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    const box = item.kind === "orb" ? paintOrbItem(scene, item, pose, still ? null : t, e) : paintCardItem(scene, item, pose, still ? null : t, e, front);
    const vx = pose.cx - prev.cx;
    const vy = pose.cy - prev.cy;
    const level = Math.round(clamp(-pose.c * 1.15 - 0.1) * 2.2);
    const softOf = (lvl) => {
      const f = 2 ** lvl;
      const w = Math.max(2, Math.ceil(box.lw / f));
      const h = Math.max(2, Math.ceil(box.lh / f));
      let c = item.soft[lvl];
      if (!c || c.width < w + 2 || c.height < h + 2) c = item.soft[lvl] = createCanvas(w + 4, h + 4);
      const sg = c.getContext("2d");
      sg.setTransform(1, 0, 0, 1, 0, 0);
      sg.clearRect(0, 0, c.width, c.height);
      sg.imageSmoothingQuality = "high";
      sg.drawImage(item.layer, 0, 0, box.lw, box.lh, 0, 0, w, h);
      return { canvas: c, w, h };
    };

    ctx.save();
    ctx.imageSmoothingQuality = "high";
    if (Math.hypot(vx, vy) > 4 * scene.S) {
      const soft = softOf(2);
      for (const [m, a] of [[0.8, 0.2], [1.6, 0.11], [2.4, 0.05]]) {
        ctx.globalAlpha = alpha * a;
        ctx.drawImage(soft.canvas, 0, 0, soft.w, soft.h, box.lx - vx * m, box.ly - vy * m, box.lw, box.lh);
      }
    }
    ctx.globalAlpha = alpha;
    if (level > 0) {
      const soft = softOf(level);
      ctx.drawImage(soft.canvas, 0, 0, soft.w, soft.h, box.lx, box.ly, box.lw, box.lh);
    } else ctx.drawImage(item.layer, 0, 0, box.lw, box.lh, box.lx, box.ly, box.lw, box.lh);
    ctx.restore();
  };

  ctx.save();
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(background, 0, 0);
  for (const i of order) if (poses[i].c < 0) drawItem(i, false);

  if (subject) {
    const { x, y, w, h } = scene.region;
    scene.lit ??= createCanvas(scene.W, scene.H);
    const g = scene.lit.getContext("2d");
    g.globalCompositeOperation = "source-over";
    g.clearRect(x, y, w, h);
    g.drawImage(subject, x, y, w, h, x, y, w, h);
    g.save();
    g.beginPath();
    g.rect(x, y, w, h);
    g.clip();
    g.globalCompositeOperation = "source-atop";
    for (let i = 0; i < items.length; i++) {
      const p = poses[i];
      const r = p.sc * TW * 0.95;
      const near = 0.45 + 0.55 * ((p.c + 1) / 2);
      const rg = g.createRadialGradient(p.cx, p.cy, 0, p.cx, p.cy, r);
      rg.addColorStop(0, rgba(items[i].neon, (0.2 + 0.2 * e) * near * scene.glow));
      rg.addColorStop(1, rgba(items[i].neon, 0));
      g.fillStyle = rg;
      g.fillRect(p.cx - r, p.cy - r, r * 2, r * 2);
    }
    g.restore();
    ctx.drawImage(scene.lit, x, y, w, h, x, y, w, h);
  }

  for (const i of order) if (poses[i].c >= 0) drawItem(i, true);
  ctx.restore();
  finishPostFrame(ctx, scene, frame, e, grain, "low");
}

export async function renderMode4Orbit({ queries, photoBuffer, videoBuffer, output = "video", duration = 12, audioIdx = 0, originalAudio = false, onProgress }) {
  await loadInterFonts();
  const list = queries.slice(0, 9);
  const tracks = (await Promise.all(list.map((q) => lookupTrack(q)))).map(prepareTrack);
  const effectiveAudioIdx = audioIdx !== null && audioIdx < tracks.length ? audioIdx : 0;

  const tmpDir = path.join(DATA_PATHS.tmpDir, `pm4-${crypto.randomUUID()}`);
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
      const layers = await preparePhotoV4(STATIC_W, STATIC_H, photo);
      const scene = buildScene({ W: STATIC_W, H: STATIC_H, tracks, ...layers });
      const canvas = createCanvas(STATIC_W, STATIC_H);
      const ctx = canvas.getContext("2d");
      ctx.imageSmoothingQuality = "high";
      renderOrbitFrame(ctx, scene, null, true);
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
        "-vf", `fps=${FPS},scale=${VIDEO_W}:${VIDEO_H}:force_original_aspect_ratio=increase,crop=${VIDEO_W}:${VIDEO_H}`,
        "-q:v", "4", path.join(tmpDir, "f%04d.jpg"),
      ]);
      frames = (await fs.readdir(tmpDir)).filter((f) => /^f\d+\.jpg$/.test(f)).sort();
      if (!frames.length) throw new Error("Video tidak bisa dibaca.");
      finalDur = Math.min(finalDur, frames.length / FPS);
    }

    const { audioPath, audioTrack } = await resolveVideoAudioPath({
      tmpDir,
      tracks,
      audioIdx: effectiveAudioIdx,
      originalAudio,
      inputPath,
      inputHasAudio,
    });

    let clip = null;
    let layers;
    if (videoBuffer) {
      const rate = finalDur <= 10 ? 8 : finalDur <= 15 ? 6 : 5;
      const step = Math.max(1, Math.round(FPS / rate));
      const keys = [];
      for (let i = 0; i < frames.length; i += step) keys.push(i);
      if (keys[keys.length - 1] !== frames.length - 1) keys.push(frames.length - 1);
      await onProgress?.(`⏳ Menghapus background ${keys.length} keyframe video...`);
      const files = await cutVideoFrames(tmpDir, frames, keys, 3);

      let box = null;
      for (let n = 0; n < files.length; n += 2) {
        const b = alphaBox(await loadImage(await fs.readFile(files[n])));
        if (b) box = box ? { x0: Math.min(box.x0, b.x0), y0: Math.min(box.y0, b.y0), x1: Math.max(box.x1, b.x1), y1: Math.max(box.y1, b.y1) } : b;
      }

      const background = createCanvas(VIDEO_W, VIDEO_H);
      const subject = createCanvas(VIDEO_W, VIDEO_H);
      const matte = createCanvas(VIDEO_W, VIDEO_H);
      const bg = background.getContext("2d");
      const pen = subject.getContext("2d");
      const mc = matte.getContext("2d");
      const cache = new Map();
      const maskAt = async (n) => {
        if (!cache.has(n)) {
          if (cache.size > 3) cache.delete(cache.keys().next().value);
          cache.set(n, await loadImage(await fs.readFile(files[n])));
        }
        return cache.get(n);
      };

      clip = { background, subject, box, look: null, after: null };
      let shown = -1;
      clip.show = async (f) => {
        if (f === shown) return;
        shown = f;
        const frame = await loadImage(await fs.readFile(path.join(tmpDir, frames[f])));
        let a = 0;
        while (a < keys.length - 2 && keys[a + 1] <= f) a++;
        const b = Math.min(keys.length - 1, a + 1);
        const w = keys[b] === keys[a] ? 0 : clamp((f - keys[a]) / (keys[b] - keys[a]));
        mc.globalCompositeOperation = "source-over";
        mc.clearRect(0, 0, VIDEO_W, VIDEO_H);
        mc.globalAlpha = 1 - w;
        mc.drawImage(await maskAt(a), 0, 0, VIDEO_W, VIDEO_H);
        if (w > 0) {
          mc.globalCompositeOperation = "lighter";
          mc.globalAlpha = w;
          mc.drawImage(await maskAt(b), 0, 0, VIDEO_W, VIDEO_H);
        }
        mc.globalAlpha = 1;
        mc.globalCompositeOperation = "source-over";
        bg.drawImage(frame, 0, 0, VIDEO_W, VIDEO_H);
        pen.globalCompositeOperation = "source-over";
        pen.clearRect(0, 0, VIDEO_W, VIDEO_H);
        pen.drawImage(frame, 0, 0, VIDEO_W, VIDEO_H);
        pen.globalCompositeOperation = "destination-in";
        pen.drawImage(matte, 0, 0);
        pen.globalCompositeOperation = "source-over";
        cleanEdge(subject);
        if (clip.after) clip.after();
      };
      await clip.show(0);
      clip.look = readScene(background);
      layers = clip;
    } else {
      layers = await preparePhotoV4(VIDEO_W, VIDEO_H, photoBuffer);
    }

    const energy = audioPath ? await audioEnergy(audioPath, finalDur, FPS).catch(() => null) : null;
    const scene = buildScene({
      W: VIDEO_W,
      H: VIDEO_H,
      tracks,
      background: layers.background,
      subject: layers.subject,
      box: layers.box,
      look: layers.look,
      energy,
      clip,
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
      extraVf: "noise=alls=5:allf=t+u",
      renderNextFrame: async (f) => {
        if (clip) await clip.show(Math.min(frames.length - 1, f));
        renderOrbitFrame(ctx, scene, f / FPS, false);
        const data = ctx.getImageData(0, 0, VIDEO_W, VIDEO_H).data;
        return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
      },
    });

    return { kind: "video", buffer, tracks, audioTrack, duration: finalDur };
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

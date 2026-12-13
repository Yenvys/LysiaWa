import { createCanvas, loadImage } from "@napi-rs/canvas";
import path from "node:path";
import {
  audioEnergy,
  boxBlur,
  clamp,
  drawCover,
  easeInOutSine,
  easeOutCubic,
  easeOutQuart,
  mix,
  pipeRawVideoToMp4,
  roundRect,
  white,
} from "./postermusic/shared.js";

export const BV_FPS = 24;
export const BV_MIN_DURATION = 5;
export const BV_MAX_DURATION = 25;

export const BV_STYLES = {
  beat: { id: "beat", label: "Beat Cut (Sync Ketukan)" },
  soft: { id: "soft", label: "Soft Aesthetic (Crossfade)" },
  polaroid: { id: "polaroid", label: "Polaroid Stack" },
  slide: { id: "slide", label: "Smooth Slide" },
};

export const BV_STYLE_ALIASES = {
  1: "beat",
  beat: "beat",
  cut: "beat",
  jj: "beat",
  2: "soft",
  soft: "soft",
  aesthetic: "soft",
  fade: "soft",
  3: "polaroid",
  polaroid: "polaroid",
  stack: "polaroid",
  foto: "polaroid",
  4: "slide",
  slide: "slide",
  swipe: "slide",
};

export function resolveBeatStyle(raw) {
  const norm = String(raw || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  return BV_STYLES[norm] || BV_STYLES[BV_STYLE_ALIASES[norm]] || BV_STYLES.beat;
}

/**
 * Picks natural cut frames aligned to local beat peaks in `energy` while respecting
 * minimum & maximum dwell times so cuts always feel rhythmic and never chaotic.
 */
export function detectBeatCutFrames(energy, totalFrames, fps, styleId, photoCount) {
  const minGap = Math.round(fps * (styleId === "beat" ? 0.85 : styleId === "soft" ? 2.4 : 1.45));
  const maxGap = Math.round(fps * (styleId === "beat" ? 2.1 : styleId === "soft" ? 3.8 : 2.6));
  const cuts = [0];

  if (styleId === "soft" || !energy || !energy.length) {
    const slot = Math.max(minGap, Math.round(totalFrames / Math.max(photoCount, Math.ceil(totalFrames / maxGap))));
    for (let f = slot; f < totalFrames - Math.round(fps * 0.5); f += slot) cuts.push(f);
    return cuts;
  }

  let lastCut = 0;
  for (let f = minGap; f < totalFrames - Math.round(fps * 0.45); f++) {
    const cur = energy[Math.min(energy.length - 1, f)];
    const prev = energy[Math.max(0, f - 2)];
    const prev4 = energy[Math.max(0, f - 4)];
    const isPeak = cur > 0.52 && cur - prev > 0.14 && cur - prev4 > 0.18;
    if ((isPeak && f - lastCut >= minGap) || f - lastCut >= maxGap) {
      cuts.push(f);
      lastCut = f;
    }
  }
  return cuts;
}

async function prebuildPhotoSprites(photoBuffers, width, height, needPolaroid) {
  const sprites = [];
  const cardW = Math.round(width * 0.72);
  const cardH = Math.round(cardW * 1.18);
  const margin = 48;

  for (const buf of photoBuffers) {
    const img = await loadImage(buf);
    const full = createCanvas(width, height);
    const fctx = full.getContext("2d");
    drawCover(fctx, img, 0, 0, width, height);

    let blurredBg = null;
    let polaroidCard = null;
    if (needPolaroid) {
      const bw = 180;
      const bh = Math.round((height / width) * bw);
      const small = createCanvas(bw, bh);
      const sctx = small.getContext("2d");
      drawCover(sctx, img, 0, 0, bw, bh);
      const im = sctx.getImageData(0, 0, bw, bh);
      boxBlur(im.data, bw, bh, 8, 2);
      sctx.putImageData(im, 0, 0);
      blurredBg = small;

      // Pre-render polaroid card with drop shadow once so frame loop is pure fast blitting
      const cw = cardW + margin * 2;
      const ch = cardH + margin * 2;
      const cardCanvas = createCanvas(cw, ch);
      const cctx = cardCanvas.getContext("2d");
      const pad = Math.round(cardW * 0.055);
      const botPad = Math.round(cardW * 0.2);
      const photoW = cardW - pad * 2;
      const photoH = cardH - pad - botPad;

      cctx.shadowColor = "rgba(0,0,0,0.48)";
      cctx.shadowBlur = 24;
      cctx.shadowOffsetY = 10;
      roundRect(cctx, margin, margin, cardW, cardH, 10);
      cctx.fillStyle = "#f7f5f0";
      cctx.fill();
      cctx.shadowBlur = 0;
      cctx.shadowOffsetY = 0;

      cctx.save();
      cctx.beginPath();
      roundRect(cctx, margin + pad, margin + pad, photoW, photoH, 4);
      cctx.clip();
      drawCover(cctx, img, margin + pad, margin + pad, photoW, photoH);
      cctx.restore();
      polaroidCard = cardCanvas;
    }
    sprites.push({ img, full, blurredBg, polaroidCard });
  }
  return sprites;
}

function drawVignette(ctx, w, h, strength = 0.42) {
  const vig = ctx.createRadialGradient(w * 0.5, h * 0.5, Math.min(w, h) * 0.34, w * 0.5, h * 0.5, Math.max(w, h) * 0.72);
  vig.addColorStop(0, "rgba(0,0,0,0)");
  vig.addColorStop(1, `rgba(0,0,0,${strength})`);
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, w, h);
}

function drawPolaroidCard(ctx, sprite, cx, cy, angle, scale, alpha) {
  const card = sprite.polaroidCard;
  if (!card) return;
  ctx.save();
  ctx.globalAlpha = clamp(alpha);
  ctx.translate(cx, cy);
  ctx.rotate(angle);
  ctx.scale(scale, scale);
  ctx.drawImage(card, -card.width * 0.5, -card.height * 0.5);
  ctx.restore();
}

export async function renderBeatVid({
  photoBuffers,
  audioPath = null,
  styleKey = "beat",
  ratio = "9:16",
  duration = 15,
  tmpDir,
}) {
  if (!Array.isArray(photoBuffers) || !photoBuffers.length) {
    throw new Error("Minimal 1 foto diperlukan untuk membuat BeatVid.");
  }

  const style = resolveBeatStyle(styleKey);
  const safeDur = clamp(Number(duration) || 15, BV_MIN_DURATION, BV_MAX_DURATION);
  const width = 720;
  const height = ratio === "1:1" ? 720 : 1280;
  const totalFrames = Math.round(safeDur * BV_FPS);

  const energy = audioPath ? await audioEnergy(audioPath, safeDur, BV_FPS).catch(() => null) : null;
  const sprites = await prebuildPhotoSprites(photoBuffers.slice(0, 10), width, height, style.id === "polaroid");
  const cuts = detectBeatCutFrames(energy, totalFrames, BV_FPS, style.id, sprites.length);

  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d");
  const outPath = path.join(tmpDir, `beatvid-${style.id}.mp4`);

  return pipeRawVideoToMp4({
    width,
    height,
    fps: BV_FPS,
    duration: safeDur,
    audioPath,
    outPath,
    renderNextFrame: async (f) => {
      const t = f / BV_FPS;
      const e = energy ? energy[Math.min(energy.length - 1, f)] : 0.3 + 0.15 * Math.sin(t * 4);

      // Determine current segment index from beat cuts
      let segIdx = 0;
      for (let i = 1; i < cuts.length; i++) {
        if (f >= cuts[i]) segIdx = i;
        else break;
      }
      const segStart = cuts[segIdx];
      const segEnd = cuts[segIdx + 1] ?? totalFrames;
      const segAge = f - segStart;
      const segProg = clamp(segAge / Math.max(1, segEnd - segStart));

      const curSprite = sprites[segIdx % sprites.length];
      const prevSprite = sprites[(segIdx - 1 + sprites.length) % sprites.length];

      ctx.fillStyle = "#08080c";
      ctx.fillRect(0, 0, width, height);

      if (style.id === "beat") {
        // Punchy zoom kick on every beat cut + subtle micro-pulse
        const kick = 1 - easeOutQuart(clamp(segAge / 9));
        const zoom = 1.03 + kick * 0.11 + e * 0.035;
        const dir = segIdx % 2 === 0 ? 1 : -1;
        const panX = dir * mix(-10, 10, segProg);

        ctx.save();
        ctx.translate(width * 0.5 + panX, height * 0.5);
        ctx.scale(zoom, zoom);
        ctx.drawImage(curSprite.full, -width * 0.5, -height * 0.5);
        ctx.restore();

        // Crisp subtle cut flash
        if (segIdx > 0 && segAge < 5) {
          ctx.fillStyle = white((1 - segAge / 5) * 0.28);
          ctx.fillRect(0, 0, width, height);
        }
        drawVignette(ctx, width, height, 0.38);
      } else if (style.id === "soft") {
        // Dreamy Ken Burns slow zoom + silky crossfade
        const fadeFrames = Math.round(BV_FPS * 0.55);
        const drawKenBurns = (sp, idx, prog, alpha) => {
          const dir = idx % 2 === 0 ? 1 : -1;
          const zoom = mix(1.04, 1.13, prog);
          const panX = dir * mix(-16, 16, prog);
          const panY = mix(8, -8, prog);
          ctx.save();
          ctx.globalAlpha = clamp(alpha);
          ctx.translate(width * 0.5 + panX, height * 0.5 + panY);
          ctx.scale(zoom, zoom);
          ctx.drawImage(sp.full, -width * 0.5, -height * 0.5);
          ctx.restore();
        };

        if (segIdx > 0 && segAge < fadeFrames) {
          const p = easeInOutSine(segAge / fadeFrames);
          drawKenBurns(prevSprite, segIdx - 1, 1, 1);
          drawKenBurns(curSprite, segIdx, segProg, p);
        } else {
          drawKenBurns(curSprite, segIdx, segProg, 1);
        }
        // Soft warm dreamy glow overlay
        ctx.fillStyle = "rgba(255, 224, 196, 0.05)";
        ctx.fillRect(0, 0, width, height);
        drawVignette(ctx, width, height, 0.44);
      } else if (style.id === "polaroid") {
        // Blurred ambient backdrop of current photo
        ctx.save();
        ctx.drawImage(curSprite.blurredBg || curSprite.full, 0, 0, width, height);
        ctx.fillStyle = "rgba(8, 8, 14, 0.42)";
        ctx.fillRect(0, 0, width, height);
        ctx.restore();

        const maxStack = Math.min(segIdx + 1, 4);
        for (let k = maxStack - 1; k >= 0; k--) {
          const idx = segIdx - k;
          const sp = sprites[idx % sprites.length];
          const tilt = (idx % 2 === 0 ? 1 : -1) * (0.07 + ((idx * 17) % 10) * 0.008);
          const ox = ((idx * 37) % 24) - 12;
          const oy = ((idx * 29) % 24) - 12;

          if (k === 0) {
            const drop = easeOutCubic(clamp(segAge / 10));
            const yOff = mix(-140, oy, drop);
            const sc = mix(1.16, 1.0 + e * 0.025, drop);
            drawPolaroidCard(ctx, sp, width * 0.5 + ox, height * 0.5 + yOff, tilt, sc, drop);
          } else {
            drawPolaroidCard(ctx, sp, width * 0.5 + ox, height * 0.5 + oy, tilt, 0.96 - k * 0.02, 1 - k * 0.14);
          }
        }
        drawVignette(ctx, width, height, 0.36);
      } else {
        // Smooth Slide: alternating directional swipe transitions
        const transFrames = Math.round(BV_FPS * 0.35);
        const dirMode = segIdx % 4; // 0: right->left, 1: left->right, 2: bottom->top, 3: top->bottom
        const zoom = 1.05 + segProg * 0.05 + e * 0.02;

        if (segIdx > 0 && segAge < transFrames) {
          const p = easeOutQuart(segAge / transFrames);
          const dx = dirMode === 0 ? -width : dirMode === 1 ? width : 0;
          const dy = dirMode === 2 ? -height : dirMode === 3 ? height : 0;

          ctx.save();
          ctx.translate(dx * p, dy * p);
          ctx.drawImage(prevSprite.full, 0, 0, width, height);
          ctx.restore();

          ctx.save();
          ctx.translate(-dx * (1 - p), -dy * (1 - p));
          ctx.drawImage(curSprite.full, 0, 0, width, height);
          ctx.restore();
        } else {
          ctx.save();
          ctx.translate(width * 0.5, height * 0.5);
          ctx.scale(zoom, zoom);
          ctx.drawImage(curSprite.full, -width * 0.5, -height * 0.5);
          ctx.restore();
        }
        drawVignette(ctx, width, height, 0.34);
      }

      return Buffer.from(ctx.getImageData(0, 0, width, height).data.buffer);
    },
  });
}

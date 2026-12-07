import axios from "axios";
import * as cheerio from "cheerio";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import ffmpegInstaller from "@ffmpeg-installer/ffmpeg";
import sharp from "sharp";
import { ensureYtDlpBinary } from "./ytdlp.js";

export const ANICHIN_BASE = "https://anichin.moe";
const ANICHIN_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  "Accept-Language": "id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7",
  Referer: `${ANICHIN_BASE}/`,
};

export function resolveAnichinUrl(href = "") {
  const raw = String(href || "").trim();
  if (!raw) return "";
  try {
    return new URL(raw, ANICHIN_BASE).href;
  } catch {
    return raw;
  }
}

export async function searchAnichin(query, limit = 10) {
  const { data } = await axios.get(`${ANICHIN_BASE}/?s=${encodeURIComponent(query)}`, {
    headers: ANICHIN_HEADERS,
    timeout: 20000,
  });

  const $ = cheerio.load(data);
  const results = [];
  const seen = new Set();

  $(".listupd .bsx").each((_, el) => {
    if (results.length >= limit) return false;
    const card = $(el);
    const linkEl = card.find("a").first();
    const url = resolveAnichinUrl(linkEl.attr("href"));
    if (!url || seen.has(url)) return;
    seen.add(url);

    const title =
      card.find(".tt h2").first().text().trim() ||
      card.find(".tt").first().clone().children().remove().end().text().trim() ||
      linkEl.attr("title")?.trim() ||
      "Tanpa Judul";
    const type = card.find(".typez").first().text().trim() || "Donghua";
    const status = card.find(".epx").first().text().trim() || card.find(".status").first().text().trim() || "";
    const imgEl = card.find("img").first();
    const thumbnail = resolveAnichinUrl(imgEl.attr("data-src") || imgEl.attr("src") || "");

    results.push({ title, url, type, status, thumbnail });
  });

  return results;
}

export async function getAnichinSeries(seriesUrl) {
  const cleanUrl = resolveAnichinUrl(seriesUrl);
  const { data } = await axios.get(cleanUrl, { headers: ANICHIN_HEADERS, timeout: 20000 });
  const $ = cheerio.load(data);

  const title = $("h1.entry-title").first().text().trim() || "Donghua";
  const altTitle = $(".alter").first().text().trim() || "";
  const imgEl = $(".thumb img").first();
  const thumbnail = resolveAnichinUrl(imgEl.attr("data-src") || imgEl.attr("src") || "");
  const rating = $(".rating strong").first().text().replace(/^Rating\s*/i, "").trim() || "-";

  const infoMap = {};
  $(".info-content .spe span").each((_, el) => {
    const raw = $(el).text().trim();
    const idx = raw.indexOf(":");
    if (idx > 0) {
      const k = raw.slice(0, idx).trim().toLowerCase();
      const v = raw.slice(idx + 1).trim();
      if (v) infoMap[k] = v;
    }
  });

  const genres = $(".genxed a")
    .map((_, el) => $(el).text().trim())
    .get()
    .filter(Boolean);

  const synopsis = $(".entry-content p")
    .map((_, el) => $(el).text().trim())
    .get()
    .filter(Boolean)
    .join("\n\n");

  const episodes = [];
  $(".eplister ul li").each((_, el) => {
    const row = $(el);
    const a = row.find("a").first();
    const url = resolveAnichinUrl(a.attr("href"));
    if (!url) return;
    const epNumRaw = row.find(".epl-num").first().text().trim();
    const epTitle = row.find(".epl-title").first().text().trim() || a.text().trim();
    const epDate = row.find(".epl-date").first().text().trim();
    const numMatch = epNumRaw.match(/\d+(?:\.\d+)?/) || epTitle.match(/episode\s*(\d+(?:\.\d+)?)/i) || url.match(/episode-(\d+)/i);
    episodes.push({
      number: numMatch ? numMatch[1] || numMatch[0] : epNumRaw || String(episodes.length + 1),
      title: epTitle,
      date: epDate,
      url,
    });
  });

  return {
    url: cleanUrl,
    title,
    altTitle,
    thumbnail,
    rating,
    status: infoMap["status"] || "-",
    studio: infoMap["studio"] || "-",
    released: infoMap["tanggal rilis"] || infoMap["released"] || "-",
    duration: infoMap["durasi"] || infoMap["duration"] || "-",
    type: infoMap["tipe"] || infoMap["type"] || "Donghua",
    genres,
    synopsis,
    episodes,
  };
}

export async function getAnichinEpisode(episodeUrl) {
  const cleanUrl = resolveAnichinUrl(episodeUrl);
  const { data } = await axios.get(cleanUrl, { headers: ANICHIN_HEADERS, timeout: 20000 });
  const $ = cheerio.load(data);

  const title = $("h1.entry-title").first().text().trim() || "Episode Donghua";
  const seriesUrl = resolveAnichinUrl($(".allc a, .nvs.nvsc a").first().attr("href") || "");

  const mirrors = [];
  $("select.mirror option").each((_, el) => {
    const label = $(el).text().trim();
    const val = $(el).attr("value") || "";
    if (!label || !val) return;
    try {
      const decoded = Buffer.from(val, "base64").toString("utf-8");
      const srcMatch = decoded.match(/src=["']([^"']+)["']/i);
      const src = srcMatch?.[1]?.trim();
      if (src) {
        mirrors.push({
          label,
          url: src.startsWith("//") ? `https:${src}` : src,
        });
      }
    } catch {}
  });

  const downloads = [];
  $(".soraddlx .soraurlx, .mctnx .soraurlx").each((_, el) => {
    const block = $(el);
    const quality = block.find("strong").first().text().trim() || "Download";
    const links = block
      .find("a")
      .map((__, a) => ({
        label: $(a).text().trim(),
        url: $(a).attr("href") || "",
      }))
      .get()
      .filter((x) => x.url && !/t\.me\/anichin_vip/i.test(x.url));
    if (links.length) downloads.push({ quality, links });
  });

  return {
    url: cleanUrl,
    title,
    seriesUrl,
    mirrors,
    downloads,
  };
}

export async function fetchPosterJpegBuffer(imageUrl) {
  if (!imageUrl) return null;
  try {
    const resp = await axios.get(imageUrl, {
      responseType: "arraybuffer",
      headers: ANICHIN_HEADERS,
      timeout: 15000,
    });
    const raw = Buffer.from(resp.data);
    if (!raw.length) return null;
    return await sharp(raw).jpeg({ quality: 88 }).toBuffer();
  } catch {
    return null;
  }
}

function normalizeMirrorUrl(label = "", rawUrl = "") {
  const url = String(rawUrl || "").trim();
  if (!url) return "";
  if (/dailymotion/i.test(label) && !/dailymotion\.com/i.test(url)) {
    const idMatch = url.match(/[?&]video=([a-zA-Z0-9]+)/i);
    if (idMatch?.[1]) return `https://www.dailymotion.com/video/${idMatch[1]}`;
  }
  return url;
}

function buildMirrorFormatSelector(mirrorUrl, quality = "720") {
  const q = String(quality || "720").replace(/[^\d]/g, "") || "720";
  if (/ok\.ru/i.test(mirrorUrl)) {
    if (q === "360") return "low/hls-993/b[height<=360]/b";
    if (q === "480") return "sd/hls-1676/low/b[height<=480]/b";
    if (q === "1080") return "full/hls-4409/hd/b[height<=1080]/b";
    return "hd/hls-3111/sd/b[height<=720]/b";
  }
  return `b[height<=${q}][ext=mp4][format_id!*=timeline][format_id!*=audio]/bv*[height<=${q}][format_id!*=timeline]+ba/b[height<=${q}][format_id!*=timeline]/b`;
}

function prioritizeDownloadableMirrors(mirrors = []) {
  const score = (url) => {
    const u = url.toLowerCase();
    if (u.includes("rumble.com")) return 1;
    if (u.includes("dailymotion.com")) return 2;
    if (u.includes("ok.ru")) return 3;
    return 99;
  };
  return mirrors
    .map((m) => ({ ...m, url: normalizeMirrorUrl(m.label, m.url) }))
    .filter((m) => m.url && /(?:ok\.ru|rumble\.com|dailymotion\.com)/i.test(m.url))
    .sort((a, b) => score(a.url) - score(b.url));
}

function spawnYtDlp(bin, args, timeoutMs = 180000) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    let stderrTail = "";
    let stdoutTail = "";
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      try { child.kill("SIGKILL"); } catch {}
    }, timeoutMs);

    child.stdout?.on("data", (chunk) => {
      stdoutTail = (stdoutTail + chunk.toString("utf8")).slice(-1500);
    });
    child.stderr?.on("data", (chunk) => {
      stderrTail = (stderrTail + chunk.toString("utf8")).slice(-1500);
    });

    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });

    child.on("close", (code, signal) => {
      clearTimeout(timer);
      if (code === 0) return resolve({ stdoutTail, stderrTail });
      const detail = (stderrTail || stdoutTail).trim().split(/\r?\n/).slice(-3).join(" | ");
      const reason = timedOut
        ? `Timeout (${Math.round(timeoutMs / 1000)}s)`
        : `exit=${code ?? "null"} signal=${signal || "none"}${detail ? ` — ${detail}` : ""}`;
      reject(new Error(reason));
    });
  });
}

export async function downloadAnichinMirror(mirrors, { quality = "720", maxSizeMb = 350 } = {}) {
  const candidates = prioritizeDownloadableMirrors(mirrors);
  if (!candidates.length) {
    throw new Error("Tidak ada mirror video yang didukung untuk unduhan langsung (Rumble/Dailymotion/OK.ru).");
  }

  const bin = await ensureYtDlpBinary();
  const baseArgs = ["--no-playlist", "--no-warnings", "--no-check-certificates", "--no-progress"];
  if (ffmpegInstaller?.path && fs.existsSync(ffmpegInstaller.path)) {
    baseArgs.push("--ffmpeg-location", ffmpegInstaller.path);
  }

  let lastErr = null;
  for (const mirror of candidates) {
    const jobId = crypto.randomBytes(4).toString("hex");
    const prefix = `anichin_${jobId}`;
    const outTemplate = path.join(tmpdir(), `${prefix}.%(ext)s`);

    const cleanup = () => {
      try {
        for (const f of fs.readdirSync(tmpdir())) {
          if (f.startsWith(`${prefix}.`)) {
            try {
              fs.unlinkSync(path.join(tmpdir(), f));
            } catch {}
          }
        }
      } catch {}
    };

    try {
      const fmt = buildMirrorFormatSelector(mirror.url, quality);
      await spawnYtDlp(
        bin,
        [
          ...baseArgs,
          "-N",
          "8",
          "--socket-timeout",
          "20",
          "--retries",
          "3",
          "-f",
          fmt,
          "--merge-output-format",
          "mp4",
          "--postprocessor-args",
          "Merger+ffmpeg:-movflags +faststart",
          "--max-filesize",
          `${maxSizeMb}M`,
          "-o",
          outTemplate,
          mirror.url,
        ],
        180000
      );

      const producedName = fs
        .readdirSync(tmpdir())
        .find((f) => f.startsWith(`${prefix}.`) && !f.endsWith(".part") && !f.endsWith(".ytdl"));
      if (!producedName) throw new Error("Berkas output video tidak ditemukan.");

      const filePath = path.join(tmpdir(), producedName);
      const sizeMb = fs.statSync(filePath).size / (1024 * 1024);
      if (sizeMb <= 0.05) throw new Error("Berkas video kosong.");
      if (sizeMb > maxSizeMb) {
        cleanup();
        throw new Error(`Ukuran video (${sizeMb.toFixed(1)} MB) melebihi batas aman server (${maxSizeMb} MB).`);
      }

      return {
        filePath,
        sizeMb,
        mirrorLabel: mirror.label,
        mirrorUrl: mirror.url,
        cleanup,
      };
    } catch (err) {
      cleanup();
      lastErr = err;
      console.warn(`[ANICHIN_DL] Mirror ${mirror.label} gagal:`, err.message);
    }
  }

  throw new Error(lastErr?.message || "Semua mirror gagal diunduh.");
}

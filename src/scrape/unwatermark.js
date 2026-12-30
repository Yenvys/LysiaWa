import crypto from "node:crypto";
import path from "node:path";

const BASE_URL = "https://unwatermark.ai";
const API_BASE = "https://api.unwatermark.ai/api";
const PRODUCT_CODE = "067003";
const DEFAULT_UA =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

function getMimeType(filename = "image.jpg") {
  const ext = path.extname(filename).toLowerCase();
  if (ext === ".png") return "image/png";
  if (ext === ".webp") return "image/webp";
  return "image/jpeg";
}

export function buildHeaders(deviceSerial, token = "") {
  const headers = {
    "User-Agent": DEFAULT_UA,
    Origin: BASE_URL,
    Referer: `${BASE_URL}/`,
    "Product-Code": PRODUCT_CODE,
    "Product-Serial": deviceSerial,
  };
  const auth = String(token || process.env.UNWATERMARK_TOKEN || "").trim();
  if (auth) {
    headers.Authorization = auth.startsWith("Bearer ") ? auth : `Bearer ${auth}`;
  }
  return headers;
}

/**
 * Menghapus watermark dari buffer gambar via engine Auto V3 Unwatermark.ai.
 */
export async function removeWatermark(
  imageBuffer,
  { filename = "image.jpg", outputFormat = "jpg", token = "", timeout = 90000, pollInterval = 2000 } = {}
) {
  if (!Buffer.isBuffer(imageBuffer) || !imageBuffer.length) {
    throw new Error("Buffer gambar tidak valid atau kosong.");
  }

  const fmt = ["jpg", "png", "webp"].includes(String(outputFormat).toLowerCase())
    ? String(outputFormat).toLowerCase()
    : "jpg";
  const deviceSerial = `dev_${crypto.randomBytes(12).toString("hex")}`;
  const headers = buildHeaders(deviceSerial, token);

  // 1. Create job
  const form = new FormData();
  form.append("original_image_file", new Blob([imageBuffer], { type: getMimeType(filename) }), filename);
  form.append("output_format", fmt);

  const createRes = await fetch(`${API_BASE}/web/v2/auto-watermark-remove-v3/create-job`, {
    method: "POST",
    headers,
    body: form,
    signal: AbortSignal.timeout(30000),
  });
  if (!createRes.ok) {
    throw new Error(`HTTP ${createRes.status} saat membuat job Unwatermark.`);
  }
  const created = await createRes.json();
  if (created.code === 300017) {
    throw new Error("Kuota gratis Unwatermark di IP server habis. Set UNWATERMARK_TOKEN di .env untuk lanjut.");
  }
  if (created.code !== 300000 || !created.result?.job_id) {
    const msg = typeof created.message === "object" ? created.message.id || created.message.en : created.message;
    throw new Error(msg || "Gagal membuat job Unwatermark.");
  }

  const jobId = created.result.job_id;
  const remainingFreeTimes = created.result.remaining_free_times;

  // 2. Poll until completed
  const startedAt = Date.now();
  let outputUrl = null;
  while (Date.now() - startedAt < timeout) {
    const pollRes = await fetch(`${API_BASE}/web/v2/auto-watermark-remove-v3/get-job/${encodeURIComponent(jobId)}`, {
      method: "GET",
      headers,
      signal: AbortSignal.timeout(20000),
    });
    if (!pollRes.ok) {
      throw new Error(`HTTP ${pollRes.status} saat cek status Unwatermark.`);
    }
    const data = await pollRes.json();
    const r = data.result || {};
    const rawOut = r.output_url || r.output_image_url;
    const finalUrl = Array.isArray(rawOut) ? rawOut[0] : rawOut;

    if (finalUrl && r.status === 1) {
      outputUrl = finalUrl;
      break;
    }
    if (r.status === 9 || data.code === 300008) {
      const msg = typeof data.message === "object" ? data.message.id || data.message.en : data.message;
      throw new Error(`Proses AI gagal: ${msg || "unknown error"}`);
    }
    await new Promise((resolve) => setTimeout(resolve, pollInterval));
  }

  if (!outputUrl) {
    throw new Error(`Timeout menunggu hasil Unwatermark (${Math.round(timeout / 1000)}s).`);
  }

  // 3. Download clean result
  const dlRes = await fetch(outputUrl, {
    headers: { "User-Agent": DEFAULT_UA, Referer: `${BASE_URL}/` },
    signal: AbortSignal.timeout(30000),
  });
  if (!dlRes.ok) throw new Error(`Gagal mengunduh hasil gambar (HTTP ${dlRes.status}).`);
  const buffer = Buffer.from(await dlRes.arrayBuffer());
  if (!buffer.length) throw new Error("Gambar hasil unduhan kosong.");

  return { buffer, outputUrl, jobId, format: fmt, remainingFreeTimes };
}

export default { removeWatermark };

import crypto from "node:crypto";
import path from "node:path";
import { assertSafePublicUrl } from "../utils.js";

const BASE_URL = "https://convertio.co";
const DEFAULT_UA =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36";

const T_REQ = 30_000;
const T_UPLOAD = 180_000;
const T_DOWNLOAD = 120_000;
const MAX_BOT_UPLOAD_BYTES = 100 * 1024 * 1024;

async function tfetch(url, opts = {}, ms = T_REQ) {
  try {
    return await fetch(url, { ...opts, signal: AbortSignal.timeout(ms) });
  } catch (e) {
    if (e && (e.name === "TimeoutError" || e.name === "AbortError")) {
      throw new Error(`Convertio tidak merespons (timeout ${Math.round(ms / 1000)} detik).`);
    }
    throw e;
  }
}

function cleanFilename(name, fallback) {
  let n = path.basename(String(name || "")).replace(/[\x00-\x1f\x7f]/g, "").trim();
  if (n.length > 150) {
    const ext = path.extname(n).slice(0, 10);
    n = n.slice(0, 150 - ext.length) + ext;
  }
  return n || fallback;
}

function generateFileId() {
  let t = Date.now();
  return "xxxxxxxxxxxx4xxxyxxxxxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (t + Math.random() * 16) % 16 | 0;
    t = Math.floor(t / 16);
    return (c === "x" ? r : (r & 3) | 8).toString(16);
  });
}

function hashFilename(filename) {
  return crypto.createHash("md5").update(filename).digest("hex");
}

export class ConvertioSession {
  constructor(customUserAgent = null) {
    this.userAgent = customUserAgent || DEFAULT_UA;
    this.cookies = new Map();
    this.csrfToken = null;
    this.settings = null;
  }

  _updateCookies(res) {
    const raw =
      typeof res.headers.getSetCookie === "function"
        ? res.headers.getSetCookie()
        : res.headers.get("set-cookie")
          ? [res.headers.get("set-cookie")]
          : [];
    for (const line of raw) {
      if (!line) continue;
      const part = line.split(";")[0].split("=");
      if (part.length >= 2) {
        this.cookies.set(part[0].trim(), part.slice(1).join("=").trim());
      }
    }
  }

  _getCookieHeader() {
    const parts = [];
    for (const [k, v] of this.cookies.entries()) parts.push(`${k}=${v}`);
    return parts.join("; ");
  }

  _ajaxHeaders(extra = {}) {
    return {
      "User-Agent": this.userAgent,
      "X-CSRF-TOKEN": this.csrfToken,
      "X-Requested-With": "XMLHttpRequest",
      Cookie: this._getCookieHeader(),
      Referer: `${BASE_URL}/`,
      ...extra,
    };
  }

  async init() {
    const homeRes = await tfetch(BASE_URL, {
      headers: {
        "User-Agent": this.userAgent,
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      },
    });
    this._updateCookies(homeRes);
    const html = await homeRes.text();
    const csrfMatch = html.match(/<meta name="csrf-token" content="([^"]+)"/);
    if (!csrfMatch) throw new Error("Gagal mengekstrak CSRF Token dari Convertio.");
    this.csrfToken = csrfMatch[1];

    const settingsRes = await tfetch(`${BASE_URL}/js/settings`, { headers: this._ajaxHeaders() });
    this._updateCookies(settingsRes);
    if (!settingsRes.ok) throw new Error(`Gagal mengambil settings Convertio: HTTP ${settingsRes.status}`);
    this.settings = await settingsRes.json();
    return this.settings;
  }

  async getQuota() {
    if (!this.settings) await this.init();
    return {
      sessionId: this.settings.session_id,
      plan: this.settings.plan_name || "Visitor",
      dayMinutesLeft: this.settings.day_mins_left,
      ocrCreditsLeft: this.settings.ocr_credits_left,
      maxFileSizeBytes: this.settings.max_file_size,
      maxFileSizeMB: Math.round((Number(this.settings.max_file_size) || 0) / (1024 * 1024)),
      concurrency: this.settings.concurrency,
    };
  }

  async uploadMetadata({ fileId, filename, fileSize, outFormat, isUrl = false, fileUrl = "", settings = {} }) {
    if (!this.settings) await this.init();

    const payload = {
      file_id: fileId,
      session_id: this.settings.session_id,
      user_fn: filename,
      user_fn_hash: hashFilename(filename),
      file_size: String(fileSize || 0),
      file_out_format: outFormat.toUpperCase(),
      settings: JSON.stringify(settings || {}),
    };

    if (isUrl && fileUrl) {
      payload.file_source = "url";
      payload.file_url = fileUrl;
    }

    const res = await tfetch(`${BASE_URL}/process/upload_metadata`, {
      method: "POST",
      headers: this._ajaxHeaders({ "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8" }),
      body: new URLSearchParams(payload).toString(),
    });

    const bodyText = (await res.text()).trim();
    if (!res.ok || (!bodyText.startsWith("http://") && !bodyText.startsWith("https://"))) {
      if (bodyText.includes("No minutes left")) {
        throw new Error("Kuota konversi gratis harian Convertio pada IP server ini sudah habis (No minutes left).");
      }
      throw new Error(`Gagal alokasi node Convertio: ${bodyText || res.statusText}`);
    }
    return bodyText;
  }

  async uploadFileToNode(nodeUrl, fileId, fileBuffer, filename, mimeType = "application/octet-stream") {
    const formData = new FormData();
    formData.append("file_id", fileId);
    if (fileBuffer) {
      formData.append("file", new Blob([fileBuffer], { type: mimeType }), filename);
    }

    const res = await tfetch(
      nodeUrl,
      {
        method: "POST",
        headers: { "User-Agent": this.userAgent, Referer: `${BASE_URL}/` },
        body: formData,
      },
      T_UPLOAD
    );

    const statusText = (await res.text()).trim();
    if (res.status === 200) {
      await tfetch(`${BASE_URL}/process/up_code`, {
        method: "POST",
        headers: this._ajaxHeaders({ "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8" }),
        body: new URLSearchParams({ file_id: fileId, code: "200" }).toString(),
      }).catch(() => {});
    }

    if (statusText !== "OK" && !res.ok) {
      throw new Error(`Upload gagal ke server Convertio: ${statusText}`);
    }
    return statusText;
  }

  async checkStatus(fileId) {
    const res = await tfetch(`${BASE_URL}/process/get_file_status`, {
      method: "POST",
      headers: this._ajaxHeaders({ "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8" }),
      body: new URLSearchParams({ id: fileId, type: "convert" }).toString(),
    });
    if (!res.ok) throw new Error(`Gagal cek status Convertio: HTTP ${res.status}`);

    const data = await res.json();
    const info = data.convert?.[fileId] || {};
    return {
      done: Boolean(info.done),
      error: info.error || null,
      outUrl: info.out_url || null,
      outSize: Number(info.out_size || 0),
      percent: Number(info.percent || 0),
    };
  }

  async waitForCompletion(fileId, { timeout = 120_000, pollInterval = 2000, onProgress = null } = {}) {
    const startTime = Date.now();
    while (Date.now() - startTime < timeout) {
      const status = await this.checkStatus(fileId);
      if (typeof onProgress === "function") onProgress(status);

      if (status.done) {
        if (status.error) throw new Error(`Konversi gagal: ${status.error}`);
        return status;
      }
      if (status.error) throw new Error(`Error dari Convertio: ${status.error}`);

      await new Promise((r) => setTimeout(r, pollInterval));
    }
    throw new Error(`Waktu konversi habis (timeout ${Math.round(timeout / 1000)} detik).`);
  }

  async downloadOutput(outUrl) {
    const res = await tfetch(
      outUrl,
      { headers: { "User-Agent": this.userAgent, Referer: `${BASE_URL}/` } },
      T_DOWNLOAD
    );
    if (!res.ok) throw new Error(`Gagal mengunduh hasil konversi: HTTP ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  }
}

export async function getConvertioQuota() {
  return new ConvertioSession().getQuota();
}

/**
 * Konversi berkas (Buffer atau URL publik) ke format target via Convertio.
 */
export async function convertWithConvertio({
  buffer = null,
  url = "",
  filename = "",
  mimeType = "application/octet-stream",
  outputFormat,
  timeout = 120_000,
  onProgress = null,
}) {
  const targetExt = String(outputFormat || "").trim().toLowerCase().replace(/^\./, "");
  if (!/^[a-z0-9]{2,6}$/.test(targetExt)) {
    throw new Error(`Format tujuan "${outputFormat}" tidak valid.`);
  }

  let fileBuffer = null;
  let isUrl = false;
  let safeUrl = "";
  let fileSize = 0;
  let safeName = cleanFilename(filename, "");

  if (Buffer.isBuffer(buffer) && buffer.length) {
    if (buffer.length > MAX_BOT_UPLOAD_BYTES) {
      throw new Error("Ukuran berkas melebihi batas maksimal bot (100 MB).");
    }
    fileBuffer = buffer;
    fileSize = buffer.length;
    if (!safeName) safeName = `file_${Date.now()}`;
  } else if (url) {
    safeUrl = await assertSafePublicUrl(url);
    isUrl = true;
    const u = new URL(safeUrl);
    if (!safeName) safeName = cleanFilename(path.basename(u.pathname), `remote_${Date.now()}`);
  } else {
    throw new Error("Input berkas (Buffer) atau URL wajib disertakan.");
  }

  const session = new ConvertioSession();
  await session.init();

  const maxSize = Number(session.settings?.max_file_size) || 0;
  if (fileSize && maxSize && fileSize > maxSize) {
    throw new Error(
      `Berkas terlalu besar untuk Convertio (${(fileSize / 1048576).toFixed(1)} MB, maks ${Math.round(maxSize / 1048576)} MB).`
    );
  }

  const fileId = generateFileId();
  const workerUrl = await session.uploadMetadata({
    fileId,
    filename: safeName,
    fileSize,
    outFormat: targetExt,
    isUrl,
    fileUrl: safeUrl,
  });

  await session.uploadFileToNode(workerUrl, fileId, fileBuffer, safeName, mimeType);
  const done = await session.waitForCompletion(fileId, { timeout, onProgress });
  if (!done.outUrl) throw new Error("Convertio tidak mengembalikan tautan unduhan hasil.");

  const outBuffer = await session.downloadOutput(done.outUrl);
  const baseName = safeName.replace(/\.[^/.]+$/, "") || `converted_${Date.now()}`;

  return {
    buffer: outBuffer,
    fileName: `${baseName}.${targetExt}`,
    targetFormat: targetExt,
    outSize: outBuffer.length || done.outSize,
    downloadUrl: done.outUrl,
  };
}

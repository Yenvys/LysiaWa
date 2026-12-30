import { res } from "../../src/response.js";
import { assertSafePublicUrl, safeFetch, Tools } from "../../src/utils.js";
import { BROWSER_UA, EXT_MIME_MAP, extractUrl } from "../../src/lib/filehost.js";

async function fetchGoogleDriveInfo(url) {
  const idMatch =
    url.match(/[?&]id=([a-zA-Z0-9_-]{10,})/i) ||
    url.match(/\/d\/([a-zA-Z0-9_-]{10,})/i);
  const id = idMatch?.[1];
  if (!id) throw new Error("ID file Google Drive tidak ditemukan.");

  let downloadUrl = "";
  let fileName = "";
  let sizeBytes = 0;

  try {
    const postRes = await safeFetch(`https://drive.google.com/uc?id=${encodeURIComponent(id)}&authuser=0&export=download`, {
      method: "POST",
      headers: {
        "content-length": "0",
        "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
        Origin: "https://drive.google.com",
        "User-Agent": BROWSER_UA,
        "x-drive-first-party": "DriveWebUi",
        "x-json-requested": "true",
      },
      timeoutMs: 30000,
    });

    const rawText = await postRes.text();
    const cleanJson = rawText.startsWith(")]}'") ? rawText.slice(4) : rawText;
    const parsed = JSON.parse(cleanJson);
    if (parsed?.downloadUrl) {
      downloadUrl = parsed.downloadUrl;
      fileName = parsed.fileName || "";
      sizeBytes = Number(parsed.sizeBytes) || 0;
    }
  } catch {}

  if (!downloadUrl) {
    const fallbackUrl = `https://drive.usercontent.google.com/download?id=${encodeURIComponent(id)}&export=download&confirm=t`;
    const probeRes = await safeFetch(fallbackUrl, {
      method: "HEAD",
      headers: { "User-Agent": BROWSER_UA },
      timeoutMs: 20000,
    });
    const probeCt = String(probeRes.headers.get("content-type") || "");
    if (!probeRes.ok || /^text\/html/i.test(probeCt)) {
      throw new Error("Akses unduhan dibatasi (limit kuota) atau file tidak bersifat publik.");
    }
    downloadUrl = fallbackUrl;
    sizeBytes = Number(probeRes.headers.get("content-length")) || 0;
    const cd = probeRes.headers.get("content-disposition") || "";
    const fnMatch = cd.match(/filename\*=UTF-8''([^;]+)|filename="?([^";]+)"?/i);
    if (fnMatch) fileName = decodeURIComponent(fnMatch[1] || fnMatch[2] || "").trim();
  }

  const safeDownloadUrl = await assertSafePublicUrl(downloadUrl);

  let mimetype = "application/octet-stream";
  try {
    const headRes = await safeFetch(safeDownloadUrl, {
      method: "HEAD",
      headers: { "User-Agent": BROWSER_UA },
      timeoutMs: 15000,
    });
    const ct = String(headRes.headers.get("content-type") || "").split(";")[0].trim();
    if (ct && ct !== "application/octet-stream" && !/^text\/html/i.test(ct)) {
      mimetype = ct;
    }
    if (!sizeBytes) sizeBytes = Number(headRes.headers.get("content-length")) || 0;
    if (!fileName) {
      const cd = headRes.headers.get("content-disposition") || "";
      const fnMatch = cd.match(/filename\*=UTF-8''([^;]+)|filename="?([^";]+)"?/i);
      if (fnMatch) fileName = decodeURIComponent(fnMatch[1] || fnMatch[2] || "").trim();
    }
  } catch {}

  const finalName = fileName || `gdrive_file_${id}`;
  if (mimetype === "application/octet-stream") {
    const extMatch = finalName.match(/\.([a-zA-Z0-9]+)$/);
    const ext = extMatch ? extMatch[1].toLowerCase() : "";
    if (EXT_MIME_MAP[ext]) mimetype = EXT_MIME_MAP[ext];
  }

  return {
    downloadUrl: safeDownloadUrl,
    fileName: finalName,
    sizeBytes,
    fileSize: sizeBytes ? Tools.formatSize(sizeBytes) : "-",
    mimetype,
  };
}

export const gdrive = {
  cmd: ["gdrive", "gdrivedl", "googledrive"],
  category: "downloader",
  desc: "Mengunduh file berkas langsung dari tautan Google Drive",
  exec: async (m, { sock, query, text, command }) => {
    const targetUrl = extractUrl(
      m,
      { query, text },
      /https?:\/\/(?:drive\.google\.com|drive\.usercontent\.google\.com)\/[^\s]+/i
    );

    let safeTargetUrl;
    try {
      safeTargetUrl = await assertSafePublicUrl(targetUrl, {
        allowedHosts: ["drive.google.com", "drive.usercontent.google.com"],
      });
    } catch {
      return m.reply(
        res.format(
          m.prefix,
          command,
          "https://drive.google.com/file/d/xxxxxx/view",
          "Kirim atau reply link Google Drive publik yang ingin diunduh.",
          "Google Drive File Downloader"
        )
      );
    }

    await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } });

    try {
      const info = await fetchGoogleDriveInfo(safeTargetUrl);

      if (info.sizeBytes > 200 * 1024 * 1024) {
        await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
        return m.reply(res.tooLarge(`Ukuran file (${info.fileSize}) melebihi batas pengiriman WhatsApp (maks 200 MB).`));
      }

      const caption =
        `*GOOGLE DRIVE DOWNLOADER*\n\n` +
        `> *Nama:* ${info.fileName}\n` +
        `> *Ukuran:* ${info.fileSize}\n` +
        `> *Mime:* ${info.mimetype}`;

      await sock.sendMessage(
        m.from,
        {
          document: { url: info.downloadUrl },
          fileName: info.fileName,
          mimetype: info.mimetype,
          caption,
        },
        { quoted: m }
      );

      await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
    } catch (e) {
      console.error("[GDRIVE ERROR]", e.message);
      await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
      return m.reply(res.error(`Gagal mengunduh file Google Drive: ${e.message}`));
    }
  },
};

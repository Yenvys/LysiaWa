import axios from "axios";
import * as cheerio from "cheerio";
import { res } from "../../src/response.js";
import { assertSafePublicUrl, getInputText, safeFetch } from "../../src/utils.js";

const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

const EXT_MIME_MAP = {
  zip: "application/zip",
  rar: "application/x-rar-compressed",
  "7z": "application/x-7z-compressed",
  tar: "application/x-tar",
  gz: "application/gzip",
  pdf: "application/pdf",
  apk: "application/vnd.android.package-archive",
  mp4: "video/mp4",
  mp3: "audio/mpeg",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  txt: "text/plain",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};

const formatBytes = (bytes) => {
  if (!bytes || bytes === 0) return "0 B";
  const sizes = ["B", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  return `${(bytes / Math.pow(1024, i)).toFixed(2)} ${sizes[i]}`;
};

function extractUrl(m, { query, text }, preferredPattern) {
  const rawInput = getInputText(m, { query, text });
  if (!rawInput) return "";
  if (preferredPattern) {
    const pref = rawInput.match(preferredPattern);
    if (pref) return pref[0];
  }
  const generic = rawInput.match(/https?:\/\/[^\s]+/i);
  return generic ? generic[0] : rawInput;
}

const mediafire = {
  cmd: ["mediafire", "mf"],
  category: "downloader",
  desc: "Mengunduh file berkas langsung dari tautan MediaFire",
  exec: async (m, { sock, query, text, command }) => {
    const targetUrl = extractUrl(m, { query, text }, /https?:\/\/(?:www\.)?mediafire\.com\/[^\s]+/i);

    let safeTargetUrl;
    try {
      safeTargetUrl = await assertSafePublicUrl(targetUrl, { allowedHosts: ["mediafire.com"] });
    } catch {
      return m.reply(
        res.format(
          m.prefix,
          command,
          "https://www.mediafire.com/file/xxxx/file.zip/file",
          "Kirim atau reply link MediaFire yang ingin diunduh.",
          "MediaFire File Downloader"
        )
      );
    }

    await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } });

    try {
      const response = await safeFetch(safeTargetUrl, {
        headers: { "User-Agent": BROWSER_UA },
        timeoutMs: 25000,
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);

      const $ = cheerio.load(await response.text());
      const rawDownloadLink =
        $("#downloadButton").attr("href") ||
        $("a#download_link").attr("href") ||
        $("a.inputpops").attr("href") ||
        $('a[aria-label="Download file"]').attr("href");

      if (!rawDownloadLink) {
        await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
        return m.reply(res.error("Gagal mengekstrak tombol unduh dari link MediaFire tersebut."));
      }
      const downloadLink = await assertSafePublicUrl(new URL(rawDownloadLink, safeTargetUrl).href);

      const fileName =
        $(".dl-btn-label").attr("title") ||
        $("div.filename").text().trim() ||
        $(".dl-info .filename").text().trim() ||
        "mediafire_file";

      const sizeMatch =
        $("#downloadButton").text().match(/\((.*?)\)/) ||
        $(".dl-info .filesize span").text().trim() ||
        "";
      const fileSize = Array.isArray(sizeMatch) ? sizeMatch[1] : sizeMatch || "-";

      const extMatch = fileName.match(/\.([a-zA-Z0-9]+)$/);
      const ext = extMatch ? extMatch[1].toLowerCase() : "";
      const mimetype = EXT_MIME_MAP[ext] || "application/octet-stream";

      const caption =
        `*MEDIAFIRE DOWNLOADER*\n\n` +
        `> *Nama:* ${fileName}\n` +
        `> *Ukuran:* ${fileSize}`;

      await sock.sendMessage(
        m.from,
        { document: { url: downloadLink }, fileName, mimetype, caption },
        { quoted: m }
      );

      await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
    } catch (e) {
      console.error("[MEDIAFIRE ERROR]", e.message);
      await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
      return m.reply(res.error(`Gagal mengunduh berkas MediaFire: ${e.message}`));
    }
  },
};

const pixeldrain = {
  cmd: ["pixeldrain", "pxl", "pxldl"],
  category: "downloader",
  desc: "Mengunduh file atau video langsung dari tautan Pixeldrain",
  exec: async (m, { sock, query, text, command }) => {
    const rawInput = getInputText(m, { query, text });
    const urlMatch = rawInput.match(/https?:\/\/(?:www\.)?pixeldrain\.com\/(?:u|l)\/([a-zA-Z0-9]+)/i);

    if (!urlMatch || !urlMatch[1]) {
      return m.reply(
        res.format(
          m.prefix,
          command,
          "https://pixeldrain.com/u/xxxx",
          "Kirim atau reply tautan Pixeldrain yang ingin diunduh.",
          "Pixeldrain File Downloader"
        )
      );
    }

    const fileId = urlMatch[1];
    await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } });

    try {
      const { data } = await axios.get(`https://pixeldrain.com/api/file/${fileId}/info`, { timeout: 15000 });

      if (data.value === "not_found" || data.success === false) {
        await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
        return m.reply(res.error("File Pixeldrain tidak ditemukan atau telah dihapus."));
      }

      const fileName = data.name || `pixeldrain_${fileId}`;
      const fileSize = formatBytes(data.size);
      const mimeType = data.mime_type || "application/octet-stream";
      const directUrl = `https://pixeldrain.com/api/file/${fileId}?download`;

      const isVideo = mimeType.startsWith("video/") || fileName.endsWith(".mp4");
      const caption =
        `*PIXELDRAIN DOWNLOADER*\n\n` +
        `> *Nama:* ${fileName}\n` +
        `> *Ukuran:* ${fileSize}`;

      if (isVideo && data.size < 60 * 1024 * 1024) {
        await sock.sendMessage(m.from, { video: { url: directUrl }, caption }, { quoted: m });
      } else {
        await sock.sendMessage(
          m.from,
          { document: { url: directUrl }, fileName, mimetype: mimeType, caption },
          { quoted: m }
        );
      }

      await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
    } catch (e) {
      console.error("[PIXELDRAIN ERROR]", e.message);
      await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
      return m.reply(res.error(`Gagal mengunduh file Pixeldrain: ${e.message}`));
    }
  },
};

const krakenfiles = {
  cmd: ["krakenfiles", "kraken", "krakendl"],
  category: "downloader",
  desc: "Mengunduh file langsung dari tautan Krakenfiles",
  exec: async (m, { sock, query, text, command }) => {
    const targetUrl = extractUrl(m, { query, text }, /https?:\/\/(?:www\.)?krakenfiles\.com\/view\/[a-zA-Z0-9]+\/file\.html/i);

    let safeTargetUrl;
    try {
      safeTargetUrl = await assertSafePublicUrl(targetUrl, { allowedHosts: ["krakenfiles.com"] });
    } catch {
      return m.reply(
        res.format(
          m.prefix,
          command,
          "https://krakenfiles.com/view/xxxx/file.html",
          "Kirim atau reply link Krakenfiles yang ingin diunduh.",
          "Krakenfiles File Downloader"
        )
      );
    }

    await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } });

    try {
      const pageRes = await safeFetch(safeTargetUrl, {
        headers: { "User-Agent": BROWSER_UA },
        timeoutMs: 15000,
      });
      if (!pageRes.ok) throw new Error(`HTTP ${pageRes.status}`);

      const $ = cheerio.load(await pageRes.text());
      const form = $("#dl-form");
      const token = form.find('input[name="token"]').val();
      const action = form.attr("action");
      const fileName = $(".coin-name, .filename, h5").first().text().trim() || "kraken_file";
      const fileSize = $(".size, .file-size").first().text().trim() || "-";

      if (!token || !action) {
        await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
        return m.reply(res.error("Gagal mengekstrak form unduhan dari link Krakenfiles tersebut."));
      }

      const downloadEndpoint = await assertSafePublicUrl(new URL(action, safeTargetUrl).href, {
        allowedHosts: ["krakenfiles.com"],
      });
      const postRes = await safeFetch(downloadEndpoint, {
        method: "POST",
        body: new URLSearchParams({ token }).toString(),
        headers: {
          "User-Agent": BROWSER_UA,
          "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
          "X-Requested-With": "XMLHttpRequest",
          Referer: safeTargetUrl,
        },
        timeoutMs: 20000,
      });

      const postData = await postRes.json().catch(() => null);
      const rawDirectUrl = postData?.url;
      if (!rawDirectUrl) {
        await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
        return m.reply(res.error("Gagal mendapatkan link download langsung dari Krakenfiles."));
      }
      const directUrl = await assertSafePublicUrl(new URL(rawDirectUrl, safeTargetUrl).href);

      const caption =
        `*KRAKENFILES DOWNLOADER*\n\n` +
        `> *Nama:* ${fileName}\n` +
        `> *Ukuran:* ${fileSize}`;

      await sock.sendMessage(
        m.from,
        { document: { url: directUrl }, fileName, mimetype: "application/octet-stream", caption },
        { quoted: m }
      );

      await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
    } catch (e) {
      console.error("[KRAKENFILES ERROR]", e.message);
      await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
      return m.reply(res.error(`Gagal mengunduh dari Krakenfiles: ${e.message}`));
    }
  },
};

const mp4upload = {
  cmd: ["mp4upload", "mp4up"],
  category: "downloader",
  desc: "Mengunduh file video langsung dari tautan Mp4Upload",
  exec: async (m, { sock, query, text, command }) => {
    const targetUrl = extractUrl(m, { query, text }, /https?:\/\/(?:www\.)?mp4upload\.com\/[a-zA-Z0-9]+/i);

    let safeTargetUrl;
    try {
      safeTargetUrl = await assertSafePublicUrl(targetUrl, { allowedHosts: ["mp4upload.com"] });
    } catch {
      return m.reply(
        res.format(
          m.prefix,
          command,
          "https://www.mp4upload.com/xxxx",
          "Kirim atau reply link Mp4Upload yang ingin diunduh.",
          "Mp4Upload Video Downloader"
        )
      );
    }

    await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } });

    try {
      const pageRes = await safeFetch(safeTargetUrl, {
        headers: { "User-Agent": BROWSER_UA },
        timeoutMs: 15000,
      });
      if (!pageRes.ok) throw new Error(`HTTP ${pageRes.status}`);
      const pageHtml = await pageRes.text();

      const $ = cheerio.load(pageHtml);
      const f1 = $('form[name="F1"]');
      const form = f1.length ? f1 : $("form");
      const rawAction = form.attr("action") || safeTargetUrl;
      const action = await assertSafePublicUrl(new URL(rawAction, safeTargetUrl).href, {
        allowedHosts: ["mp4upload.com"],
      });

      const postData = {};
      form.find("input").each((_, el) => {
        const name = $(el).attr("name");
        const val = $(el).attr("value");
        if (name && val !== undefined) postData[name] = val;
      });

      let rawDirectUrl = "";
      if (Object.keys(postData).length > 0) {
        const postRes = await safeFetch(action, {
          method: "POST",
          body: new URLSearchParams(postData).toString(),
          headers: {
            "User-Agent": BROWSER_UA,
            "Content-Type": "application/x-www-form-urlencoded",
            Referer: safeTargetUrl,
          },
          timeoutMs: 20000,
        });

        const $post = cheerio.load(await postRes.text());
        rawDirectUrl =
          $post('a[href*=".mp4"]').attr("href") ||
          $post("a.btn-download").attr("href") ||
          $post("video source").attr("src") ||
          "";
      }

      if (!rawDirectUrl) {
        const srcMatch = pageHtml.match(/src:\s*["'](https?:\/\/[^"']+\.mp4[^"']*)["']/i);
        if (srcMatch) rawDirectUrl = srcMatch[1];
      }

      if (!rawDirectUrl) {
        await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
        return m.reply(res.error("Gagal mendapatkan link download langsung dari Mp4Upload."));
      }
      const directUrl = await assertSafePublicUrl(new URL(rawDirectUrl, safeTargetUrl).href);

      const fileName = postData.fname || "video.mp4";
      const caption =
        `*MP4UPLOAD DOWNLOADER*\n\n` +
        `> *Nama:* ${fileName}`;

      await sock.sendMessage(m.from, { video: { url: directUrl }, caption }, { quoted: m });
      await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
    } catch (e) {
      console.error("[MP4UPLOAD ERROR]", e.message);
      await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
      return m.reply(res.error(`Gagal mengunduh dari Mp4Upload: ${e.message}`));
    }
  },
};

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
    fileSize: sizeBytes ? formatBytes(sizeBytes) : "-",
    mimetype,
  };
}

const gdrive = {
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

const HOST_ROUTES = [
  { handler: gdrive, cmds: ["gdrive", "gdrivedl", "googledrive"], re: /(?:drive\.google\.com|drive\.usercontent\.google\.com)/i },
  { handler: mediafire, cmds: ["mediafire", "mf"], re: /mediafire\.com/i },
  { handler: pixeldrain, cmds: ["pixeldrain", "pxl", "pxldl"], re: /pixeldrain\.com/i },
  { handler: krakenfiles, cmds: ["krakenfiles", "kraken", "krakendl"], re: /krakenfiles\.com/i },
  { handler: mp4upload, cmds: ["mp4upload", "mp4up"], re: /mp4upload\.com/i },
];

const filedl = {
  cmd: ["filedl", ...HOST_ROUTES.flatMap((r) => r.cmds)],
  category: "downloader",
  desc: "Download file dari Google Drive, MediaFire, Pixeldrain, Krakenfiles, dan Mp4Upload",
  exec: async (m, ctx) => {
    const cmd = String(ctx.command || "").toLowerCase();
    const byCmd = HOST_ROUTES.find((r) => r.cmds.includes(cmd));
    if (byCmd) return byCmd.handler.exec(m, ctx);

    const raw = getInputText(m, ctx);
    const byUrl = HOST_ROUTES.find((r) => r.re.test(raw));
    if (byUrl) return byUrl.handler.exec(m, { ...ctx, command: byUrl.cmds[0] });

    return m.reply(
      res.format(
        m.prefix,
        `${cmd} <url>`,
        [
          "https://drive.google.com/file/d/xxxx/view",
          "https://www.mediafire.com/file/xxxx/file.zip/file",
          "https://pixeldrain.com/u/xxxx",
        ],
        "Mendukung Google Drive, MediaFire, Pixeldrain, Krakenfiles, dan Mp4Upload (auto-deteksi link, atau pakai alias .gdrive / .mf / .pxl / .kraken / .mp4up).",
        "Filehost Downloader (5-in-1)"
      )
    );
  },
};

export default filedl;

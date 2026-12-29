import axios from "axios";
import crypto from "node:crypto";
import { exec } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import { pipeline } from "node:stream/promises";
import ffmpegInstaller from "@ffmpeg-installer/ffmpeg";
import yts from "yt-search";
import { res } from "../../src/response.js";
import { sendButton } from "../../src/button.js";
import { OmDownloader } from "../../src/omdown.js";
import ytMusic from "../../src/scrape/ytmusic.js";
import { ytDlpDownload, ytDlpInfo, ytDlpSearch } from "../../src/scrape/ytdlp.js";

const omDownloader = new OmDownloader();
const ffmpegPath = ffmpegInstaller.path || "ffmpeg";

const YT_HEADERS = {
  "content-type": "application/json",
  "x-youtube-client-name": "1",
  "x-youtube-client-version": "2.20260521.00.00",
  "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/148.0.0.0 Safari/537.36",
};

const YT_URL_REGEX = /(?:https?:\/\/)?(?:www\.)?(?:youtube\.com\/(?:watch\?v=|shorts\/|embed\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/i;
const SESSION_TIMEOUT_MS = 3 * 60 * 1000; // Batas waktu sesi 3 menit
const sessionKey = (m) => `${m.from}|${m.sender}`;

async function downloadToFile(url, dest, cookies) {
  const headers = cookies
    ? {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
        Referer: "https://www.omdown.site/id",
        Cookie: cookies,
      }
    : { "User-Agent": "Mozilla/5.0" };

  const response = await axios.get(url, { responseType: "stream", headers, maxRedirects: 5, timeout: 45000 });
  // timeout axios berhenti berlaku setelah respons mulai mengalir.
  await pipeline(response.data, fs.createWriteStream(dest), { signal: AbortSignal.timeout(10 * 60 * 1000) });
}

async function searchYoutube(query) {
  try {
    const { data } = await axios.post(
      "https://www.youtube.com/youtubei/v1/search?prettyPrint=false",
      { context: { client: { hl: "en", gl: "ID", clientName: "WEB", clientVersion: "2.20260521.00.00", platform: "DESKTOP" } }, query },
      { headers: YT_HEADERS, timeout: 15000 }
    );

    const contents = data.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer?.contents || [];
    const results = contents.flatMap((s) => s.itemSectionRenderer?.contents || [])
      .map((item) => item.videoRenderer)
      .filter(Boolean)
      .map((v) => ({
        videoId: v.videoId,
        title: v.title?.runs?.map((x) => x.text)?.join("") || null,
        channel: v.ownerText?.runs?.[0]?.text || null,
        duration: v.lengthText?.simpleText || null,
        url: `https://youtube.com/watch?v=${v.videoId}`,
      }));

    if (results.length) return results;
  } catch {}

  try {
    const fallbackSearch = await yts(query);
    const items = (fallbackSearch.videos || []).map((v) => ({
      videoId: v.videoId,
      title: v.title,
      channel: v.author?.name || "YouTube",
      duration: v.timestamp || "0:00",
      url: v.url,
    }));
    if (items.length) return items;
  } catch (ytsErr) {
    console.warn("[YT_SEARCH] yt-search backup error:", ytsErr.message);
  }

  return await ytDlpSearch(query, 5);
}

async function fetchVideoDetail(videoId, cleanUrl) {
  try {
    const detail = await yts({ videoId });
    if (detail?.title) {
      return {
        title: detail.title,
        channel: detail.author?.name || "YouTube Channel",
        duration: detail.timestamp || "0:00",
        views: detail.views ? Number(detail.views).toLocaleString("id-ID") : "-",
        thumbnail: detail.thumbnail || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
      };
    }
  } catch (err) {
    console.warn("[YT_INFO] yt-search failed, trying yt-dlp backup:", err.message);
  }

  const info = await ytDlpInfo(cleanUrl);
  return {
    title: info.title || "YouTube Video",
    channel: info.channel || "YouTube Channel",
    duration: info.duration || "0:00",
    views: info.views ? Number(info.views).toLocaleString("id-ID") : "-",
    thumbnail: info.thumbnail || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
  };
}

async function fetchDownloadUrl(youtubeUrl, targetType = "mp3") {
  // Engine 1: OmDownloader
  try {
    const omRes = await omDownloader.resolve(youtubeUrl);
    const kind = targetType === "mp3" ? "audio" : "video";
    const fmt = omRes.formats?.find((f) => f.kind === kind && f.dl);
    if (fmt?.dl) {
      return {
        type: kind,
        title: omRes.title || "YouTube Media",
        fileUrl: fmt.dl,
        cookies: omRes.sessionCookies,
      };
    }
  } catch (err) {
    console.warn("[YT] OmDownloader fallback error:", err.message);
  }

  // Backup 3 (Audio MP3): YouTube Music Innertube
  if (targetType === "mp3") {
    try {
      const ytm = await ytMusic.download(youtubeUrl, { format: "m4a" });
      if (ytm?.downloadUrl) {
        return {
          type: "audio",
          title: ytm.title || "YouTube Audio",
          fileUrl: ytm.downloadUrl,
        };
      }
    } catch (err) {
      console.warn("[YT] YouTube Music backup error:", err.message);
    }
  }

  throw new Error("Gagal mengambil media YouTube dari server.");
}

function ensureValidMp4File(rawPath, readyPath) {
  if (!fs.existsSync(rawPath)) throw new Error("Berkas video tidak ditemukan.");
  const stat = fs.statSync(rawPath);
  if (stat.size < 4096) throw new Error("Berkas video kosong atau rusak.");

  const fd = fs.openSync(rawPath, "r");
  const head = Buffer.alloc(16);
  try {
    fs.readSync(fd, head, 0, 16, 0);
  } finally {
    fs.closeSync(fd);
  }
  const headText = head.toString("utf8").trimStart().toLowerCase();
  if (headText.startsWith("<!doctype") || headText.startsWith("<html") || headText.startsWith("{")) {
    throw new Error("Server sumber mengembalikan halaman error, bukan video MP4.");
  }

  return new Promise((resolve, reject) => {
    exec(
      `"${ffmpegPath}" -i "${rawPath}" -c:v copy -c:a aac -movflags +faststart "${readyPath}" -y`,
      (copyErr) => {
        if (!copyErr && fs.existsSync(readyPath) && fs.statSync(readyPath).size > 4096) {
          return resolve(readyPath);
        }
        exec(
          `"${ffmpegPath}" -i "${rawPath}" -c:v libx264 -preset veryfast -crf 24 -pix_fmt yuv420p -c:a aac -movflags +faststart "${readyPath}" -y`,
          (reErr) => {
            if (!reErr && fs.existsSync(readyPath) && fs.statSync(readyPath).size > 4096) {
              return resolve(readyPath);
            }
            if (head.subarray(4, 8).toString("ascii") === "ftyp") {
              return resolve(rawPath);
            }
            reject(new Error("Format video MP4 tidak valid/korup."));
          }
        );
      }
    );
  });
}

async function sendResolvedYoutubeMedia(sock, m, videoUrl, targetType = "mp3") {
  const isAudio = targetType === "mp3";

  // Engine 1: yt-dlp (utama)
  try {
    const dl = await ytDlpDownload(videoUrl, targetType);
    const fixedPath = `${dl.filePath}.fixed.mp4`;
    try {
      let payload;
      if (isAudio) {
        payload = {
          audio: fs.readFileSync(dl.filePath),
          mimetype: "audio/mpeg",
          ptt: false,
          fileName: `${dl.title || "YouTube_Audio"}.mp3`,
        };
      } else {
        const sendPath = await ensureValidMp4File(dl.filePath, fixedPath);
        payload = {
          video: fs.readFileSync(sendPath),
          caption: `🎬 *${dl.title || "YouTube Video"}*`,
          mimetype: "video/mp4",
        };
      }
      await sock.sendMessage(m.from, payload, { quoted: m });
      return dl.title || "YouTube Media";
    } finally {
      if (fs.existsSync(fixedPath)) fs.unlinkSync(fixedPath);
      dl.cleanup();
    }
  } catch (ytdlpErr) {
    console.warn("[YT] yt-dlp failed, switching to OmDownloader/yt-search backup:", ytdlpErr.message);
  }

  // Backup 1 & 2: OmDownloader / YouTube Music
  const fileData = await fetchDownloadUrl(videoUrl, targetType);

  if (isAudio) {
    const randomId = crypto.randomBytes(4).toString("hex");
    const rawFile = path.join(tmpdir(), `yt_raw_${randomId}.mp3`);
    const readyFile = path.join(tmpdir(), `yt_ready_${randomId}.mp3`);

    try {
      await downloadToFile(fileData.fileUrl, rawFile, fileData.cookies);
      const err = await new Promise((resolve) => {
        exec(`"${ffmpegPath}" -i "${rawFile}" -b:a 128k -map a "${readyFile}" -y`, { timeout: 180000 }, resolve);
      });
      await sock.sendMessage(
        m.from,
        {
          audio: fs.readFileSync(err || !fs.existsSync(readyFile) ? rawFile : readyFile),
          mimetype: "audio/mpeg",
          ptt: false,
          fileName: `${fileData.title || "YouTube_Audio"}.mp3`,
        },
        { quoted: m }
      );
    } finally {
      if (fs.existsSync(rawFile)) fs.unlinkSync(rawFile);
      if (fs.existsSync(readyFile)) fs.unlinkSync(readyFile);
    }
    return fileData.title || "YouTube Audio";
  }

  const randomId = crypto.randomBytes(4).toString("hex");
  const rawVideo = path.join(tmpdir(), `yt_vid_raw_${randomId}.mp4`);
  const readyVideo = path.join(tmpdir(), `yt_vid_ready_${randomId}.mp4`);
  try {
    await downloadToFile(fileData.fileUrl, rawVideo, fileData.cookies);
    const sendPath = await ensureValidMp4File(rawVideo, readyVideo);
    await sock.sendMessage(
      m.from,
      { video: fs.readFileSync(sendPath), caption: `🎬 *${fileData.title}*`, mimetype: "video/mp4" },
      { quoted: m }
    );
  } finally {
    if (fs.existsSync(rawVideo)) fs.unlinkSync(rawVideo);
    if (fs.existsSync(readyVideo)) fs.unlinkSync(readyVideo);
  }
  return fileData.title || "YouTube Video";
}

export async function downloadAndSendYoutubeMp4(sock, m, videoUrl) {
  await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } });
  try {
    await sendResolvedYoutubeMedia(sock, m, videoUrl, "mp4");
    await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
    return true;
  } catch (err) {
    console.error("[YT_AUTODL_ERR]", err);
    await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } }).catch(() => {});
    return false;
  }
}

async function handleDownload(sock, m, videoUrl, targetType = "mp3", previewKey = null) {
  await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } });

  const isAudio = targetType === "mp3";
  let statusKey = null;

  // Edit pesan preview jika tersedia, agar tidak menambah pesan baru yang harus didelete
  if (previewKey) {
    try {
      await sock.sendMessage(m.from, {
        text: `_Sedang mengunduh ${isAudio ? "Audio (MP3)" : "Video (MP4)"} dari YouTube..._`,
        edit: previewKey,
      });
      statusKey = previewKey;
    } catch {
      statusKey = null;
    }
  }

  // Jika tidak ada previewKey atau gagal diedit, kirim pesan status baru yang nantinya akan DIEDIT (bukan didelete)
  if (!statusKey) {
    statusKey = await sock.sendMessage(
      m.from,
      { text: `_Sedang mengunduh ${isAudio ? "Audio (MP3)" : "Video (MP4)"} dari YouTube..._` },
      { quoted: m }
    );
  }

  try {
    const title = await sendResolvedYoutubeMedia(sock, m, videoUrl, targetType);

    await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });

    // Edit teks status menjadi selesai (tanpa mengirim pesan baru atau delete message)
    if (statusKey) {
      await sock.sendMessage(m.from, {
        text: `_✅ Selesai mengunduh ${isAudio ? "Audio (MP3)" : "Video (MP4)"}: *${title}*_`,
        edit: statusKey.key || statusKey,
      }).catch(() => {});
    }
  } catch (err) {
    console.error("[YT_DOWNLOAD_ERR]", err);
    await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
    if (statusKey) {
      await sock.sendMessage(m.from, {
        text: res.error(`Download Gagal: ${err.message || err}`),
        edit: statusKey.key || statusKey,
      }).catch(() => {});
    }
  }
}

export default {
  cmd: ["ytdl", "ytsearch", "yt"],
  category: "downloader",
  desc: "Download video atau audio YouTube (via link dengan tombol / search)",
  exec: async (m, { sock, query, text, command }) => {
    const quotedText = m.quoted
      ? m.quoted.text || m.quoted.caption || m.quoted.description || m.quoted.msg?.caption || m.quoted.msg?.text || ""
      : "";
    const rawInput = (query || text || quotedText || "").trim();

    if (!rawInput) {
      return m.reply(
        res.format(
          m.prefix,
          `${command} <url / judul>`,
          [
            "https://youtu.be/kJQP7kiw5Fk (Download via link)",
            "Vivarium (Cari & pilih nomor)",
          ],
          "• Masukkan / balas link YouTube untuk memilih format MP3/MP4\n• Ketik judul video untuk mencari daftar lagu/video",
          "YouTube Downloader (Search & Direct Link)"
        )
      );
    }

    // ==========================================
    // CARA 2: LINK YOUTUBE
    // ==========================================
    const linkMatch = rawInput.match(YT_URL_REGEX);
    if (linkMatch) {
      const videoId = linkMatch[1];
      const cleanUrl = `https://www.youtube.com/watch?v=${videoId}`;

      // Cek apakah user langsung menentukan format di parameter (misal: .ytdl <link> -mp3 / -mp4)
      const isDirectMp3 = /-mp3|mp3|audio/i.test(rawInput.replace(linkMatch[0], ""));
      const isDirectMp4 = /-mp4|mp4|video/i.test(rawInput.replace(linkMatch[0], ""));

      if (isDirectMp3 || isDirectMp4) {
        const linkSession = sock.ytdlLinkSession?.[sessionKey(m)];
        if (linkSession) {
          delete sock.ytdlLinkSession[sessionKey(m)]; // 1x pakai
          if (Date.now() > linkSession.expired) {
            return m.reply(res.warn("Sesi unduhan telah kedaluwarsa (batas waktu 3 menit). Silakan kirim tautan YouTube kembali."));
          }
        }

        const targetFormat = isDirectMp3 ? "mp3" : "mp4";
        return await handleDownload(sock, m, cleanUrl, targetFormat, linkSession?.previewKey);
      }

      // Tampilkan Preview & 1 Tombol Menu Single Select MP3 / MP4
      await sock.sendMessage(m.from, { react: { text: "🔍", key: m.key } });

      try {
        const { title, channel, duration, views, thumbnail } = await fetchVideoDetail(videoId, cleanUrl);

        const bodyText =
          `> *Judul:* ${title}\n` +
          `> *Channel:* ${channel}\n` +
          `> *Durasi:* ${duration}\n` +
          `> *Penonton:* ${views}\n` +
          `> *Tautan:* ${cleanUrl}\n\n` +
          `_Silakan pilih format unduhan melalui tombol di bawah:_`;

        const listButtons = [
          {
            name: "single_select",
            displayText: "Pilih Format Unduhan",
            sections: [
              {
                title: "Format Media",
                rows: [
                  {
                    header: "Audio",
                    title: "Download Audio (MP3)",
                    description: "Kualitas audio jernih 128 kbps",
                    id: `${m.prefix}ytdl ${cleanUrl} -mp3`,
                  },
                  {
                    header: "Video",
                    title: "Download Video (MP4)",
                    description: "Kualitas video jernih hingga 720p/1080p",
                    id: `${m.prefix}ytdl ${cleanUrl} -mp4`,
                  },
                ],
              },
            ],
          },
        ];

        const msgId = await sendButton(
          sock,
          m.from,
          "*YOUTUBE DOWNLOADER*",
          bodyText,
          "Ketik 'mp3' atau 'mp4' untuk download langsung",
          listButtons,
          {
            media: { image: { url: thumbnail } },
            quoted: m,
          }
        );

        // Simpan sesi link 1x pakai dengan batas waktu 3 menit
        if (!sock.ytdlLinkSession) sock.ytdlLinkSession = {};
        sock.ytdlLinkSession[sessionKey(m)] = {
          url: cleanUrl,
          title,
          previewKey: msgId ? { id: msgId, remoteJid: m.from, fromMe: true } : null,
          expired: Date.now() + SESSION_TIMEOUT_MS,
        };

        return await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
      } catch (metaErr) {
        console.error("[YT_PREVIEW_ERR]", metaErr);
        // Fallback jika preview metadata gagal, langsung download
        return await handleDownload(sock, m, cleanUrl, "mp3");
      }
    }

    // ==========================================
    // CARA 1: SEARCH YOUTUBE
    // ==========================================
    const start = Date.now();
    await sock.sendMessage(m.from, { react: { text: "🔍", key: m.key } });

    try {
      const results = await searchYoutube(rawInput);
      const tracks = results.slice(0, 5);
      if (!tracks.length) return m.reply(res.empty(`Video "${rawInput}" tidak ditemukan.`));

      const speed = ((Date.now() - start) / 1000).toFixed(2);
      let txt = `*YOUTUBE SEARCH*\n> _Pencarian: "${rawInput}"_\n> Kecepatan: ${speed}s | Total: ${tracks.length}\n\n`;
      tracks.forEach((t, i) => {
        txt += `*${i + 1}. ${t.title} (${t.duration || "Live"})*\n> 👤 *Channel:* ${t.channel}\n`;
      });
      txt += `\n_📌 *Cara Download:*_\n> Balas *[nomor] -mp3* untuk format *MP3*\n> Balas *[nomor] -mp4* untuk format *MP4*`;

      if (!sock.ytdlSession) sock.ytdlSession = {};
      sock.ytdlSession[sessionKey(m)] = { tracks, expired: Date.now() + SESSION_TIMEOUT_MS };

      await sock.sendMessage(m.from, { text: txt }, { quoted: m });
      await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
    } catch (err) {
      console.error("[YT_SEARCH_ERR]", err);
      await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
      await m.reply(res.error);
    }
  },

  async after(m, { sock }) {
    const input = (m.text || m.body || "").toLowerCase().trim();
    const key = sessionKey(m);

    // 1. Sesi tautan: .ytdl <link>, lalu balas 'mp3' / 'mp4'
    const format = /^(-?mp3|audio|1)$/.test(input) ? "mp3" : /^(-?mp4|video|2)$/.test(input) ? "mp4" : null;
    const linkSession = sock.ytdlLinkSession?.[key];
    if (format && linkSession) {
      delete sock.ytdlLinkSession[key]; // 1x pakai
      if (Date.now() > linkSession.expired) {
        return m.reply(res.warn("Sesi unduhan telah kedaluwarsa (batas waktu 3 menit). Silakan kirim tautan YouTube kembali."));
      }
      return await handleDownload(sock, m, linkSession.url, format, linkSession.previewKey);
    }

    // 2. Sesi pencarian: .ytdl <kata kunci>, lalu balas '1', '1 -mp3', atau '1 -mp4'
    const choice = input.match(/^(\d{1,2})(?:\s+-?(mp3|mp4))?$/);
    const searchSession = sock.ytdlSession?.[key];
    const track = choice && searchSession?.tracks[Number(choice[1]) - 1];
    if (!track) return;
    delete sock.ytdlSession[key]; // 1x pakai
    if (Date.now() < searchSession.expired) return await handleDownload(sock, m, track.url, choice[2] || "mp3");
  },
};

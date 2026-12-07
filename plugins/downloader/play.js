import fs from "node:fs";
import yts from "yt-search";
import { res } from "../../src/response.js";
import { OmDownloader } from "../../src/omdown.js";
import ytMusic from "../../src/scrape/ytmusic.js";
import { ytDlpDownload, ytDlpSearch } from "../../src/scrape/ytdlp.js";

const omDownloader = new OmDownloader();
const MAX_ORIGINAL_AUDIO_SIZE = 25 * 1024 * 1024;

const isYouTubeUrl = (text = "") => /(?:youtube\.com|youtu\.be)/i.test(text);

async function resolveAudio(videoUrl) {
  // Engine 1: OmDownloader
  try {
    const data = await omDownloader.resolve(videoUrl);
    const audioFmt = data.formats?.find((f) => f.kind === "audio" && f.dl);
    if (audioFmt?.dl) {
      const buffer = await omDownloader.downloadBuffer(audioFmt.dl, { cookies: data.sessionCookies });
      if (buffer.length > 0 && buffer.length <= MAX_ORIGINAL_AUDIO_SIZE) {
        return {
          buffer,
          title: data.title,
          duration: data.duration,
          url: audioFmt.dl,
        };
      }
    }
  } catch (err) {
    console.warn("[PLAY] OmDownloader resolver failed, trying YouTube Music backup:", err.message);
  }

  // Engine 2 (Backup): YouTube Music Innertube
  try {
    const ytm = await ytMusic.download(videoUrl, { format: "mp3", buffer: true });
    if (ytm?.buffer?.length > 0 && ytm.buffer.length <= MAX_ORIGINAL_AUDIO_SIZE) {
      return {
        buffer: ytm.buffer,
        title: ytm.title,
        duration: ytm.duration,
        url: ytm.downloadUrl,
      };
    }
  } catch (err) {
    console.warn("[PLAY] YouTube Music backup failed:", err.message);
  }

  // Engine 3 (Backup): yt-dlp
  try {
    const dl = await ytDlpDownload(videoUrl, "mp3");
    try {
      const buffer = fs.readFileSync(dl.filePath);
      if (buffer.length > 0 && buffer.length <= MAX_ORIGINAL_AUDIO_SIZE) {
        return {
          buffer,
          title: dl.title,
          duration: null,
          url: videoUrl,
        };
      }
    } finally {
      dl.cleanup();
    }
  } catch (err) {
    console.warn("[PLAY] yt-dlp backup failed:", err.message);
  }

  throw new Error("Gagal mengambil audio dari YouTube. Silakan coba beberapa saat lagi.");
}

export default {
  cmd: ["play", "playsf"],
  category: "downloader",
  desc: "Putar lagu YouTube dan kirim langsung sebagai audio",
  exec: async (m, { sock, query, text, command, usedPrefix }) => {
    const conn = sock || m.conn;
    const quotedText = m.quoted
      ? m.quoted.text || m.quoted.caption || m.quoted.description || m.quoted.msg?.caption || m.quoted.msg?.text || ""
      : "";
    const inputQuery = (query || text || quotedText || "").trim();
    if (!inputQuery) {
      return m.reply(res.format(m.prefix ?? usedPrefix ?? ".", command, "chase atlantic", "Cari judul lagu atau reply/masukkan URL YouTube"));
    }

    await conn.sendMessage(m.from, { react: { text: "⏳", key: m.key } });

    try {
      let input = inputQuery.trim();
      let vid;

      if (!isYouTubeUrl(input)) {
        const search = await yts(input).catch(() => null);
        if (search?.videos?.length) {
          vid = search.videos[0];
          input = vid.url;
        } else {
          const fallbackList = await ytDlpSearch(input, 1);
          if (!fallbackList.length) throw new Error("Lagu tidak ditemukan.");
          vid = {
            title: fallbackList[0].title,
            author: { name: fallbackList[0].channel },
            timestamp: fallbackList[0].duration,
            thumbnail: fallbackList[0].thumbnail,
            url: fallbackList[0].url,
          };
          input = vid.url;
        }
      } else {
        const detail = await yts(input);
        vid = detail?.videos?.[0] || detail;
      }

      const audio = await resolveAudio(input);
      const title = audio.title || vid?.title || "YouTube Audio";

      await conn.sendMessage(
        m.from || m.chat,
        {
          audio: audio.buffer,
          mimetype: "audio/mpeg",
          fileName: `${title.slice(0, 50)}.mp3`,
          contextInfo: {
            externalAdReply: {
              title: title.slice(0, 60),
              body: vid?.author?.name || "YouTube",
              thumbnailUrl: vid?.thumbnail || "",
              sourceUrl: vid?.url || input,
              mediaType: 2,
            },
          },
        },
        { quoted: m }
      );

      await conn.sendMessage(m.from, { react: { text: "✅", key: m.key } });
    } catch (error) {
      console.error("[PLAY ERROR]", error);
      await conn.sendMessage(m.from, { react: { text: "❌", key: m.key } });
      await conn.sendMessage(m.from || m.chat, { text: `❌ Gagal mengambil audio: ${error.message || error}` }, { quoted: m });
    }
  },
};

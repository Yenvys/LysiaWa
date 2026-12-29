import yts from "yt-search";
import { res } from "../../src/response.js";
import { ytDlpSearch } from "../../src/scrape/ytdlp.js";
import { downloadYoutubeAudio } from "../../src/scrape/youtubeAudio.js";

const isYouTubeUrl = (text = "") => /(?:youtube\.com|youtu\.be)/i.test(text);

export default {
  cmd: ["play"],
  category: "downloader",
  desc: "Putar lagu YouTube dan kirim langsung sebagai audio",
  exec: async (m, { sock, query, text, command, usedPrefix }) => {
    const conn = sock || m.conn;
    const quotedText = m.quoted
      ? m.quoted.text || m.quoted.caption || m.quoted.description || m.quoted.msg?.caption || m.quoted.msg?.text || ""
      : "";
    const inputQuery = (query || text || quotedText || "").trim();
    if (!inputQuery) {
      return m.reply(
        res.format(
          m.prefix ?? usedPrefix ?? ".",
          `${command} <judul / url>`,
          "chase atlantic",
          "Cari judul lagu atau reply/masukkan URL YouTube.",
          "Putar & Unduh Audio Lagu YouTube"
        )
      );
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

      const audio = await downloadYoutubeAudio(input);
      const title = audio.title || vid?.title || "YouTube Audio";

      await conn.sendMessage(
        m.from || m.chat,
        {
          audio: audio.buffer,
          mimetype: "audio/mpeg",
          fileName: `${title.slice(0, 50)}.mp3`,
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

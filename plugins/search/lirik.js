import axios from "axios";
import { res } from "../../src/response.js";
import { getInputText } from "../../src/utils.js";
import { extractVideoId, getLyrics, search as ytMusicSearch } from "../../src/scrape/ytmusic.js";

function formatSyncedLyrics(rawSynced) {
  return String(rawSynced || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => line.replace(/\[(\d{1,2}:\d{2})(?:[.,]\d{1,3})?\]\s*/g, "[$1] "))
    .filter((line) => !/^\[\d{1,2}:\d{2}\]\s*$/.test(line))
    .join("\n")
    .trim();
}

async function fetchLrclibLyrics(query) {
  try {
    const { data } = await axios.get(`https://lrclib.net/api/search?q=${encodeURIComponent(query)}`, {
      timeout: 12000,
      headers: { "User-Agent": "LysiaBot/1.0 (https://github.com/Yenvys/LysiaWa)" },
    });
    if (!Array.isArray(data) || !data.length) return null;

    // Prefer entries that include synced timestamps so both plain & synced modes work seamlessly
    const match =
      data.find((item) => item?.syncedLyrics?.trim()) ||
      data.find((item) => item?.plainLyrics?.trim());
    if (!match) return null;

    const syncedLyrics = match.syncedLyrics?.trim() ? formatSyncedLyrics(match.syncedLyrics) : "";
    const rawLyrics =
      match.plainLyrics?.trim() ||
      match.syncedLyrics?.replace(/\[\d{1,2}:\d{2}(?:[.,]\d{1,3})?\]\s*/g, "").trim();

    if (!rawLyrics && !syncedLyrics) return null;
    return {
      title: match.trackName || match.name || query,
      artist: match.artistName || "-",
      album: match.albumName || "",
      lyrics: rawLyrics || syncedLyrics,
      syncedLyrics,
      source: "LRCLib",
    };
  } catch {
    return null;
  }
}

async function fetchYtOembedMeta(videoId) {
  try {
    const { data } = await axios.get(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${videoId}`)}&format=json`,
      { timeout: 8000 }
    );
    return {
      title: data?.title || "",
      author: data?.author_name || "",
    };
  } catch {
    return { title: "", author: "" };
  }
}

async function fetchYtMusicLyrics(query, directId = null) {
  try {
    let title = "";
    let artist = "";
    let videoId = directId || extractVideoId(query);

    if (videoId) {
      const meta = await fetchYtOembedMeta(videoId);
      title = meta.title;
      artist = meta.author;
    } else {
      const sRes = await ytMusicSearch(query);
      const top = sRes?.songs?.[0] || (sRes?.topResult?.videoId ? sRes.topResult : null);
      if (top?.videoId) {
        videoId = top.videoId;
        title = top.title || "";
        artist = Array.isArray(top.artists) ? top.artists.map((a) => a.name).join(", ") : top.subtitle || "";
      }
    }

    if (!videoId) return null;
    const lyricData = await getLyrics(videoId);
    if (!lyricData?.lyrics?.trim()) return null;

    return {
      title: title || query,
      artist: artist || "YouTube Music",
      album: "",
      lyrics: lyricData.lyrics.trim(),
      source: lyricData.source || "YouTube Music",
    };
  } catch {
    return null;
  }
}

const lirik = {
  cmd: ["lirik", "lyrics", "lyric", "liriksync", "lrc", "liriks", "synclirik"],
  category: "search",
  desc: "Mencari lirik lagu normal atau synced [mm:ss] dari LRCLib",
  exec: async (m, { sock, query, text, args, command }) => {
    const rawInput = getInputText(m, { query, text, args });
    let isSync = /^(?:liriksync|lrc|liriks|synclirik)$/i.test(command || "");
    let q = rawInput;
    if (/^(?:(?:--?)?sync|lrc|time)\s+/i.test(q)) {
      isSync = true;
      q = q.replace(/^(?:(?:--?)?sync|lrc|time)\s+/i, "").trim();
    } else if (/\s+(?:(?:--?)?sync|\|\s*sync)$/i.test(q)) {
      isSync = true;
      q = q.replace(/\s+(?:(?:--?)?sync|\|\s*sync)$/i, "").trim();
    }

    if (!q) {
      return m.reply(
        res.format(
          m.prefix ?? ".",
          `${command} [sync] <judul>`,
          ["Hindia Evaluasi", "sync Hindia Evaluasi", ".liriksync Coldplay Yellow"],
          "Ketik `.lirik <judul>` untuk lirik normal, atau `.lirik sync <judul>` / `.liriksync <judul>` untuk lirik synced [mm:ss] dari LRCLib.",
          "Pencarian Lirik Lagu (Normal & Synced)"
        )
      );
    }

    const waitMsg = await m.reply(isSync ? "_Sedang mencari lirik synced [mm:ss]..._" : "_Sedang mencari lirik lagu..._");
    await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } });

    try {
      const ytId = extractVideoId(q);
      let result = null;

      if (ytId) {
        if (isSync) {
          const meta = await fetchYtOembedMeta(ytId);
          const cleanTitle = meta.title?.replace(/\s*[\[(].*?[\])]/g, "").trim();
          if (cleanTitle) result = await fetchLrclibLyrics(cleanTitle);
        }
        if (!result?.lyrics) result = await fetchYtMusicLyrics(q, ytId);
        if (!result?.lyrics) {
          const meta = await fetchYtOembedMeta(ytId);
          const cleanTitle = meta.title?.replace(/\s*[\[(].*?[\])]/g, "").trim();
          if (cleanTitle) {
            result = (await fetchLrclibLyrics(cleanTitle)) || (await fetchYtMusicLyrics(cleanTitle));
          }
        }
      } else {
        result = (await fetchLrclibLyrics(q)) || (await fetchYtMusicLyrics(q));
      }

      if (!result?.lyrics) {
        await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
        return sock.sendMessage(m.from, {
          text: res.empty(`Lirik untuk "*${q}*" tidak ditemukan. Coba sertakan nama penyanyi beserta judul lagunya.`),
          edit: waitMsg.key,
        });
      }

      const useSynced = isSync && Boolean(result.syncedLyrics);
      const rawBody = useSynced ? result.syncedLyrics : result.lyrics;
      const maxLen = useSynced ? 4200 : 3500;
      const lyricsBody =
        rawBody.length > maxLen
          ? `${rawBody.slice(0, maxLen).trim()}\n\n... _(lirik dipotong karena terlalu panjang)_`
          : rawBody;

      const pfx = m.prefix ?? ".";
      let out = useSynced ? `*LIRIK SYNCED [mm:ss]*\n\n` : `*LIRIK LAGU*\n\n`;
      out += `> *Judul:* ${result.title}\n`;
      if (result.artist && result.artist !== "-") out += `> *Artis:* ${result.artist}\n`;
      if (result.album) out += `> *Album:* ${result.album}\n`;
      if (isSync && !useSynced) out += `> _Info: Timestamp synced belum tersedia, menampilkan lirik polos._\n`;
      out += `\n${lyricsBody}\n\n`;
      if (useSynced) {
        out += `_Sumber: ${result.source} • Pakai timestamp [mm:ss] di atas untuk \`start=\` di ${pfx}lk_`;
      } else if (result.syncedLyrics) {
        out += `_Sumber: ${result.source} • Ketik \`${pfx}lirik sync ${q}\` untuk lihat versi timestamp [mm:ss]_`;
      } else {
        out += `_${result.source}_`;
      }

      await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
      return sock.sendMessage(m.from, {
        text: out.trim(),
        edit: waitMsg.key,
      });
    } catch (err) {
      console.error("[LIRIK ERROR]", err);
      await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
      return sock.sendMessage(m.from, {
        text: res.error(`Gagal mencari lirik lagu: ${err.message}`),
        edit: waitMsg.key,
      });
    }
  },
};

export default lirik;

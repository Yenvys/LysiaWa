import axios from "axios";
import { res } from "../../src/response.js";
import {
  omDownloader,
  NEWSLETTER_CONTEXT,
  findVideoFormat,
  findAudioUrl,
  sendSocialAudio,
  sendMediaAlbumWithCaption,
  sendSlidesFromOm,
  extractUrl,
} from "../../src/lib/socialMedia.js";

const THREADSDL_HEADERS = {
  "Content-Type": "application/json",
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  Origin: "https://www.threadsdl.app",
  Referer: "https://www.threadsdl.app/id/",
};

async function fetchThreadsMediaBuffer(mediaUrl) {
  const proxyUrl = `https://www.threadsdl.app/api/proxy?url=${encodeURIComponent(mediaUrl)}`;
  for (const url of [mediaUrl, proxyUrl]) {
    try {
      const resp = await axios.get(url, {
        responseType: "arraybuffer",
        timeout: 30000,
        headers: { "User-Agent": THREADSDL_HEADERS["User-Agent"], Referer: "https://www.threadsdl.app/" },
      });
      const buf = Buffer.from(resp.data);
      if (buf.length > 0) return buf;
    } catch {}
  }
  throw new Error("Gagal mengunduh berkas media Threads.");
}

async function resolveThreadsViaThreadsDl(targetUrl) {
  const { data } = await axios.post(
    "https://www.threadsdl.app/api/threads",
    { url: targetUrl },
    { headers: THREADSDL_HEADERS, timeout: 25000 }
  );

  const rawMedias = Array.isArray(data?.medias) ? data.medias : [];
  const items = [];
  for (const item of rawMedias) {
    if (item.mediaType === 2 && item.videos?.length && item.videos[0]?.url) {
      items.push({ url: item.videos[0].url, isVideo: true });
    } else if (item.images?.length && item.images[0]?.url) {
      items.push({ url: item.images[0].url, isVideo: false });
    } else if (item.cover) {
      items.push({ url: item.cover, isVideo: false });
    }
  }
  return {
    items,
    username: data?.username || "",
    text: data?.text || "",
  };
}

export async function downloadAndSendThreads(sock, m, targetUrl, { quiet = false } = {}) {
  await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } });

  try {
    let medias = [];
    let authorName = "";
    let postText = "";
    let sourceLabel = "threadsdl.app";

    // 1. Engine utama: threadsdl.app
    try {
      const resTdl = await resolveThreadsViaThreadsDl(targetUrl);
      medias = resTdl.items;
      authorName = resTdl.username;
      postText = resTdl.text;
    } catch (tdlErr) {
      console.warn("[THREADS_DL_FALLBACK]", tdlErr.response?.data?.error || tdlErr.message);
    }

    // 2. Fallback: OmDownloader
    if (!medias.length) {
      const omData = await omDownloader.resolve(targetUrl).catch(() => null);
      if (omData?.success) {
        sourceLabel = "OmDownloader";
        const videoFmt = findVideoFormat(omData);
        if (videoFmt) {
          const buf = await omDownloader.downloadBuffer(videoFmt.dl, { cookies: omData.sessionCookies });
          await sock.sendMessage(
            m.from,
            {
              video: buf,
              caption: `*THREADS DOWNLOADER*\n\n${omData.author ? `> *Author:* ${omData.author}\n` : ""}_Diproses dari ${sourceLabel}._`,
              mimetype: "video/mp4",
              contextInfo: NEWSLETTER_CONTEXT,
            },
            { quoted: m }
          );
          await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
          return true;
        }
        if (omData.slides?.length) {
          await sendSlidesFromOm(sock, m, omData, `*THREADS DOWNLOADER*\n\n_Diproses dari ${sourceLabel}._`);
          const audioUrl = findAudioUrl(omData);
          if (audioUrl && omData.slides.some((s) => s.type !== "video")) {
            await sendSocialAudio(sock, m, {
              audioUrl,
              cookies: omData.sessionCookies,
              title: omData.title || omData.author || "Threads Audio",
            }).catch((err) => console.warn("[THREADS_AUDIO_WARN]", err.message));
          }
          await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
          return true;
        }
      }
    }

    if (!medias.length) {
      await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
      if (!quiet) await m.reply(res.empty("Media Threads tidak ditemukan atau postingan bersifat private."));
      return false;
    }

    const authorLine = authorName ? `*@${authorName}*` : "";
    const textLine = postText ? `: ${postText}` : "";
    const metaBlock = authorLine || postText ? `${authorLine}${textLine}\n\n` : "";
    const capt = `*THREADS DOWNLOADER*\n\n${metaBlock}_Diproses dari ${sourceLabel}._`;

    if (medias.length > 1) {
      const downloaded = [];
      for (const item of medias) {
        try {
          const buffer = await fetchThreadsMediaBuffer(item.url);
          if (buffer?.length) downloaded.push({ buffer, isVideo: item.isVideo });
        } catch {}
      }
      await sendMediaAlbumWithCaption(sock, m, downloaded, capt);
    } else {
      const item = medias[0];
      const buf = await fetchThreadsMediaBuffer(item.url);
      await sock.sendMessage(
        m.from,
        item.isVideo
          ? { video: buf, caption: capt, mimetype: "video/mp4", contextInfo: NEWSLETTER_CONTEXT }
          : { image: buf, caption: capt, contextInfo: NEWSLETTER_CONTEXT },
        { quoted: m }
      );
    }

    await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
    return true;
  } catch (err) {
    console.error("[THREADS_DL_ERR]", err);
    await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } }).catch(() => {});
    if (!quiet) await m.reply(res.error(`Gagal mengambil media Threads: ${err.response?.data?.error || err.message}`));
    return false;
  }
}

const threads = {
  cmd: ["threads", "thread", "threadsmate"],
  category: "downloader",
  desc: "Download media (video/photo/GIF) dari Threads",
  exec: async (m, { sock, query, text, command }) => {
    const targetUrl = extractUrl(m, { query, text });

    if (!targetUrl || !/threads\.(net|net\/|com)/i.test(targetUrl)) {
      return m.reply(
        res.format(
          m.prefix,
          `${command} <url>`,
          "https://www.threads.net/@user/post/...",
          "Kirim atau reply link postingan Threads (video/foto/GIF).",
          "Threads Media Downloader"
        )
      );
    }

    return downloadAndSendThreads(sock, m, targetUrl);
  },
};

export default threads;

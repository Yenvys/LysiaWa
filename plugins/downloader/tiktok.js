import axios from "axios";
import { res } from "../../src/response.js";
import {
  omDownloader,
  NEWSLETTER_CONTEXT,
  findVideoFormat,
  findImageFormats,
  findAudioUrl,
  sendSocialAudio,
  sendMediaAlbumWithCaption,
  sendSlidesFromOm,
  hasMp3Flag,
  extractUrl,
} from "../../src/lib/socialMedia.js";

async function fallbackTiktokDL(url) {
  try {
    const { data } = await axios.get(`https://api.siputzx.my.id/api/d/tiktok/v2?url=${encodeURIComponent(url)}`, { timeout: 30000 });
    if (!data?.status || !data?.data) return null;
    const d = data.data;

    const links = [];
    if (d.slides?.length) {
      d.slides.forEach((img) => links.push({ text: "photo", link: img }));
    } else {
      if (d.no_watermark_link_hd) links.push({ text: "hd", link: d.no_watermark_link_hd });
      if (d.no_watermark_link) links.push({ text: "sd", link: d.no_watermark_link });
      if (d.watermark_link) links.push({ text: "wm", link: d.watermark_link });
    }

    return {
      title: d.text || "TikTok Content",
      author: d.author_nickname || "Unknown",
      links,
      music: d.music_link,
    };
  } catch {
    return null;
  }
}

export async function downloadAndSendTikTok(sock, m, url, { quiet = false, withAudio = false } = {}) {
  await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } });

  try {
    const data = await omDownloader.resolve(url);
    if (data?.success) {
      const capt = `*TIKTOK DOWNLOADER*\n> *Author:* ${data.author || "Unknown"}\n> ${data.title ? data.title.slice(0, 300) : ""}`;
      const videoFmt = findVideoFormat(data);
      const imageFmts = findImageFormats(data);
      const hasImageSlide = Boolean(data.slides?.some((s) => s.type !== "video"));
      const audioUrl = findAudioUrl(data);

      if (data.slides?.length || (!videoFmt && imageFmts.length)) {
        const slideRes = await sendSlidesFromOm(sock, m, data, capt.trim());
        const sentImages = hasImageSlide || imageFmts.length > 0;
        if (withAudio || (sentImages && Boolean(audioUrl))) {
          await sendSocialAudio(sock, m, {
            audioUrl,
            cookies: data.sessionCookies,
            videoBuffer: withAudio ? slideRes.firstVideoBuffer : null,
            title: data.title || data.author || "TikTok Audio",
          }).catch((err) => console.warn("[TT_SLIDE_AUDIO_WARN]", err.message));
        }
        await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
        return true;
      }

      if (videoFmt) {
        const buf = await omDownloader.downloadBuffer(videoFmt.dl, { cookies: data.sessionCookies });
        await sock.sendMessage(m.from, { video: buf, caption: capt.trim(), mimetype: "video/mp4", contextInfo: NEWSLETTER_CONTEXT }, { quoted: m });
        if (withAudio) {
          await sendSocialAudio(sock, m, {
            audioUrl: findAudioUrl(data),
            cookies: data.sessionCookies,
            videoBuffer: buf,
            title: data.title || data.author || "TikTok Audio",
          }).catch((err) => console.warn("[TT_AUDIO_WARN]", err.message));
        }
        await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
        return true;
      }
    }
  } catch (omErr) {
    console.warn("[TT_OMDOWN_FALLBACK]", omErr.message);
  }

  try {
    const data = await fallbackTiktokDL(url);
    if (!data?.links?.length) throw new Error("Media tidak ditemukan.");

    const capt = `*TIKTOK DOWNLOADER*\n> ${data.title?.substring(0, 200) || ""}`;
    const photoLinks = data.links.filter((l) => l.text === "photo");
    let fallbackVideoBuf = null;

    if (photoLinks.length) {
      const downloadedPhotos = [];
      for (const photo of photoLinks) {
        try {
          const resp = await axios.get(photo.link, { responseType: "arraybuffer", timeout: 30000 });
          const buffer = Buffer.from(resp.data);
          if (buffer.length) downloadedPhotos.push({ buffer, isVideo: false });
        } catch {}
      }
      await sendMediaAlbumWithCaption(sock, m, downloadedPhotos, capt);
    } else {
      const videoUrl = data.links.find((l) => l.text === "hd")?.link || data.links[0].link;
      if (withAudio && !data.music) {
        fallbackVideoBuf = Buffer.from((await axios.get(videoUrl, { responseType: "arraybuffer", timeout: 45000 })).data);
        await sock.sendMessage(m.from, { video: fallbackVideoBuf, caption: capt, mimetype: "video/mp4", contextInfo: NEWSLETTER_CONTEXT }, { quoted: m });
      } else {
        await sock.sendMessage(m.from, { video: { url: videoUrl }, caption: capt, mimetype: "video/mp4", contextInfo: NEWSLETTER_CONTEXT }, { quoted: m });
      }
    }

    if (withAudio || (photoLinks.length > 0 && Boolean(data.music))) {
      await sendSocialAudio(sock, m, {
        audioUrl: data.music || "",
        videoBuffer: withAudio ? fallbackVideoBuf : null,
        title: data.title || data.author || "TikTok Audio",
      }).catch((err) => console.warn("[TT_FALLBACK_AUDIO_WARN]", err.message));
    }

    await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
    return true;
  } catch (err) {
    console.error("[TIKTOK_DL_ERR]", err);
    await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } }).catch(() => {});
    if (!quiet) await m.reply(res.error(`Gagal download media TikTok: ${err.message}`));
    return false;
  }
}

const tt = {
  cmd: ["tiktok", "tt", "ttdl"],
  category: "downloader",
  desc: "Download TikTok Video / Photo Slideshow (tambah -mp3 untuk media + audio)",
  exec: async (m, { sock, query, text, command }) => {
    const withAudio = hasMp3Flag(m, { query, text });
    const url = extractUrl(m, { query, text });
    if (!/^https?:\/\//i.test(url)) {
      return m.reply(
        res.format(
          m.prefix,
          `${command} <url> [-mp3]`,
          ["https://vt.tiktok.com/...", "https://vt.tiktok.com/... -mp3"],
          "Kirim atau reply link video/foto TikTok (tanpa watermark & slideshow). Tambahkan `-mp3` untuk media + audio MP3.",
          "Download Video & Foto TikTok"
        )
      );
    }

    if (!/tiktok\.com|douyin\.com/i.test(url)) return m.reply(res.invalidUrl("TikTok"));
    return downloadAndSendTikTok(sock, m, url, { withAudio });
  },
};

export default tt;

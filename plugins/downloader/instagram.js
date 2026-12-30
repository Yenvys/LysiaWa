import { res } from "../../src/response.js";
import {
  omDownloader,
  NEWSLETTER_CONTEXT,
  findVideoFormat,
  findImageFormats,
  findAudioUrl,
  sendSocialAudio,
  sendSlidesFromOm,
  hasMp3Flag,
  extractUrl,
} from "../../src/lib/socialMedia.js";

export async function downloadAndSendInstagram(sock, m, url, { quiet = false, withAudio = false } = {}) {
  await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } });

  try {
    const data = await omDownloader.resolve(url);
    if (!data?.success) throw new Error("Gagal mengambil media Instagram.");

    let capt = `*INSTAGRAM DOWNLOADER*\n`;
    if (data.author) capt += `> *Author:* ${data.author}\n`;
    if (data.title) capt += `> *Deskripsi:* ${data.title.slice(0, 300)}\n`;

    const videoFmt = findVideoFormat(data);
    const imageFmts = findImageFormats(data);
    const hasSlides = Boolean(data.slides?.length);
    const hasImageSlide = hasSlides && data.slides.some((s) => s.type !== "video");
    const audioUrl = findAudioUrl(data);
    let videoBuffer = null;
    let sentImages = false;

    if (hasSlides && (data.isCarousel || data.slides.length > 1 || hasImageSlide || !videoFmt)) {
      const slideRes = await sendSlidesFromOm(sock, m, data, capt.trim());
      videoBuffer = slideRes.firstVideoBuffer;
      sentImages = hasImageSlide || imageFmts.length > 0;
    } else if (videoFmt) {
      videoBuffer = await omDownloader.downloadBuffer(videoFmt.dl, { cookies: data.sessionCookies });
      await sock.sendMessage(
        m.from,
        { video: videoBuffer, caption: capt.trim(), mimetype: "video/mp4", contextInfo: NEWSLETTER_CONTEXT },
        { quoted: m }
      );
    } else if (imageFmts.length) {
      await sendSlidesFromOm(sock, m, data, capt.trim());
      sentImages = true;
    } else {
      throw new Error("Tidak ada berkas video atau foto yang dapat diunduh.");
    }

    if (withAudio || (sentImages && Boolean(audioUrl))) {
      const sentAudio = await sendSocialAudio(sock, m, {
        audioUrl,
        cookies: data.sessionCookies,
        videoBuffer: withAudio ? videoBuffer : null,
        title: data.title || data.author || "Instagram Audio",
      }).catch((err) => {
        console.warn("[IG_AUDIO_WARN]", err.message);
        return false;
      });
      if (withAudio && !sentAudio && !quiet) {
        await m.reply(res.warn("Media Instagram berhasil diunduh, namun audio tidak tersedia pada postingan ini."));
      }
    }

    await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
    return true;
  } catch (e) {
    console.error("[IG_DL_ERR]", e);
    await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } }).catch(() => {});
    if (!quiet) await m.reply(res.error(`Gagal download media Instagram: ${e.message}`));
    return false;
  }
}

const ig = {
  cmd: ["instagram", "igdl", "reels", "ig"],
  category: "downloader",
  desc: "Download video/foto dari Instagram (tambah -mp3 untuk media + audio)",
  exec: async (m, { sock, query, text, command }) => {
    const withAudio = hasMp3Flag(m, { query, text });
    const url = extractUrl(m, { query, text });
    if (!/^https?:\/\//i.test(url)) {
      return m.reply(
        res.format(
          m.prefix,
          `${command} <url> [-mp3]`,
          ["https://www.instagram.com/reel/...", "https://www.instagram.com/reel/... -mp3"],
          "Kirim atau reply link Instagram (reels, post, video, atau carousel). Tambahkan `-mp3` untuk media + audio MP3.",
          "Download Video & Foto Instagram"
        )
      );
    }

    if (!/instagram\.com/i.test(url)) return m.reply(res.invalidUrl("Instagram (reel/post/tv)"));
    return downloadAndSendInstagram(sock, m, url, { withAudio });
  },
};

export default ig;

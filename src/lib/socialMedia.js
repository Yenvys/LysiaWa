import axios from "axios";
import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import util from "node:util";
import { generateWAMessage, generateWAMessageFromContent, jidNormalizedUser, proto } from "baileys";
import ffmpegInstaller from "@ffmpeg-installer/ffmpeg";
import { OmDownloader } from "../omdown.js";
import { getInputText } from "../utils.js";

export const execFileAsync = util.promisify(execFile);
export const ffmpegPath = ffmpegInstaller.path || "ffmpeg";
export const omDownloader = new OmDownloader();
const MP3_FLAG_REGEX = /(?:^|\s)--?(?:mp3|audio|mpeg)(?=\s|$)/i;
export const NEWSLETTER_CONTEXT = {
  forwardedNewsletterMessageInfo: {
    newsletterJid: "120363401731165846@newsletter",
    serverMessageId: 142,
    newsletterName: "Lysia",
  },
};

export function hasMp3Flag(m, { query, text } = {}) {
  const direct = [query, text, m?.text, m?.body].filter(Boolean).join(" ");
  return MP3_FLAG_REGEX.test(direct);
}

export function extractUrl(m, { query, text }, preferredPattern) {
  const rawInput = getInputText(m, { query, text }).replace(MP3_FLAG_REGEX, " ").trim();
  if (!rawInput) return "";
  if (preferredPattern) {
    const pref = rawInput.match(preferredPattern);
    if (pref) return pref[0];
  }
  const urlMatch = rawInput.match(/(https?:\/\/[^\s]+)/i);
  return urlMatch ? urlMatch[0] : rawInput;
}

export const findVideoFormat = (data) =>
  (data?.formats || []).find((f) => f.dl && (f.kind === "video" || f.id?.includes("video") || f.id?.includes("sd") || f.id?.includes("hd")));

export const findImageFormats = (data) =>
  (data?.formats || []).filter((f) => f.dl && (f.kind === "image" || f.id?.startsWith("slide_") || f.id?.includes("photo")));

export const findAudioUrl = (data) =>
  (data?.formats || []).find((f) => f.dl && (f.kind === "audio" || f.id?.includes("audio")))?.dl ||
  data?.music?.playUrl ||
  "";

async function extractMp3FromVideoBuffer(videoBuffer) {
  const id = crypto.randomBytes(4).toString("hex");
  const tmpIn = path.join(os.tmpdir(), `social_in_${id}.mp4`);
  const tmpOut = path.join(os.tmpdir(), `social_out_${id}.mp3`);
  fs.writeFileSync(tmpIn, videoBuffer);
  try {
    await execFileAsync(
      ffmpegPath,
      ["-hide_banner", "-loglevel", "error", "-i", tmpIn, "-vn", "-c:a", "libmp3lame", "-b:a", "192k", "-f", "mp3", tmpOut, "-y"],
      { timeout: 60000 }
    );
    return fs.readFileSync(tmpOut);
  } finally {
    try { if (fs.existsSync(tmpIn)) fs.unlinkSync(tmpIn); } catch {}
    try { if (fs.existsSync(tmpOut)) fs.unlinkSync(tmpOut); } catch {}
  }
}

export async function sendSocialAudio(sock, m, { audioUrl = "", cookies = "", videoBuffer = null, title = "audio" } = {}) {
  let audioBuffer = null;

  if (audioUrl) {
    try {
      audioBuffer = cookies
        ? await omDownloader.downloadBuffer(audioUrl, { cookies })
        : Buffer.from((await axios.get(audioUrl, { responseType: "arraybuffer", timeout: 30000 })).data);
    } catch (err) {
      console.warn("[SOCIAL_AUDIO_DL_WARN]", err.message);
    }
  }

  if ((!audioBuffer || !audioBuffer.length) && videoBuffer?.length) {
    audioBuffer = await extractMp3FromVideoBuffer(videoBuffer);
  }

  if (!audioBuffer?.length) return false;

  const safeName = String(title || "audio").replace(/[^\w\s-]/g, "").trim().slice(0, 50) || "audio";
  await sock.sendMessage(
    m.from,
    {
      audio: audioBuffer,
      mimetype: "audio/mpeg",
      ptt: false,
      fileName: `${safeName}.mp3`,
    },
    { quoted: m }
  );
  return true;
}

/**
 * Send multiple media items as a single native WhatsApp albumMessage canvas,
 * followed by a clean text bubble caption replying to the album.
 * For a single item, sends directly with caption as usual.
 */
export async function sendMediaAlbumWithCaption(sock, m, mediaItems, caption) {
  const valid = (mediaItems || []).filter((it) => Buffer.isBuffer(it?.buffer) && it.buffer.length > 0);
  if (!valid.length) throw new Error("Tidak ada media yang berhasil diunduh.");

  const firstVideoBuffer = valid.find((it) => it.isVideo)?.buffer || null;

  // Single media item: send normally with caption attached
  if (valid.length === 1) {
    const item = valid[0];
    await sock.sendMessage(
      m.from,
      item.isVideo
        ? { video: item.buffer, caption, mimetype: "video/mp4", contextInfo: NEWSLETTER_CONTEXT }
        : { image: item.buffer, caption, contextInfo: NEWSLETTER_CONTEXT },
      { quoted: m }
    );
    return { count: 1, firstVideoBuffer };
  }

  // Multiple media items: send caption text bubble first (replying to user), then native album replying to caption
  let captionMsg = null;
  if (caption?.trim()) {
    captionMsg = await sock.sendMessage(
      m.from,
      { text: caption.trim(), contextInfo: NEWSLETTER_CONTEXT },
      { quoted: m }
    );
  }

  const albumQuoted = captionMsg || m;
  const imageCount = valid.filter((it) => !it.isVideo).length;
  const videoCount = valid.filter((it) => it.isVideo).length;
  const userJid = sock.user?.id ? jidNormalizedUser(sock.user.id) : undefined;

  try {
    if (typeof sock.relayMessage === "function" && typeof sock.waUploadToServer === "function") {
      const albumMsg = generateWAMessageFromContent(
        m.from,
        {
          messageContextInfo: { messageSecret: crypto.randomBytes(32) },
          albumMessage: {
            expectedImageCount: imageCount,
            expectedVideoCount: videoCount,
          },
        },
        { userJid, quoted: albumQuoted }
      );

      await sock.relayMessage(m.from, albumMsg.message, { messageId: albumMsg.key.id });

      const parentMessageKey = {
        remoteJid: m.from,
        fromMe: true,
        id: albumMsg.key.id,
        ...(m.from?.endsWith("@g.us") && userJid ? { participant: userJid } : {}),
      };

      for (let i = 0; i < valid.length; i++) {
        const item = valid[i];
        const content = item.isVideo
          ? { video: item.buffer, mimetype: "video/mp4" }
          : { image: item.buffer };

        const childMsg = await generateWAMessage(m.from, content, {
          upload: sock.waUploadToServer,
          userJid,
        });

        childMsg.message.messageContextInfo = {
          ...(childMsg.message.messageContextInfo || {}),
          messageSecret: crypto.randomBytes(32),
          messageAssociation: {
            associationType: proto.MessageAssociation.AssociationType.MEDIA_ALBUM,
            parentMessageKey,
            messageIndex: i,
          },
        };

        await sock.relayMessage(m.from, childMsg.message, { messageId: childMsg.key.id });
      }
    } else {
      throw new Error("Socket does not support native album relay");
    }
  } catch (albumErr) {
    console.warn("[SOCIAL_ALBUM_FALLBACK]", albumErr.message);
    for (let i = 0; i < valid.length; i++) {
      const item = valid[i];
      await sock.sendMessage(
        m.from,
        item.isVideo
          ? { video: item.buffer, mimetype: "video/mp4" }
          : { image: item.buffer },
        { quoted: i === 0 ? albumQuoted : undefined }
      );
    }
  }

  return { count: valid.length, firstVideoBuffer };
}

export async function sendSlidesFromOm(sock, m, data, caption) {
  const rawSlides = Array.isArray(data.slides) ? data.slides : [];
  const imageFormats = findImageFormats(data);
  const items = rawSlides.length
    ? rawSlides.map((slide, idx) => ({
        url:
          slide.downloadUrl ||
          slide.imageUrl ||
          slide.url ||
          slide.previewUrl ||
          slide.thumbnailUrl ||
          imageFormats[idx]?.dl ||
          "",
        isVideo: slide.type === "video",
      }))
    : imageFormats.map((f) => ({ url: f.dl, isVideo: false }));

  const validItems = items.filter((it) => Boolean(it.url));
  if (!validItems.length) throw new Error("URL slide media tidak ditemukan.");

  // Pre-download all slides before creating album header so expected count is exact
  const downloaded = [];
  const concurrency = 4;
  for (let i = 0; i < validItems.length; i += concurrency) {
    const batch = validItems.slice(i, i + concurrency);
    const results = await Promise.all(
      batch.map(async (item) => {
        try {
          const buffer = await omDownloader.downloadBuffer(item.url, { cookies: data.sessionCookies });
          return buffer?.length ? { buffer, isVideo: item.isVideo } : null;
        } catch (err) {
          console.warn("[SLIDE_DL_WARN]", err.message);
          return null;
        }
      })
    );
    for (const r of results) {
      if (r) downloaded.push(r);
    }
  }

  return sendMediaAlbumWithCaption(sock, m, downloaded, caption);
}

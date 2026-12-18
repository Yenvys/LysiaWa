import fs from "node:fs";
import fsp from "node:fs/promises";
import sharp from "sharp";
import ffmpeg from "fluent-ffmpeg";
import ffmpegInstaller from "@ffmpeg-installer/ffmpeg";
import { downloadMediaMessage } from "baileys";
import { writeExifImg, writeExifVid, addExif } from "../../src/lib/webp.js";
import { sendCustomStickerPack, classifySticker } from "../../src/lib/stickerpack.js";
import { config } from "../../src/config.js";
import { res } from "../../src/response.js";
import { getAlbumMessages, albumCache, createTemp, cleanup } from "../../src/helper.js";

ffmpeg.setFfmpegPath(ffmpegInstaller?.path || "ffmpeg");

const getMediaBuffer = async (sock, msgObj) => {
  if (!msgObj) return null;
  try {
    if (typeof msgObj.download === "function") {
      const b = await msgObj.download().catch(() => null);
      if (b && Buffer.isBuffer(b) && b.length > 0) return b;
    }

    const realMsg = msgObj.fakeObj
      ? msgObj.fakeObj
      : msgObj.message
        ? msgObj
        : { message: msgObj.msg || msgObj, key: msgObj.key || {} };

    const b = await downloadMediaMessage(
      realMsg,
      "buffer",
      {},
      {
        reuploadRequest: sock?.updateMediaMessage,
        logger: { info: () => {}, error: () => {}, warn: () => {}, debug: () => {} },
      }
    ).catch(() => null);

    if (b && Buffer.isBuffer(b) && b.length > 0) return b;

    if (typeof sock?.downloadMediaMessage === "function") {
      return await sock.downloadMediaMessage(msgObj).catch(() => null);
    }
  } catch (err) {
    console.error("[GET MEDIA BUFFER ERROR]", err.message);
  }
  return null;
};

const sticker = {
  cmd: ["sticker", "stiker", "s", "spack", "stickerpack"],
  category: "sticker",
  desc: "Mengonversi media gambar, video, atau album menjadi stiker / sticker pack",
  exec: async (m, { sock, command, args, query }) => {
    let packName = config.stickerPackName || "~";
    let authorName = config.stickerAuthor || "Lysia";

    const text = String(query || args.join(" ") || "").trim();
    if (text) {
      const parts = text.split("|");
      packName = parts[0]?.trim() || packName;
      authorName = parts[1]?.trim() || authorName;
    }

    let targetMessages = [];

    if (m.quoted) {
      const qId = m.quoted.id || m.quoted.key?.id;
      const qFake = m.quoted.fakeObj || {};
      const qFakeMsg = qFake.message || qFake.msg || {};
      const qMsgObj = m.quoted.message || m.quoted.msg || {};

      const cachedAlbum = qId ? (albumCache?.get?.(qId) || global.albumCache?.get?.(qId)) : null;
      const isExplicitSpackCmd = command === "spack" || command === "stickerpack";

      const isAlbumReply =
        m.quoted.mtype === "albumMessage" ||
        m.quoted.type === "albumMessage" ||
        Boolean(qMsgObj?.albumMessage) ||
        Boolean(qFakeMsg?.albumMessage) ||
        Boolean(m.quoted.albumMessage) ||
        (Array.isArray(m.quoted.messages) && m.quoted.messages.length > 1) ||
        (Array.isArray(m.quoted.medias) && m.quoted.medias.length > 1) ||
        (Array.isArray(m.quoted.album) && m.quoted.album.length > 1) ||
        (Boolean(cachedAlbum?.isAlbum) &&
          (cachedAlbum.parentId === qId || m.quoted.mtype === "albumMessage" || m.quoted.type === "albumMessage" || isExplicitSpackCmd));

      const detectedAlbum = getAlbumMessages(m.from, qId, m.quoted);

      if (isAlbumReply || (detectedAlbum && detectedAlbum.length > 1) || isExplicitSpackCmd) {
        if (detectedAlbum && Array.isArray(detectedAlbum) && detectedAlbum.length > 0) {
          targetMessages = detectedAlbum;
        } else if (cachedAlbum && Array.isArray(cachedAlbum.messages) && cachedAlbum.messages.length > 0) {
          targetMessages = cachedAlbum.messages;
        } else if (Array.isArray(m.quoted.album) && m.quoted.album.length > 0) {
          targetMessages = m.quoted.album;
        } else if (Array.isArray(m.quoted.messages) && m.quoted.messages.length > 0) {
          targetMessages = m.quoted.messages;
        } else if (Array.isArray(m.quoted.medias) && m.quoted.medias.length > 0) {
          targetMessages = m.quoted.medias;
        } else if (qFakeMsg?.albumMessage?.messages || qMsgObj?.albumMessage?.messages) {
          targetMessages = qFakeMsg?.albumMessage?.messages || qMsgObj?.albumMessage?.messages;
        } else {
          targetMessages = [m.quoted];
        }
      } else {
        targetMessages = [m.quoted];
      }
    } else {
      const directAlbum = getAlbumMessages(m.from, m.id, m);
      targetMessages = directAlbum && directAlbum.length > 1 ? directAlbum : [m];
    }

    const unwrapInner = (obj) => {
      let cur = obj;
      for (let d = 0; d < 6 && cur && typeof cur === "object"; d++) {
        if (cur.deviceSentMessage?.message) cur = cur.deviceSentMessage.message;
        else if (cur.ephemeralMessage?.message) cur = cur.ephemeralMessage.message;
        else if (cur.viewOnceMessage?.message) cur = cur.viewOnceMessage.message;
        else if (cur.viewOnceMessageV2?.message) cur = cur.viewOnceMessageV2.message;
        else if (cur.viewOnceMessageV2Extension?.message) cur = cur.viewOnceMessageV2Extension.message;
        else if (cur.documentWithCaptionMessage?.message) cur = cur.documentWithCaptionMessage.message;
        else break;
      }
      return cur;
    };

    const validMediaList = [];
    for (const msg of targetMessages) {
      const msgBody = unwrapInner(msg.message || msg.msg || msg);
      const imgMsg = msgBody?.imageMessage || msg.imageMessage;
      const vidMsg = msgBody?.videoMessage || msg.videoMessage;
      const stcMsg = msgBody?.stickerMessage || msg.stickerMessage;

      const mtype = imgMsg ? "imageMessage" : vidMsg ? "videoMessage" : stcMsg ? "stickerMessage" : msg.mtype || "";

      const mime =
        msgBody.mimetype ||
        msg.mimetype ||
        imgMsg?.mimetype ||
        vidMsg?.mimetype ||
        (mtype === "imageMessage"
          ? "image/jpeg"
          : mtype === "videoMessage"
            ? "video/mp4"
            : mtype === "stickerMessage"
              ? "image/webp"
              : "");

      if (
        /image|video|sticker/.test(mime) ||
        /imageMessage|videoMessage|stickerMessage/.test(mtype) ||
        imgMsg ||
        vidMsg ||
        stcMsg
      ) {
        validMediaList.push({ msgObj: msg, mime: mime || "image/jpeg" });
      }
    }

    if (validMediaList.length === 0) {
      return m.reply(
        res.format(
          m.prefix,
          `${command} [PackName|Author]`,
          ["", "PackName|Author"],
          "• Kirim foto/video dengan caption perintah ini\n" +
          "• Balas (reply) foto/video/stiker dengan perintah ini\n" +
          "• Balas (reply) Album foto/video untuk membuat Sticker Pack (spack) otomatis 📦✨",
          "Membuat stiker atau sticker pack WhatsApp dari gambar/video/album"
        )
      );
    }

    await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } });

    try {
      const stickerBuffers = [];

      for (const { msgObj, mime } of validMediaList) {
        const inner = msgObj.message || msgObj.msg || msgObj;
        if (/video/.test(mime) && (inner.seconds || msgObj.seconds || 0) > 15) continue;

        const buff = await getMediaBuffer(sock, msgObj);
        if (!buff || !Buffer.isBuffer(buff) || buff.length === 0) continue;

        let webpRes = null;
        if (/image/.test(mime)) {
          webpRes = await writeExifImg(buff, { packname: packName, author: authorName }).catch(() => null);
        } else if (/video/.test(mime)) {
          webpRes = await writeExifVid(buff, { packname: packName, author: authorName }).catch(() => null);
        } else if (/sticker|webp/.test(mime)) {
          webpRes = await addExif(buff, packName, authorName).catch(() => buff);
        }

        if (webpRes) {
          let finalWebpBuffer = null;
          if (Buffer.isBuffer(webpRes)) {
            finalWebpBuffer = webpRes;
          } else if (typeof webpRes === "string" && fs.existsSync(webpRes)) {
            finalWebpBuffer = fs.readFileSync(webpRes);
            try { fs.unlinkSync(webpRes); } catch {}
          }

          if (finalWebpBuffer) {
            const info = classifySticker(finalWebpBuffer, inner);
            stickerBuffers.push({ buffer: finalWebpBuffer, ...info });
          }
        }
      }

      if (stickerBuffers.length === 0) {
        await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
        return m.reply(res.error("Gagal mengonversi media menjadi stiker."));
      }

      if (stickerBuffers.length > 1) {
        await sendCustomStickerPack(sock, m.from, stickerBuffers, {
          name: packName,
          publisher: authorName,
          quoted: m,
        });
      } else {
        await sock.sendMessage(
          m.from,
          { sticker: stickerBuffers[0].buffer, isAnimated: Boolean(stickerBuffers[0].isAnimated) },
          { quoted: m }
        );
      }

      await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
    } catch (err) {
      console.error("[STICKER ERROR]", err);
      await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
      return m.reply(res.error(`Terjadi kesalahan saat membuat stiker: ${err.message}`));
    }
  },
};

function formatBytes(bytes) {
  if (!bytes || isNaN(bytes) || bytes === 0) return "0 B";
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${(bytes / Math.pow(k, i)).toFixed(2)} ${sizes[i]}`;
}

function parseTimeToken(token) {
  if (!token) return null;
  const s = String(token).trim().replace(/s$/i, "");
  if (!s) return null;
  if (s.includes(":")) {
    const parts = s.split(":").map((p) => Number(p));
    if (parts.some((n) => !Number.isFinite(n) || n < 0)) return null;
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    return null;
  }
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function fmtSec(sec) {
  const s = Math.max(0, Number(sec) || 0);
  const m = Math.floor(s / 60);
  const rem = s - m * 60;
  const remStr = Number.isInteger(rem) ? String(rem).padStart(2, "0") : rem.toFixed(2).replace(/\.?0+$/, "").padStart(2, "0");
  return m > 0 ? `${m}:${remStr}` : `${Number(s.toFixed(2))}s`;
}

export function parseCropArgs(args = []) {
  const rawArgs = args.join(" ").trim().toLowerCase();
  const asSticker = /(?:^|\s)(-s|--sticker|stiker)(?:\s|$)/i.test(rawArgs);
  const asPtt = /(?:^|\s)(-vn|--vn|ptt)(?:\s|$)/i.test(rawArgs);

  // Strip known flags before matching time/range so `-s` or `-vn` never collide with `-` range
  const cleaned = rawArgs
    .replace(/(?:^|\s)(?:-s|--sticker|stiker|-vn|--vn|ptt)(?=\s|$)/gi, " ")
    .replace(/\s+/g, " ")
    .trim();

  let startTime = null;
  let endTime = null;
  let targetDuration = null;
  let isRange = false;

  const timePat = "(?:\\d{1,2}:)?\\d{1,2}:\\d{2}(?:\\.\\d+)?|\\d+(?:\\.\\d+)?s?";
  const rangeMatch = cleaned.match(new RegExp(`(${timePat})\\s*[-~]\\s*(${timePat})?`, "i"));

  if (rangeMatch && rangeMatch[1]) {
    let s = parseTimeToken(rangeMatch[1]);
    let e = rangeMatch[2] ? parseTimeToken(rangeMatch[2]) : null;
    if (s !== null) {
      if (e !== null) {
        if (s > e) [s, e] = [e, s];
        startTime = s;
        endTime = e;
        targetDuration = Math.max(0.1, e - s);
        isRange = true;
      } else {
        // Open-ended range like `1:05-` -> cut from 1:05 to end
        startTime = s;
        isRange = true;
      }
    }
  } else {
    const singleMatch = cleaned.match(new RegExp(`(?:^|\\s)(${timePat})(?:\\s|$)`, "i"));
    if (singleMatch) {
      const val = parseTimeToken(singleMatch[1]);
      if (val !== null && val > 0) {
        startTime = 0;
        endTime = val;
        targetDuration = val;
      }
    }
  }

  return { asSticker, asPtt, startTime, endTime, targetDuration, isRange };
}

const crop = {
  cmd: ["crop", "square", "kotak", "cropcenter", "crop11", "cut", "trim", "potong"],
  category: "media",
  desc: "Crop foto/video jadi kotak 1:1 dan potong durasi video atau audio",
  exec: async (m, { sock, args, command }) => {
    const q = m.quoted || m;
    const msg = q.msg || q;
    const mime = msg.mimetype || q.mimetype || "";
    const mtype = q.type || q.mtype || "";

    const isImage = mime.startsWith("image/") && mime !== "image/webp" || mtype === "imageMessage";
    const isVideo = mime.startsWith("video/") || mtype === "videoMessage";
    const isSticker = mime === "image/webp" || mtype === "stickerMessage";
    const isAudio =
      mime.startsWith("audio/") ||
      mtype === "audioMessage" ||
      (mtype === "documentMessage" && mime.startsWith("audio/"));

    if (!isImage && !isVideo && !isSticker && !isAudio) {
      return m.reply(
        res.format(
          m.prefix,
          `${command} [durasi / rentang] [-s]`,
          [
            "(reply foto/video → kotak 1:1)",
            "10 (potong 10 detik awal — video/audio)",
            "0:30-1:00 (potong rentang waktu — video/audio)",
            "5-12 -s (potong + jadikan stiker)",
          ],
          "Reply foto, stiker, video, atau audio/VN. Format waktu: detik (`10`, `5-15`, `5-10.5`) atau menit (`0:30-1:00`, `1:05-`). Opsi: `-s` jadi stiker, `-vn` kirim audio sebagai voice note.",
          "Crop Kotak 1:1 & Potong Video / Audio"
        )
      );
    }

    const { asSticker, asPtt, startTime, endTime, targetDuration, isRange } = parseCropArgs(args);

    if (isAudio && startTime === null && targetDuration === null) {
      return m.reply(
        res.format(
          m.prefix,
          `${command} <durasi / rentang> [-vn]`,
          ["30", "0:30-1:00", "1:05-"],
          "Masukkan durasi atau rentang waktu untuk memotong audio (contoh: `0:30-1:00` atau `30`). Tambah `-vn` untuk kirim sebagai voice note.",
          "Potong Audio / Voice Note"
        )
      );
    }

    const packName = config.stickerPackName || "~";
    const authorName = config.stickerAuthor || "Lysia";

    await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } });

    try {
      const buffer = await getMediaBuffer(sock, q);
      if (!buffer || !buffer.length) throw new Error("Gagal mengunduh berkas media target.");

      if (isAudio) {
        const sendAsPtt = asPtt || Boolean(msg?.ptt);
        const tmpIn = createTemp("in_audio.bin");
        const tmpOut = createTemp(sendAsPtt ? "out_audio.ogg" : "out_audio.mp3");
        await fsp.writeFile(tmpIn, buffer);

        try {
          await new Promise((resolve, reject) => {
            const cmd = ffmpeg(tmpIn);
            if (startTime !== null && startTime > 0) cmd.inputOptions(["-ss", String(startTime)]);
            const outOpts = [];
            if (targetDuration && targetDuration > 0) outOpts.push("-t", String(targetDuration));
            if (sendAsPtt) {
              outOpts.push("-vn", "-c:a", "libopus", "-b:a", "64k", "-ac", "1", "-ar", "48000");
            } else {
              outOpts.push("-vn", "-c:a", "libmp3lame", "-b:a", "128k", "-ar", "44100", "-ac", "2");
            }
            cmd.outputOptions(outOpts).save(tmpOut).on("end", resolve).on("error", reject);
          });

          const cutBuf = await fsp.readFile(tmpOut);
          if (!cutBuf.length) throw new Error("Hasil potongan audio kosong (cek rentang waktu tidak melebihi durasi audio).");

          await sock.sendMessage(
            m.from,
            {
              audio: cutBuf,
              mimetype: sendAsPtt ? "audio/ogg; codecs=opus" : "audio/mpeg",
              ptt: sendAsPtt,
            },
            { quoted: m }
          );
        } finally {
          cleanup(tmpIn, tmpOut);
        }
      } else if ((isImage && !isVideo) || isSticker) {
        const meta = await sharp(buffer, { animated: true }).metadata().catch(() => ({}));
        const width = meta.width || 0;
        const height = meta.height || 0;
        const isAnimated = (meta.pages || 1) > 1;

        if (isAnimated) {
          const wantSticker = asSticker || isSticker;
          const tmpIn = createTemp("in_anim.webp");
          const tmpOut = createTemp(wantSticker ? "out_anim.webp" : "out_anim.mp4");
          await fsp.writeFile(tmpIn, buffer);

          try {
            await new Promise((resolve, reject) => {
              const cmd = ffmpeg(tmpIn);
              if (startTime !== null && startTime > 0) cmd.inputOptions(["-ss", String(startTime)]);
              const outOpts = [];
              if (targetDuration && targetDuration > 0) outOpts.push("-t", String(targetDuration));
              if (wantSticker) {
                outOpts.push(
                  "-vf", "crop=min(iw\\,ih):min(iw\\,ih),scale=512:512,format=rgba,setsar=1",
                  "-c:v", "libwebp", "-lossless", "0", "-q:v", "75", "-loop", "0", "-an"
                );
              } else {
                outOpts.push(
                  "-vf", "crop=trunc(min(iw\\,ih)/2)*2:trunc(min(iw\\,ih)/2)*2,setsar=1",
                  "-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "faster", "-an", "-movflags", "+faststart"
                );
              }
              cmd.outputOptions(outOpts).save(tmpOut).on("end", resolve).on("error", reject);
            });

            const croppedBuf = await fsp.readFile(tmpOut);
            if (wantSticker) {
              const finalSticker = await addExif(croppedBuf, packName, authorName);
              await sock.sendMessage(m.from, { sticker: finalSticker, isAnimated: true }, { quoted: m });
            } else {
              let caption = `*CROP MEDIA SELESAI*\n> • Tipe: GIF Animasi\n> • Rasio: Kotak 1:1 (Tengah)`;
              if (isRange && startTime !== null) {
                caption += `\n> • Rentang: ${fmtSec(startTime)} – ${endTime !== null ? fmtSec(endTime) : "akhir"}`;
              } else if (targetDuration) {
                caption += `\n> • Durasi: ${fmtSec(targetDuration)}`;
              }
              await sock.sendMessage(m.from, { video: croppedBuf, gifPlayback: true, caption }, { quoted: m });
            }
          } finally {
            cleanup(tmpIn, tmpOut);
          }
        } else {
          const side = Math.min(width, height) || 512;
          const croppedBuf = await sharp(buffer).rotate().resize(side, side, { fit: "cover", position: "center" }).toBuffer();

          if (asSticker || isSticker) {
            const finalSticker = await writeExifImg(croppedBuf, { packname: packName, author: authorName });
            await sock.sendMessage(m.from, { sticker: finalSticker, isAnimated: false }, { quoted: m });
          } else {
            const caption =
              `*CROP MEDIA SELESAI*\n` +
              `> • Tipe    : Gambar\n` +
              `> • Dimensi : ${width}x${height} ➔ ${side}x${side} (1:1)\n` +
              `> • Ukuran  : ${formatBytes(croppedBuf.length)}`;

            await sock.sendMessage(m.from, { image: croppedBuf, caption }, { quoted: m });
          }
        }
      } else if (isVideo) {
        const tmpIn = createTemp("in_crop.mp4");
        const tmpOut = createTemp(asSticker ? "out_crop.webp" : "out_crop.mp4");
        await fsp.writeFile(tmpIn, buffer);

        try {
          await new Promise((resolve, reject) => {
            const cmd = ffmpeg(tmpIn);
            if (startTime !== null && startTime > 0) cmd.inputOptions(["-ss", String(startTime)]);
            const ffOpts = [];
            if (targetDuration && targetDuration > 0) {
              ffOpts.push("-t", String(asSticker ? Math.min(targetDuration, 8) : targetDuration));
            } else if (asSticker) {
              ffOpts.push("-t", "7");
            }
            if (asSticker) {
              ffOpts.push(
                "-vf", "fps=10,crop=min(iw\\,ih):min(iw\\,ih),scale=512:512,format=rgba,setsar=1",
                "-c:v", "libwebp", "-lossless", "0", "-q:v", "45", "-loop", "0", "-an"
              );
            } else {
              ffOpts.push(
                "-vf", "crop=trunc(min(iw\\,ih)/2)*2:trunc(min(iw\\,ih)/2)*2,setsar=1",
                "-vcodec", "libx264", "-pix_fmt", "yuv420p", "-preset", "faster", "-acodec", "aac", "-b:a", "128k", "-movflags", "+faststart"
              );
            }
            cmd.outputOptions(ffOpts).save(tmpOut).on("end", resolve).on("error", reject);
          });

          const croppedBuf = await fsp.readFile(tmpOut);
          if (asSticker) {
            const finalSticker = await addExif(croppedBuf, packName, authorName);
            await sock.sendMessage(m.from, { sticker: finalSticker, isAnimated: true }, { quoted: m });
          } else {
            let caption = `*CROP MEDIA SELESAI*\n> • Tipe  : Video\n> • Rasio : Kotak 1:1 (Tengah)`;
            if (isRange && startTime !== null) {
              caption += `\n> • Rentang: ${fmtSec(startTime)} – ${endTime !== null ? fmtSec(endTime) : "akhir"}`;
            } else if (targetDuration) {
              caption += `\n> • Durasi : ${fmtSec(targetDuration)}`;
            }
            await sock.sendMessage(m.from, { video: croppedBuf, caption }, { quoted: m });
          }
        } finally {
          cleanup(tmpIn, tmpOut);
        }
      }

      await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
    } catch (err) {
      console.error("[CROP_ERR]", err);
      await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
      return m.reply(res.error(`Gagal memproses crop/potong media: ${err.message}`));
    }
  },
};

export default [sticker, crop];

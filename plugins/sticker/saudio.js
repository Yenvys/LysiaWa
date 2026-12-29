/**
 * plugins/tools/saudio.js
 * Membuat stiker gambar/GIF bersuara (Audio Sticker) dengan sistem sesi interaktif
 */

import { prepareWAMessageMedia } from "baileys";
import { randomBytes } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import fsSync from "node:fs";
import path from "node:path";
import ffmpegInstaller from "@ffmpeg-installer/ffmpeg";
import { config } from "../../src/config.js";
import { res } from "../../src/response.js";
import DATA_PATHS from "../../src/paths.js";
import { store, audioStickerCache, ensureAudioStickerPatched, unwrapContainerMessage } from "../../src/helper.js";
import { addExif, imageToWebp } from "../../src/lib/webp.js";
import {
  isBufferBlacklisted,
  checkMessageAudioBlacklist,
} from "../../src/lib/audioBlacklist.js";

const execFileAsync = promisify(execFile);
const ffmpegPath = ffmpegInstaller?.path || "ffmpeg";
const MAX_AUDIO_DURATION = 36;
const SESSION_SECONDS = 60;

const tempDir = DATA_PATHS.tmpDir;
if (!fsSync.existsSync(tempDir)) {
  fsSync.mkdirSync(tempDir, { recursive: true });
}

if (!globalThis.__audioStickerSessions) {
  globalThis.__audioStickerSessions = new Map();
}
const sessions = globalThis.__audioStickerSessions;

function getSessionKey(m) {
  const chat = m.from || m.chat || "";
  const sender = m.sender || "";
  return `${chat}:${sender}`;
}

function clearUserSession(key) {
  const existing = sessions.get(key);
  if (existing?.timer) clearTimeout(existing.timer);
  sessions.delete(key);
}

function detectMediaInfo(node) {
  if (!node) return { kind: null, mime: "", seconds: 0, mediaObj: null, dlType: null };

  const container = unwrapContainerMessage(node.message || node.fakeObj?.message || {});
  const mtype =
    node.type ||
    node.mtype ||
    Object.keys(container).find((k) =>
      /imageMessage|videoMessage|stickerMessage|audioMessage|documentMessage/i.test(k)
    ) ||
    "";

  const directMsg =
    node.msg && typeof node.msg === "object" && (node.msg.mediaKey || node.msg.url || node.msg.directPath || node.msg.mimetype)
      ? node.msg
      : null;

  const mediaObj =
    directMsg ||
    container[mtype] ||
    container.videoMessage ||
    container.imageMessage ||
    container.stickerMessage ||
    container.audioMessage ||
    container.documentMessage ||
    (node.mediaKey || node.url || node.directPath ? node : null);

  const mime = String(node.mimetype || mediaObj?.mimetype || "").toLowerCase();
  const seconds = Number(mediaObj?.seconds || node.seconds || node.msg?.seconds || 0);

  if (/video/i.test(mime) || /videoMessage/i.test(mtype)) {
    const dlType = /documentMessage/i.test(mtype) ? "document" : "video";
    return { kind: "video", mime: mime || "video/mp4", seconds, mediaObj, dlType };
  }
  if (/webp/i.test(mime) || /stickerMessage/i.test(mtype)) {
    const isAnim = Boolean(mediaObj?.isAnimated);
    return { kind: "webp", mime: "image/webp", seconds, isAnimated: isAnim, mediaObj, dlType: "sticker" };
  }
  if (/image/i.test(mime) || /imageMessage/i.test(mtype)) {
    const dlType = /documentMessage/i.test(mtype) ? "document" : "image";
    return { kind: "image", mime: mime || "image/jpeg", seconds: 0, mediaObj, dlType };
  }
  if (/audio|ogg|opus|mpeg|mp3|wav|m4a|aac/i.test(mime) || /audioMessage/i.test(mtype)) {
    const dlType = /documentMessage/i.test(mtype) ? "document" : "audio";
    return { kind: "audio", mime: mime || "audio/mpeg", seconds, mediaObj, dlType };
  }
  return { kind: null, mime: "", seconds: 0, mediaObj: null, dlType: null };
}

function isWebpAnimated(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 22) return false;
  if (buf.toString("ascii", 12, 16) === "VP8X" && (buf[20] & 0x02) !== 0) return true;
  return buf.includes(Buffer.from("ANIM"));
}

function parseDurationFromStderr(stderr) {
  const match = String(stderr || "").match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
  if (!match) return 0;
  return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
}

async function videoBufferToAnimatedWebp(buffer, shouldCrop = false, videoSeconds = 0) {
  const tmpId = randomBytes(6).toString("hex");
  const inPath = path.join(tempDir, `as_vid_${tmpId}.mp4`);
  const outPath = path.join(tempDir, `as_out_${tmpId}.webp`);

  const vf = shouldCrop
    ? `crop=min(iw\\,ih):min(iw\\,ih),scale=512:512,format=rgba,setsar=1`
    : `scale=512:512:force_original_aspect_ratio=decrease,format=rgba,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=#00000000,setsar=1`;

  const encodeAttempt = async (fps, qv, duration) => {
    await execFileAsync(ffmpegPath, [
      "-y",
      "-i", inPath,
      "-t", String(duration),
      "-vf", `fps=${fps},${vf}`,
      "-c:v", "libwebp",
      "-lossless", "0",
      "-compression_level", "6",
      "-q:v", String(qv),
      "-loop", "0",
      "-preset", "picture",
      "-an",
      "-vsync", "0",
      outPath,
    ]);
    return await fs.readFile(outPath);
  };

  try {
    await fs.writeFile(inPath, buffer);

    let realDuration = Number(videoSeconds) || 0;
    if (realDuration <= 0) {
      try {
        await execFileAsync(ffmpegPath, ["-i", inPath]);
      } catch (e) {
        realDuration = parseDurationFromStderr(e?.stderr);
      }
    }

    // Maksimalkan durasi animasi stiker: jika video >= 10s, targetkan 10-12 detik
    const targetDur = realDuration > 0 ? Math.min(realDuration, 12) : 10;

    const profiles = [];
    if (targetDur >= 10) {
      profiles.push(
        { dur: targetDur, fps: 10, qv: 45 },
        { dur: targetDur, fps: 8, qv: 35 },
        { dur: 10, fps: 10, qv: 40 },
        { dur: 10, fps: 8, qv: 30 },
        { dur: 10, fps: 6, qv: 24 },
        { dur: 8, fps: 6, qv: 20 },
        { dur: 7, fps: 6, qv: 16 }
      );
    } else {
      profiles.push(
        { dur: targetDur, fps: 10, qv: 50 },
        { dur: targetDur, fps: 8, qv: 36 },
        { dur: targetDur, fps: 6, qv: 24 },
        { dur: targetDur, fps: 5, qv: 16 }
      );
    }

    let webp = null;
    for (const p of profiles) {
      webp = await encodeAttempt(p.fps, p.qv, p.dur);
      if (webp && webp.length <= 880 * 1024) break;
    }
    return webp;
  } finally {
    await fs.unlink(inPath).catch(() => { });
    await fs.unlink(outPath).catch(() => { });
  }
}

async function buildStickerWithExif(buffer, kind, packname, author, shouldCrop = false, videoSeconds = 0) {
  let rawWebp = buffer;
  if (kind === "video") {
    rawWebp = await videoBufferToAnimatedWebp(buffer, shouldCrop, videoSeconds);
  } else if (kind === "image") {
    rawWebp = await imageToWebp(buffer, shouldCrop);
  }
  return await addExif(rawWebp, packname, author);
}

function parseFfmpegDuration(stderrText) {
  const matches = [...String(stderrText || "").matchAll(/time=(\d+):(\d+):(\d+(?:\.\d+)?)/g)];
  if (!matches.length) return 0;
  const last = matches[matches.length - 1];
  const sec = Number(last[1]) * 3600 + Number(last[2]) * 60 + Number(last[3]);
  return Number.isFinite(sec) ? sec : 0;
}

function generateWaveform(seedBuf, length = 64) {
  const wf = Buffer.alloc(length);
  for (let i = 0; i < length; i++) {
    const b = seedBuf && seedBuf.length ? seedBuf[(i * 19 + 7) % seedBuf.length] : i * 11;
    wf[i] = 18 + (b % 76);
  }
  return wf;
}

async function convertToOggOpus(buffer, ext = "mp3") {
  const tmpId = randomBytes(6).toString("hex");
  const inPath = path.join(tempDir, `ptt_in_${tmpId}.${ext}`);
  const outPath = path.join(tempDir, `ptt_out_${tmpId}.ogg`);
  try {
    await fs.writeFile(inPath, buffer);
    const { stderr } = await execFileAsync(ffmpegPath, [
      "-y",
      "-i", inPath,
      "-vn",
      "-map", "0:a:0",
      "-t", String(MAX_AUDIO_DURATION),
      "-af", "aresample=48000:async=1:first_pts=0",
      "-c:a", "libopus",
      "-b:a", "48k",
      "-vbr", "on",
      "-compression_level", "10",
      "-ac", "1",
      "-ar", "48000",
      "-application", "audio",
      "-avoid_negative_ts", "make_zero",
      "-f", "ogg",
      outPath,
    ]);
    const oggBuffer = await fs.readFile(outPath);
    if (!oggBuffer || oggBuffer.length < 200) {
      throw new Error("Jalur audio kosong atau terlalu pendek.");
    }
    const realSeconds = parseFfmpegDuration(stderr);
    return { oggBuffer, realSeconds };
  } finally {
    await fs.unlink(inPath).catch(() => { });
    await fs.unlink(outPath).catch(() => { });
  }
}

async function buildAudioMessageFromBuffer(sock, buffer, ext, fallbackSeconds = 0) {
  const { oggBuffer, realSeconds } = await convertToOggOpus(buffer, ext);

  const blOgg = isBufferBlacklisted(oggBuffer);
  if (blOgg && blOgg.isBlacklisted) {
    throw new Error(`Audio ini masuk dalam daftar blacklist (${blOgg.note}).`);
  }

  const { audioMessage } = await prepareWAMessageMedia(
    { audio: oggBuffer, mimetype: "audio/ogg; codecs=opus", ptt: true },
    { upload: sock.waUploadToServer }
  );

  const chosenSec = realSeconds > 0 ? realSeconds : fallbackSeconds > 0 ? fallbackSeconds : 5;
  const finalSeconds = Math.max(1, Math.min(MAX_AUDIO_DURATION, Math.round(chosenSec)));

  audioMessage.seconds = finalSeconds;
  audioMessage.ptt = true;
  audioMessage.mimetype = "audio/ogg; codecs=opus";
  if (!audioMessage.waveform || !audioMessage.waveform.length) {
    audioMessage.waveform = generateWaveform(oggBuffer);
  }

  return audioMessage;
}

async function sendCombinedAudioSticker(sock, chat, stickerBuffer, isAnimated, audioMsg) {
  await ensureAudioStickerPatched();

  const prepared = await prepareWAMessageMedia(
    { sticker: stickerBuffer, isAnimated },
    { upload: sock.waUploadToServer }
  );

  prepared.stickerMessage.isAnimated = Boolean(isAnimated);
  prepared.stickerMessage.audioMessage = audioMsg;

  const payload = {
    _proto_: prepared,
    audioStickerMessage: { message: prepared },
    messageContextInfo: { messageSecret: randomBytes(32) },
  };
  Object.setPrototypeOf(payload, prepared);

  const sentId = await sock.relayMessage(chat, payload, {});
  const msgId = typeof sentId === "string" ? sentId : sentId?.id;

  try {
    const sha = prepared.stickerMessage?.fileSha256;
    const shaHex = sha
      ? Buffer.isBuffer(sha)
        ? sha.toString("hex")
        : Buffer.from(sha, "base64").toString("hex")
      : null;

    const cacheEntry = {
      msgId,
      stickerMessage: prepared.stickerMessage,
      audioMessage: audioMsg,
      stickerBuffer,
      isAnimated: Boolean(isAnimated),
      timestamp: Date.now(),
    };

    if (msgId) {
      store.messages.set(msgId, payload);
      store.rawMessages.set(msgId, {
        key: { remoteJid: chat, id: msgId, fromMe: true },
        message: payload,
      });
      audioStickerCache.set(msgId, cacheEntry);
    }
    if (shaHex) {
      audioStickerCache.set(shaHex, cacheEntry);
    }
  } catch (e) {
    console.error("[CACHE AUDIO STICKER ERROR]", e.message);
  }
}

function startStickerSession({ m, sock, stickerBuffer, isAnimated, packname, author, usedPrefix, command, notice = "" }) {
  const key = getSessionKey(m);
  clearUserSession(key);

  const timer = setTimeout(() => {
    if (sessions.has(key)) {
      sessions.delete(key);
      if (sock?.sendMessage) {
        sock.sendMessage(
          m.from,
          {
            text: `⏰ *SESI AUDIO STICKER BERAKHIR*\n> _Waktu tunggu ${SESSION_SECONDS} detik telah habis. Silakan kirim ulang foto jika ingin membuat Audio Sticker._`,
          },
          { quoted: m }
        ).catch(() => { });
      }
    }
  }, SESSION_SECONDS * 1000);

  sessions.set(key, {
    stickerBuffer,
    isAnimated,
    packname,
    author,
    expiresAt: Date.now() + SESSION_SECONDS * 1000,
    processing: false,
    timer,
  });

  let replyMsg =
    `*✦ SESI AUDIO STICKER AKTIF ✦*\n` +
    `_Media stiker berhasil disimpan ke dalam sesi sementara._\n\n` +
    `*Detail Sesi:*\n` +
    `> • *Pack:* ${packname}\n` +
    `> • *Author:* ${author}\n` +
    `> • *Tipe:* ${isAnimated ? "Animated GIF" : "Static Image"}\n` +
    `> • *Batas Durasi:* ${MAX_AUDIO_DURATION} Detik\n` +
    `> • *Waktu Tunggu:* ${SESSION_SECONDS} Detik\n`;

  if (notice) {
    replyMsg += `${notice}\n`;
  }

  replyMsg +=
    `\n*Langkah Selanjutnya:*\n` +
    `> 1. Kirim *Audio MP3 / Voice Note / Video* langsung ke chat ini\n` +
    `> 2. Atau *Reply Audio / Voice Note / Video* dengan \`${usedPrefix}${command}\`\n` +
    `> 3. Ketik \`${usedPrefix}${command} batal\` untuk membatalkan`;

  return m.reply(replyMsg);
}

async function consumeSessionWithAudio(m, sock, session, audioNode, audioInfo) {
  const key = getSessionKey(m);
  session.processing = true;
  await m.react("⏳");

  try {
    const audioBuf = await audioNode.download();
    if (!audioBuf || !audioBuf.length) {
      throw new Error("Gagal mengunduh file audio/video.");
    }

    const blCheck = checkMessageAudioBlacklist(audioNode) || isBufferBlacklisted(audioBuf);
    if (blCheck && blCheck.isBlacklisted) {
      clearUserSession(key);
      await m.react("❌");
      return m.reply(res.error(`Audio ini dilarang karena masuk dalam daftar blacklist (${blCheck.note}). Pembuatan Audio Sticker dibatalkan.`));
    }

    const ext =
      audioInfo.kind === "video"
        ? "mp4"
        : /ogg|opus/i.test(audioInfo.mime)
          ? "ogg"
          : /mp4|m4a|aac/i.test(audioInfo.mime)
            ? "m4a"
            : "mp3";

    const audioMsg = await buildAudioMessageFromBuffer(
      sock,
      audioBuf,
      ext,
      audioInfo.seconds
    );

    await sendCombinedAudioSticker(
      sock,
      m.from,
      session.stickerBuffer,
      session.isAnimated,
      audioMsg
    );

    clearUserSession(key);
    await m.react("✅");
  } catch (err) {
    session.processing = false;
    console.error("[AUDIOSTICKER SESSION ERROR]", err);
    await m.react("❌");
    await m.reply(res.error(`Gagal menggabungkan suara ke stiker: ${err?.message || String(err)}`));
  }
}

export default {
  cmd: ["stickeraudio", "saudio", "audiosticker", "sa"],
  category: "sticker",
  desc: "Membuat stiker gambar atau GIF bersuara (Audio Sticker) audio maks 36 detik & animasi s.d. 10-12 detik",

  exec: async (m, { sock, command, args, query }) => {
    const key = getSessionKey(m);
    const activeSession = sessions.get(key);
    const rawText = String(query || args.join(" ") || "").trim();

    if (/^(batal|cancel|stop)$/i.test(rawText)) {
      if (!activeSession) return m.reply(res.warn("Tidak ada sesi Audio Sticker yang sedang aktif."));
      clearUserSession(key);
      await m.react("✅");
      return m.reply(res.success("Sesi Audio Sticker berhasil dibatalkan."));
    }

    const ownInfo = detectMediaInfo(m);
    const quoted = m.quoted;
    const quotedInfo = detectMediaInfo(quoted);

    const hasOwnVisual = ownInfo.kind === "video" || ownInfo.kind === "image" || ownInfo.kind === "webp";
    const hasQuotedVisual = quotedInfo.kind === "video" || quotedInfo.kind === "image" || quotedInfo.kind === "webp";
    const hasOwnAudio = ownInfo.kind === "audio";
    const hasQuotedAudio = quotedInfo.kind === "audio";

    // Jika sedang dalam sesi dan user mengirim/reply audio dengan command
    if (activeSession && !activeSession.processing && (hasOwnAudio || hasQuotedAudio) && !hasOwnVisual) {
      const targetAudioNode = hasOwnAudio ? m : quoted;
      const targetAudioInfo = hasOwnAudio ? ownInfo : quotedInfo;
      return await consumeSessionWithAudio(m, sock, activeSession, targetAudioNode, targetAudioInfo);
    }

    // Jika tidak ada media visual dan tidak ada audio
    if (!hasOwnVisual && !hasQuotedVisual && !hasOwnAudio && !hasQuotedAudio) {
      if (activeSession) {
        const remSec = Math.max(1, Math.ceil((activeSession.expiresAt - Date.now()) / 1000));
        return m.reply(
          `⏳ *SESI MASIH AKTIF (${remSec} DETIK)*\n\n` +
          `Silakan kirim *Audio MP3 / Voice Note* atau reply sebuah audio dengan \`${m.prefix}${command}\`.\n` +
          `Ketik \`${m.prefix}${command} batal\` untuk membatalkan sesi.`
        );
      }

      return m.reply(
        res.format(
          m.prefix,
          `${command} [PackName|Author] [crop]`,
          [
            "(kirim / reply foto atau video)",
            "crop",
            "PackName|Author",
            "PackName|Author crop",
          ],
          "Kirim atau reply foto/video (durasi audio > 36 detik otomatis dipotong, animasi maks 10-12 detik).\n" +
          "• Tambahkan `crop` atau `-c` agar foto/video lonjong di-crop kotak 1:1\n" +
          "• Jika foto statis, kirim/reply audio setelah bot membuka sesi",
          "Buat Stiker Gambar / GIF Bersuara (Audio Sticker)"
        )
      );
    }

    // Jika hanya audio tapi belum ada visual dan tidak ada sesi
    if (!hasOwnVisual && !hasQuotedVisual && (hasOwnAudio || hasQuotedAudio)) {
      return m.reply(
        res.format(
          m.prefix,
          command,
          "",
          "Kirim atau reply Foto/Stiker terlebih dahulu, lalu bot akan membuka sesi untuk memasukkan audio ini",
          "Foto atau Stiker belum dipilih",
        ),
      );
    }

    await m.react("⏳");

    try {
      await ensureAudioStickerPatched();

      let parsedText = rawText;
      let shouldCrop = false;
      if (/\b(--crop|-c|crop|kotak|square)\b/i.test(parsedText)) {
        shouldCrop = true;
        parsedText = parsedText.replace(/\b(--crop|-c|crop|kotak|square)\b/gi, "").trim();
      }

      const [customPack, customAuth] = parsedText.includes("|")
        ? parsedText.split("|").map((s) => s.trim())
        : [parsedText, ""];

      const packname = customPack || config.stickerPackName || "~";
      const author = customAuth || config.stickerAuthor || "Lysia";

      const visualNode = hasOwnVisual ? m : quoted;
      const visualInfo = hasOwnVisual ? ownInfo : quotedInfo;
      const isVideo = visualInfo.kind === "video";
      const videoSeconds = visualInfo.seconds || 0;

      let durationNotice = "";
      if (isVideo && videoSeconds > MAX_AUDIO_DURATION) {
        durationNotice = `*Catatan :* _Durasi audio video (${Math.round(videoSeconds)}s) otomatis dipotong ke ${MAX_AUDIO_DURATION}s agar sesuai batas WhatsApp._`;
      }

      const visualData = await visualNode.download();
      if (!visualData || !visualData.length) {
        throw new Error("Gagal mengunduh media foto/video.");
      }

      const stickerBuffer = await buildStickerWithExif(visualData, visualInfo.kind, packname, author, shouldCrop, videoSeconds);
      const isAnimated = isVideo || isWebpAnimated(stickerBuffer);

      // Kasus: Visual + Quoted Audio (Sekaligus langsung jadi)
      if (hasOwnVisual && hasQuotedAudio) {
        const blDirect = checkMessageAudioBlacklist(quoted);
        if (blDirect && blDirect.isBlacklisted) {
          await m.react("❌");
          return m.reply(res.error(`Audio ini dilarang karena masuk dalam daftar blacklist (${blDirect.note}). Pembuatan Audio Sticker ditolak!`));
        }

        const audioBuf = await quoted.download();
        if (!audioBuf || !audioBuf.length) throw new Error("Gagal mengunduh audio yang di-reply.");

        const blBuf = isBufferBlacklisted(audioBuf);
        if (blBuf && blBuf.isBlacklisted) {
          await m.react("❌");
          return m.reply(res.error(`Audio ini dilarang karena masuk dalam daftar blacklist (${blBuf.note}). Pembuatan Audio Sticker ditolak!`));
        }

        const ext = /ogg|opus/i.test(quotedInfo.mime) ? "ogg" : /mp4|m4a|aac/i.test(quotedInfo.mime) ? "m4a" : "mp3";
        const audioMsg = await buildAudioMessageFromBuffer(sock, audioBuf, ext, quotedInfo.seconds);
        await sendCombinedAudioSticker(sock, m.from, stickerBuffer, isAnimated, audioMsg);
        clearUserSession(key);
        await m.react("✅");
        if (durationNotice) await m.reply(durationNotice);
        return;
      }

      // Kasus: Video (Mencoba ekstrak audio langsung dari file video)
      if (isVideo) {
        const blVid = isBufferBlacklisted(visualData);
        if (blVid && blVid.isBlacklisted) {
          await m.react("❌");
          return m.reply(res.error(`Audio dalam video ini masuk dalam daftar blacklist (${blVid.note}). Pembuatan Audio Sticker ditolak!`));
        }
        try {
          const audioMsg = await buildAudioMessageFromBuffer(sock, visualData, "mp4", videoSeconds);
          await sendCombinedAudioSticker(sock, m.from, stickerBuffer, true, audioMsg);
          clearUserSession(key);
          await m.react("✅");
          if (durationNotice) await m.reply(durationNotice);
          return;
        } catch {
          await m.react("⏳");
          return startStickerSession({
            m,
            sock,
            stickerBuffer,
            isAnimated: true,
            packname,
            author,
            usedPrefix: m.prefix,
            command,
            notice: durationNotice,
          });
        }
      }

      // Kasus: Foto / Gambar / Webp statis -> Membuka sesi interaktif
      return startStickerSession({
        m,
        sock,
        stickerBuffer,
        isAnimated,
        packname,
        author,
        usedPrefix: m.prefix,
        command,
        notice: durationNotice,
      });
    } catch (e) {
      console.error("[AUDIOSTICKER ERROR]", e);
      await m.react("❌");
      await m.reply(res.error(`Gagal memproses media: ${e?.message || String(e)}`));
    }
  },

  after: async (m, { sock, handler }) => {
    if (!m || m.fromMe) return false;
    const key = getSessionKey(m);
    const session = sessions.get(key);
    if (!session || session.processing) return false;

    if (Date.now() > session.expiresAt) {
      clearUserSession(key);
      return false;
    }

    const bodyText = String(m.body || "").trim();

    // Jika user mengetik batal/cancel tanpa prefix saat sesi aktif
    if (/^(batal|cancel|stop)$/i.test(bodyText)) {
      clearUserSession(key);
      await m.react("✅");
      await m.reply(res.success("Sesi Audio Sticker berhasil dibatalkan."));
      return true;
    }

    // Jika diawali prefix command bot lain, jangan diintercept sebagai audio
    const sortedPrefixes = handler?.prefix || [".", "/"];
    const hasPrefix = sortedPrefixes.some((p) => p && bodyText.startsWith(p));
    if (hasPrefix) {
      return false;
    }

    const ownInfo = detectMediaInfo(m);
    const quoted = m.quoted;
    const quotedInfo = detectMediaInfo(quoted);

    const isDirectAudio = ownInfo.kind === "audio" || ownInfo.kind === "video";
    const isReplyToAudio = !bodyText && (quotedInfo.kind === "audio" || quotedInfo.kind === "video");

    if (!isDirectAudio && !isReplyToAudio) return false;

    const targetNode = isDirectAudio ? m : quoted;
    const targetInfo = isDirectAudio ? ownInfo : quotedInfo;

    await consumeSessionWithAudio(m, sock, session, targetNode, targetInfo);
    return true;
  },
};

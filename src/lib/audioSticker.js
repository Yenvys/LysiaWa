import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import {
  downloadContentFromMessage,
  downloadMediaMessage,
  encodeNewsletterMessage,
  generateMessageIDV2,
  getRawMediaUploadData,
  MEDIA_PATH_MAP,
  prepareWAMessageMedia,
  proto,
} from "baileys";
import {
  audioStickerCache,
  ensureAudioStickerPatched,
  getRawMessageFromStoreById,
  store,
} from "../helper.js";

// Register dedicated WhatsApp Channel (Newsletter) CDN upload paths
MEDIA_PATH_MAP["newsletter-image"] = "/newsletter/newsletter-image";
MEDIA_PATH_MAP["newsletter-audio"] = "/newsletter/newsletter-audio";
MEDIA_PATH_MAP["newsletter-sticker"] = "/newsletter/newsletter-image";
MEDIA_PATH_MAP["newsletter-document"] = "/newsletter/newsletter-document";
MEDIA_PATH_MAP["newsletter-video"] = "/newsletter/newsletter-video";
MEDIA_PATH_MAP["newsletter-sticker-pack"] = "/newsletter/newsletter-sticker-pack";
MEDIA_PATH_MAP["newsletter-thumbnail-sticker-pack"] = "/newsletter/newsletter-thumbnail-sticker-pack";

/**
 * Upload raw unencrypted media for WhatsApp Channels (@newsletter).
 * Tries dedicated /newsletter/newsletter-* endpoint first, falling back to standard /mms/*.
 */
export async function uploadNewsletterMedia(sock, buffer, newsletterMediaType, fallbackMediaType) {
  const raw = await getRawMediaUploadData(buffer, fallbackMediaType, sock.logger);
  const shaB64 = raw.fileSha256.toString("base64");
  try {
    let uploaded;
    try {
      uploaded = await sock.waUploadToServer(raw.filePath, {
        fileEncSha256B64: shaB64,
        mediaType: newsletterMediaType,
        timeoutMs: 60000,
      });
    } catch (nlErr) {
      console.warn(`[TOCH_UPLOAD] ${newsletterMediaType} gagal (${nlErr.message}), fallback ke ${fallbackMediaType}`);
      uploaded = await sock.waUploadToServer(raw.filePath, {
        fileEncSha256B64: shaB64,
        mediaType: fallbackMediaType,
        timeoutMs: 60000,
      });
    }
    return {
      ...uploaded,
      fileSha256: raw.fileSha256,
      fileLength: raw.fileLength,
      mediaId: uploaded?.fbid || uploaded?.handle || null,
    };
  } finally {
    await fs.unlink(raw.filePath).catch(() => {});
  }
}

/**
 * Send a raw WhatsApp Newsletter stanza via sock.sendNode with proper <plaintext mediatype="...">
 * and optional media_id on <message>, then await the server <ack>.
 */
export async function sendNewsletterStanza(sock, jid, protoMessage, { mediatype = "", mediaId = null, timeoutMs = 8000 } = {}) {
  const msgId = generateMessageIDV2(sock.user?.id);
  const bytes = encodeNewsletterMessage(protoMessage);
  const waiter = createAckWaiter(sock, msgId, timeoutMs);

  const msgAttrs = {
    to: jid,
    id: msgId,
    type: mediatype ? "media" : "text",
    ...(mediaId ? { media_id: String(mediaId) } : {}),
  };
  const plaintextAttrs = mediatype ? { mediatype } : {};

  const stanza = {
    tag: "message",
    attrs: msgAttrs,
    content: [
      {
        tag: "plaintext",
        attrs: plaintextAttrs,
        content: bytes,
      },
    ],
  };

  if (typeof sock.sendNode === "function") {
    await sock.sendNode(stanza);
  } else {
    await sock.relayMessage(jid, protoMessage, { messageId: msgId });
  }
  const ack = await waiter.wait();
  return { msgId, ack, msgAttrs, plaintextAttrs };
}

/**
 * Wait for WhatsApp's `<ack class="message" id="...">` stanza for a relayed message.
 * Essential for @newsletter because Baileys's relayMessage uses fire-and-forget sendNode().
 */
export function createAckWaiter(sock, msgId, timeoutMs = 8000) {
  const ws = sock?.ws;
  if (!ws || typeof ws.on !== "function" || !msgId) {
    return { wait: async () => ({ ok: true, skipped: true }) };
  }

  let settled = false;
  let resolveFn;
  const promise = new Promise((resolve) => {
    resolveFn = resolve;
  });

  const cleanup = () => {
    try {
      ws.off?.("CB:ack,class:message", onAck);
      ws.removeListener?.("CB:ack,class:message", onAck);
    } catch {}
    clearTimeout(timer);
  };

  const onAck = (node) => {
    const attrs = node?.attrs || {};
    if (attrs.id !== msgId) return;
    if (settled) return;
    settled = true;
    cleanup();
    resolveFn({
      ok: !attrs.error,
      error: attrs.error || null,
      serverId: attrs.server_id || null,
      attrs,
    });
  };

  const timer = setTimeout(() => {
    if (settled) return;
    settled = true;
    cleanup();
    resolveFn({ ok: true, timeout: true, error: null, attrs: {} });
  }, timeoutMs);

  ws.on("CB:ack,class:message", onAck);
  return { wait: () => promise };
}

export function unwrapContainerMessage(msg) {
  let curr = msg || {};
  for (let i = 0; i < 8; i++) {
    if (curr.deviceSentMessage?.message) curr = curr.deviceSentMessage.message;
    else if (curr.ephemeralMessage?.message) curr = curr.ephemeralMessage.message;
    else if (curr.viewOnceMessage?.message) curr = curr.viewOnceMessage.message;
    else if (curr.viewOnceMessageV2?.message) curr = curr.viewOnceMessageV2.message;
    else if (curr.viewOnceMessageV2Extension?.message) curr = curr.viewOnceMessageV2Extension.message;
    else if (curr.documentWithCaptionMessage?.message) curr = curr.documentWithCaptionMessage.message;
    else break;
  }
  return curr;
}

function toBufferSafe(val) {
  if (!val) return null;
  if (Buffer.isBuffer(val)) return val;
  if (val instanceof Uint8Array) return Buffer.from(val);
  if (typeof val === "string") {
    try {
      return Buffer.from(val, "base64");
    } catch {
      return null;
    }
  }
  if (typeof val === "object") {
    if (val.type === "Buffer" && Array.isArray(val.data)) return Buffer.from(val.data);
    const keys = Object.keys(val);
    if (keys.length && keys.every((k) => /^\d+$/.test(k))) {
      const arr = keys.sort((a, b) => Number(a) - Number(b)).map((k) => Number(val[k]) & 0xff);
      return Buffer.from(arr);
    }
  }
  return null;
}

function reviveMediaNode(node) {
  if (!node || typeof node !== "object") return node;
  const copy = { ...node };
  for (const field of ["mediaKey", "fileSha256", "fileEncSha256", "waveform"]) {
    if (copy[field]) {
      const buf = toBufferSafe(copy[field]);
      if (buf) copy[field] = buf;
    }
  }
  if (copy.audioMessage && typeof copy.audioMessage === "object") {
    copy.audioMessage = reviveMediaNode(copy.audioMessage);
  }
  return copy;
}

export async function downloadStreamBuffer(node, type) {
  if (!node) return null;
  const revived = reviveMediaNode(node);
  const stream = await downloadContentFromMessage(revived, type);
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  return chunks.length ? Buffer.concat(chunks) : null;
}

function getShaHex(sha) {
  const buf = toBufferSafe(sha);
  return buf?.length ? buf.toString("hex") : null;
}

export function generateSimpleWaveform(buffer, bars = 64) {
  const out = new Uint8Array(bars);
  if (!Buffer.isBuffer(buffer) || buffer.length < bars) {
    out.fill(25);
    return out;
  }
  const step = Math.max(1, Math.floor(buffer.length / bars));
  for (let i = 0; i < bars; i++) {
    let sum = 0;
    const start = i * step;
    const end = Math.min(buffer.length, start + step);
    for (let j = start; j < end; j++) sum += Math.abs(buffer[j] - 128);
    const avg = sum / Math.max(1, end - start);
    out[i] = Math.min(100, Math.max(8, Math.round((avg / 128) * 100)));
  }
  return out;
}

/**
 * Inspect a message (typically m.quoted or m) and resolve sticker + embedded audio info
 * from unwrapped message, audioStickerCache, or message store.
 */
export function resolveStickerAndAudioMeta(target, rootM = null) {
  if (!target) return null;

  const rawMessage = target.message || {};
  const unwrapped = unwrapContainerMessage(rawMessage);
  const qMsg = target.msg || unwrapped[target.type] || unwrapped;
  const msgId = target.id || target.key?.id || null;

  const rootContext =
    rootM?.msg?.contextInfo ||
    rootM?.message?.extendedTextMessage?.contextInfo ||
    rootM?.message?.[rootM?.type]?.contextInfo ||
    null;
  const rawQuotedFromCtx = unwrapContainerMessage(rootContext?.quotedMessage || {});

  const fromStoreRaw = msgId ? getRawMessageFromStoreById(msgId) : null;
  const fromStoreMsg = unwrapContainerMessage(
    fromStoreRaw?.message || (msgId ? store?.messages?.get?.(msgId) : null) || {}
  );

  let stc =
    unwrapped.audioStickerMessage?.message?.stickerMessage ||
    fromStoreMsg.audioStickerMessage?.message?.stickerMessage ||
    rawQuotedFromCtx.audioStickerMessage?.message?.stickerMessage ||
    unwrapped.stickerMessage ||
    fromStoreMsg.stickerMessage ||
    rawQuotedFromCtx.stickerMessage ||
    (target.type === "stickerMessage" ? qMsg : null) ||
    rawMessage.stickerMessage ||
    null;

  let aud =
    stc?.audioMessage ||
    unwrapped.audioStickerMessage?.message?.stickerMessage?.audioMessage ||
    fromStoreMsg.audioStickerMessage?.message?.stickerMessage?.audioMessage ||
    rawQuotedFromCtx.audioStickerMessage?.message?.stickerMessage?.audioMessage ||
    rawMessage.audioStickerMessage?.message?.stickerMessage?.audioMessage ||
    qMsg?.audioMessage ||
    null;

  let cachedAudioInfo = null;
  if (msgId && (audioStickerCache?.has(msgId) || global.audioStickerCache?.has(msgId))) {
    cachedAudioInfo = audioStickerCache?.get(msgId) || global.audioStickerCache?.get(msgId);
  }
  const shaHex = getShaHex(stc?.fileSha256);
  if (!cachedAudioInfo && shaHex && (audioStickerCache?.has(shaHex) || global.audioStickerCache?.has(shaHex))) {
    cachedAudioInfo = audioStickerCache?.get(shaHex) || global.audioStickerCache?.get(shaHex);
  }

  // Fallback scan store by fileSha256 if quoted message stripped audioMessage
  if (!aud && !cachedAudioInfo && shaHex && store?.messages?.size) {
    for (const storedMsg of store.messages.values()) {
      const inner = unwrapContainerMessage(storedMsg);
      const sNode = inner?.audioStickerMessage?.message?.stickerMessage || inner?.stickerMessage;
      const aNode = sNode?.audioMessage || inner?.audioStickerMessage?.message?.stickerMessage?.audioMessage;
      if (sNode && aNode && getShaHex(sNode.fileSha256) === shaHex) {
        stc = sNode;
        aud = aNode;
        break;
      }
    }
  }

  if (cachedAudioInfo) {
    stc = cachedAudioInfo.stickerMessage || stc;
    aud = cachedAudioInfo.audioMessage || aud;
  }

  if (stc) stc = reviveMediaNode(stc);
  if (aud) aud = reviveMediaNode(aud);

  if (!stc && !aud && !cachedAudioInfo) return null;

  return {
    msgId,
    stickerMessage: stc,
    audioMessage: aud,
    cachedAudioInfo,
    isAnimated: Boolean(stc?.isAnimated || cachedAudioInfo?.isAnimated),
    isAudioSticker: Boolean(aud || cachedAudioInfo?.audioMessage || cachedAudioInfo?.audioBuffer),
  };
}

export async function downloadAudioStickerBuffers(sock, target, remoteJid, rootM = null) {
  const meta = resolveStickerAndAudioMeta(target, rootM);
  if (!meta) return null;

  const { stickerMessage: stc, audioMessage: aud, cachedAudioInfo, msgId } = meta;

  let stickerBuffer = cachedAudioInfo?.stickerBuffer || null;
  if (!stickerBuffer && stc) {
    stickerBuffer = await downloadStreamBuffer(stc, "sticker").catch(() => null);
    if (!stickerBuffer && typeof target.download === "function") {
      stickerBuffer = await target.download().catch(() => null);
    }
    if (!stickerBuffer) {
      stickerBuffer = await downloadMediaMessage(
        { key: { remoteJid, id: msgId || "" }, message: { stickerMessage: stc } },
        "buffer",
        {},
        { reuploadRequest: sock?.updateMediaMessage }
      ).catch(() => null);
    }
  }

  let audioBuffer = cachedAudioInfo?.audioBuffer || null;
  if (!audioBuffer && aud) {
    audioBuffer = await downloadStreamBuffer(aud, "audio").catch(() => null);
    if (!audioBuffer) {
      audioBuffer = await downloadMediaMessage(
        { key: { remoteJid, id: msgId || "" }, message: { audioMessage: aud } },
        "buffer",
        {},
        { reuploadRequest: sock?.updateMediaMessage }
      ).catch(() => null);
    }
  }

  return {
    ...meta,
    stickerBuffer,
    audioBuffer,
  };
}

/**
 * Send an audio sticker to either a normal chat/group or a @newsletter channel.
 */
export async function sendAudioSticker(sock, targetJid, { stickerBuffer, audioBuffer, isAnimated = false, audioMeta = null } = {}) {
  if (!stickerBuffer?.length) throw new Error("Buffer stiker tidak valid.");
  if (!audioBuffer?.length) throw new Error("Buffer audio tidak valid.");

  await ensureAudioStickerPatched();
  const isNewsletter = Boolean(targetJid?.endsWith("@newsletter"));

  const buildMediaPair = async (useNewsletterRaw) => {
    const uploadOpts = { upload: sock.waUploadToServer, ...(useNewsletterRaw ? { jid: targetJid } : {}) };
    const stickerInput = useNewsletterRaw
      ? { sticker: stickerBuffer, isAnimated: Boolean(isAnimated), mimetype: "image/webp", width: 512, height: 512 }
      : { sticker: stickerBuffer, isAnimated: Boolean(isAnimated) };

    const [sMed, aMed] = await Promise.all([
      prepareWAMessageMedia(stickerInput, uploadOpts),
      prepareWAMessageMedia(
        {
          audio: audioBuffer,
          mimetype: "audio/ogg; codecs=opus",
          ptt: true,
        },
        uploadOpts
      ),
    ]);

    if (useNewsletterRaw) {
      sMed.stickerMessage.mimetype = "image/webp";
      sMed.stickerMessage.width = sMed.stickerMessage.width || 512;
      sMed.stickerMessage.height = sMed.stickerMessage.height || 512;
    }
    sMed.stickerMessage.isAnimated = Boolean(isAnimated);

    aMed.audioMessage.mimetype = "audio/ogg; codecs=opus";
    aMed.audioMessage.ptt = true;
    aMed.audioMessage.seconds = Math.max(
      1,
      Math.round(Number(aMed.audioMessage.seconds || audioMeta?.seconds || 5))
    );
    if (!aMed.audioMessage.waveform || !aMed.audioMessage.waveform.length) {
      const savedWave = toBufferSafe(audioMeta?.waveform);
      aMed.audioMessage.waveform = savedWave?.length ? new Uint8Array(savedWave) : generateSimpleWaveform(audioBuffer);
    }
    sMed.stickerMessage.audioMessage = aMed.audioMessage;
    return { sMed, aMed };
  };

  if (!isNewsletter) {
    const { sMed, aMed } = await buildMediaPair(false);
    const payload = {
      _proto_: sMed,
      audioStickerMessage: { message: sMed },
      messageContextInfo: { messageSecret: randomBytes(32) },
    };
    Object.setPrototypeOf(payload, sMed);

    const sentId = await sock.relayMessage(targetJid, payload, {});
    const msgId = typeof sentId === "string" ? sentId : sentId?.id;
    cacheSentAudioSticker(targetJid, msgId, payload, sMed, aMed, stickerBuffer, audioBuffer, isAnimated);
    return { msgId, mode: "chat" };
  }

  // @newsletter channel: upload via /newsletter/newsletter-* and send proper <plaintext mediatype="...">
  const buildNewsletterRawPair = async () => {
    const [sUp, aUp] = await Promise.all([
      uploadNewsletterMedia(sock, stickerBuffer, "newsletter-sticker", "sticker"),
      uploadNewsletterMedia(sock, audioBuffer, "newsletter-audio", "audio"),
    ]);

    const savedWave = toBufferSafe(audioMeta?.waveform);
    const seconds = Math.max(1, Math.round(Number(audioMeta?.seconds || 5)));
    const sMed = proto.Message.fromObject({
      stickerMessage: {
        url: sUp.mediaUrl,
        directPath: sUp.directPath,
        fileSha256: sUp.fileSha256,
        fileLength: sUp.fileLength,
        mimetype: "image/webp",
        isAnimated: Boolean(isAnimated),
        width: 512,
        height: 512,
        stickerSentTs: Date.now(),
      },
    });
    const aMsg = proto.Message.AudioMessage.fromObject({
      url: aUp.mediaUrl,
      directPath: aUp.directPath,
      fileSha256: aUp.fileSha256,
      fileLength: aUp.fileLength,
      mimetype: "audio/ogg; codecs=opus",
      ptt: true,
      seconds,
      waveform: savedWave?.length ? new Uint8Array(savedWave) : generateSimpleWaveform(audioBuffer),
    });
    sMed.stickerMessage.audioMessage = aMsg;
    return { sMed, aMed: { audioMessage: aMsg }, mediaId: sUp.mediaId || aUp.mediaId || null };
  };

  const nlPair = await buildNewsletterRawPair();
  const encPair = await buildMediaPair(false);

  const attempts = [
    { name: "nl-wrapper(sticker)", pair: nlPair, direct: false, mediatype: "sticker", mediaId: nlPair.mediaId },
    { name: "nl-direct(sticker)", pair: nlPair, direct: true, mediatype: "sticker", mediaId: nlPair.mediaId },
    { name: "nl-wrapper(audio_sticker)", pair: nlPair, direct: false, mediatype: "audio_sticker", mediaId: nlPair.mediaId },
    { name: "enc-wrapper(sticker)", pair: encPair, direct: false, mediatype: "sticker", mediaId: null },
  ];

  const attemptLogs = [];
  for (const attempt of attempts) {
    const { sMed, aMed } = attempt.pair;
    let payload;
    if (attempt.direct) {
      payload = sMed;
    } else {
      payload = {
        _proto_: sMed,
        audioStickerMessage: { message: sMed },
      };
      Object.setPrototypeOf(payload, sMed);
    }

    const { msgId, ack } = await sendNewsletterStanza(sock, targetJid, payload, {
      mediatype: attempt.mediatype,
      mediaId: attempt.mediaId,
      timeoutMs: 8000,
    });
    console.log(
      `[TOCH_DEBUG] audioSticker (${attempt.name}) -> jid=${targetJid} id=${msgId} mediaId=${attempt.mediaId || "-"} ack=${JSON.stringify(ack.attrs)}`
    );
    attemptLogs.push(
      `${attempt.name}: ${ack.error ? `error=${ack.error}` : ack.serverId ? `ok(server_id=${ack.serverId})` : ack.timeout ? "timeout" : "ok"}`
    );

    if (ack.ok && !ack.error) {
      cacheSentAudioSticker(targetJid, msgId, payload, sMed, aMed, stickerBuffer, audioBuffer, isAnimated);
      return { msgId, mode: attempt.name, ack };
    }
  }

  throw new Error(`WhatsApp Channel menolak stiker audio (${attemptLogs.join(" | ")})`);
}

export async function sendNewsletterPlainSticker(sock, targetJid, stickerBuffer, isAnimated = false) {
  const sUp = await uploadNewsletterMedia(sock, stickerBuffer, "newsletter-sticker", "sticker");
  const sMed = proto.Message.fromObject({
    stickerMessage: {
      url: sUp.mediaUrl,
      directPath: sUp.directPath,
      fileSha256: sUp.fileSha256,
      fileLength: sUp.fileLength,
      mimetype: "image/webp",
      isAnimated: Boolean(isAnimated),
      width: 512,
      height: 512,
      stickerSentTs: Date.now(),
    },
  });
  const { msgId, ack } = await sendNewsletterStanza(sock, targetJid, sMed, {
    mediatype: "sticker",
    mediaId: sUp.mediaId,
    timeoutMs: 8000,
  });
  console.log(`[TOCH_DEBUG] sticker -> jid=${targetJid} id=${msgId} mediaId=${sUp.mediaId || "-"} ack=${JSON.stringify(ack.attrs)}`);
  if (!ack.ok && ack.error) {
    throw new Error(`WhatsApp Channel menolak stiker (ack error=${ack.error})`);
  }
  return { msgId, ack };
}

function cacheSentAudioSticker(targetJid, msgId, payload, sMed, aMed, stickerBuffer, audioBuffer, isAnimated) {
  try {
    const shaHex = getShaHex(sMed.stickerMessage?.fileSha256);
    const cacheEntry = {
      msgId,
      stickerMessage: sMed.stickerMessage,
      audioMessage: aMed.audioMessage,
      stickerBuffer,
      audioBuffer,
      isAnimated: Boolean(isAnimated),
      timestamp: Date.now(),
    };
    if (msgId) {
      store?.messages?.set?.(msgId, payload);
      store?.rawMessages?.set?.(msgId, {
        key: { remoteJid: targetJid, id: msgId, fromMe: true },
        message: payload,
      });
      audioStickerCache.set(msgId, cacheEntry);
    }
    if (shaHex) audioStickerCache.set(shaHex, cacheEntry);
  } catch {}
}

export function resolveStickerPackMessage(target) {
  if (!target) return null;
  const unwrapped = unwrapContainerMessage(target.message || {});
  const msgId = target.id || target.key?.id || null;
  const fromStoreRaw = msgId ? getRawMessageFromStoreById(msgId) : null;
  const fromStoreMsg = unwrapContainerMessage(
    fromStoreRaw?.message || (msgId ? store?.messages?.get?.(msgId) : null) || {}
  );

  return (
    unwrapped.stickerPackMessage ||
    fromStoreMsg.stickerPackMessage ||
    (target.type === "stickerPackMessage" ? target.msg : null) ||
    target.msg?.stickerPackMessage ||
    null
  );
}

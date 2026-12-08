import { randomBytes } from "node:crypto";
import {
  downloadContentFromMessage,
  downloadMediaMessage,
  generateMessageIDV2,
  prepareWAMessageMedia,
} from "baileys";
import {
  audioStickerCache,
  ensureAudioStickerPatched,
  getRawMessageFromStoreById,
  store,
} from "../helper.js";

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
  for (let i = 0; i < 6; i++) {
    if (curr.ephemeralMessage?.message) curr = curr.ephemeralMessage.message;
    else if (curr.viewOnceMessage?.message) curr = curr.viewOnceMessage.message;
    else if (curr.viewOnceMessageV2?.message) curr = curr.viewOnceMessageV2.message;
    else if (curr.viewOnceMessageV2Extension?.message) curr = curr.viewOnceMessageV2Extension.message;
    else if (curr.documentWithCaptionMessage?.message) curr = curr.documentWithCaptionMessage.message;
    else break;
  }
  return curr;
}

export async function downloadStreamBuffer(node, type) {
  if (!node) return null;
  const stream = await downloadContentFromMessage(node, type);
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  return chunks.length ? Buffer.concat(chunks) : null;
}

function getShaHex(sha) {
  if (!sha) return null;
  try {
    return Buffer.isBuffer(sha) ? sha.toString("hex") : Buffer.from(sha, "base64").toString("hex");
  } catch {
    return null;
  }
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
export function resolveStickerAndAudioMeta(target) {
  if (!target) return null;

  const rawMessage = target.message || {};
  const unwrapped = unwrapContainerMessage(rawMessage);
  const qMsg = target.msg || unwrapped[target.type] || unwrapped;
  const msgId = target.id || target.key?.id || null;

  const fromStoreRaw = msgId ? getRawMessageFromStoreById(msgId) : null;
  const fromStoreMsg = unwrapContainerMessage(
    fromStoreRaw?.message || (msgId ? store?.messages?.get?.(msgId) : null) || {}
  );

  let stc =
    unwrapped.audioStickerMessage?.message?.stickerMessage ||
    fromStoreMsg.audioStickerMessage?.message?.stickerMessage ||
    unwrapped.stickerMessage ||
    fromStoreMsg.stickerMessage ||
    (target.type === "stickerMessage" ? qMsg : null) ||
    rawMessage.stickerMessage ||
    null;

  let aud =
    stc?.audioMessage ||
    unwrapped.audioStickerMessage?.message?.stickerMessage?.audioMessage ||
    fromStoreMsg.audioStickerMessage?.message?.stickerMessage?.audioMessage ||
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

  if (cachedAudioInfo) {
    stc = cachedAudioInfo.stickerMessage || stc;
    aud = cachedAudioInfo.audioMessage || aud;
  }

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

export async function downloadAudioStickerBuffers(sock, target, remoteJid) {
  const meta = resolveStickerAndAudioMeta(target);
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
    const [sMed, aMed] = await Promise.all([
      prepareWAMessageMedia(
        {
          sticker: stickerBuffer,
          isAnimated: Boolean(isAnimated),
          mimetype: "image/webp",
          width: 512,
          height: 512,
        },
        uploadOpts
      ),
      prepareWAMessageMedia(
        {
          audio: audioBuffer,
          mimetype: audioMeta?.mimetype || "audio/ogg; codecs=opus",
          ptt: audioMeta?.ptt ?? true,
          ...(audioMeta?.seconds ? { seconds: audioMeta.seconds } : {}),
        },
        uploadOpts
      ),
    ]);

    sMed.stickerMessage.mimetype = "image/webp";
    sMed.stickerMessage.width = sMed.stickerMessage.width || 512;
    sMed.stickerMessage.height = sMed.stickerMessage.height || 512;
    sMed.stickerMessage.isAnimated = Boolean(isAnimated);

    aMed.audioMessage.mimetype = audioMeta?.mimetype || aMed.audioMessage.mimetype || "audio/ogg; codecs=opus";
    aMed.audioMessage.ptt = audioMeta?.ptt ?? true;
    if (audioMeta?.seconds && !aMed.audioMessage.seconds) {
      aMed.audioMessage.seconds = audioMeta.seconds;
    }
    if (!aMed.audioMessage.waveform || !aMed.audioMessage.waveform.length) {
      aMed.audioMessage.waveform = audioMeta?.waveform?.length ? audioMeta.waveform : generateSimpleWaveform(audioBuffer);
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

  // @newsletter channel: verify actual WhatsApp <ack> and try compatible formats cleanly
  const attempts = [
    { name: "raw-wrapper", useRaw: true, direct: false },
    { name: "raw-direct", useRaw: true, direct: true },
    { name: "enc-wrapper", useRaw: false, direct: false },
  ];

  const attemptLogs = [];
  for (const attempt of attempts) {
    const { sMed, aMed } = await buildMediaPair(attempt.useRaw);
    const msgId = generateMessageIDV2(sock.user?.id);
    const waiter = createAckWaiter(sock, msgId, 8000);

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

    await sock.relayMessage(targetJid, payload, { messageId: msgId });
    const ack = await waiter.wait();
    console.log(`[TOCH_DEBUG] audioSticker (${attempt.name}) -> jid=${targetJid} id=${msgId} ack=${JSON.stringify(ack.attrs)}`);
    attemptLogs.push(`${attempt.name}: ${ack.error ? `error=${ack.error}` : ack.serverId ? `ok(server_id=${ack.serverId})` : ack.timeout ? "timeout" : "ok"}`);

    if (ack.ok && !ack.error) {
      cacheSentAudioSticker(targetJid, msgId, payload, sMed, aMed, stickerBuffer, audioBuffer, isAnimated);
      return { msgId, mode: attempt.name, ack };
    }
  }

  throw new Error(`WhatsApp Channel menolak stiker audio (${attemptLogs.join(" | ")})`);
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

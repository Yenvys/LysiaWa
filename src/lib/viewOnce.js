import crypto from "node:crypto";
import {
  downloadContentFromMessage,
  downloadMediaMessage,
  extractMessageContent,
  normalizeMessageContent,
  proto,
} from "baileys";

const STORE_LIMIT = 2000;
const VIEW_ONCE_KEYS = new Set([
  "viewOnceMessage",
  "viewOnceMessageV2",
  "viewOnceMessageV2Extension",
]);
const CONTAINER_KEYS = new Set([
  "ephemeralMessage",
  "documentWithCaptionMessage",
  "deviceSentMessage",
  "editedMessage",
  "associatedChildMessage",
]);
export const MEDIA_TYPE_MAP = {
  imageMessage: "image",
  videoMessage: "video",
  ptvMessage: "video",
  audioMessage: "audio",
  stickerMessage: "sticker",
  documentMessage: "document",
};

const silentLogger = {
  level: "silent",
  info() {},
  error() {},
  warn() {},
  debug() {},
  trace() {},
  child() {
    return silentLogger;
  },
};

const idStore = new Map();
const shaStore = new Map();
const thumbStore = new Map();

export function toMediaBuffer(val) {
  if (!val) return null;
  if (Buffer.isBuffer(val)) return val;
  if (val instanceof Uint8Array) return Buffer.from(val);
  if (val?.type === "Buffer" && Array.isArray(val.data)) return Buffer.from(val.data);
  if (val?.data && Array.isArray(val.data)) return Buffer.from(val.data);
  if (Array.isArray(val)) return Buffer.from(val);
  if (typeof val === "string") {
    try {
      return Buffer.from(val, "base64");
    } catch {
      return null;
    }
  }
  if (typeof val === "object") {
    const keys = Object.keys(val);
    if (keys.length > 0 && keys.every((k) => /^\d+$/.test(k))) {
      return Buffer.from(keys.sort((a, b) => Number(a) - Number(b)).map((k) => Number(val[k])));
    }
  }
  return null;
}

export function isAllZeroBuffer(val) {
  const b = toMediaBuffer(val);
  return Boolean(b && b.length === 32 && b.every((byte) => byte === 0));
}

function hashBuffer(val) {
  const b = toMediaBuffer(val);
  if (!b || !b.length) return "";
  return crypto.createHash("sha1").update(b).digest("hex");
}

function cloneProtoValue(val, depth = 0) {
  if (!val || typeof val !== "object" || depth > 12) return val;
  if (Buffer.isBuffer(val)) return Buffer.from(val);
  if (val instanceof Uint8Array) return Buffer.from(val);
  if (Array.isArray(val)) return val.map((v) => cloneProtoValue(v, depth + 1));

  const out = {};
  for (const k of Object.keys(val)) {
    if (k.startsWith("$") || k === "__rvoRaw") continue;
    out[k] = cloneProtoValue(val[k], depth + 1);
  }
  return out;
}

function normalizeNode(raw) {
  if (!raw || typeof raw !== "object") return raw;
  if (typeof normalizeMessageContent === "function") {
    return normalizeMessageContent(raw) || raw;
  }
  return raw;
}

function setBounded(map, key, value) {
  if (!key) return;
  map.set(key, value);
  if (map.size > STORE_LIMIT) {
    const oldest = map.keys().next().value;
    map.delete(oldest);
  }
}

export function unwrapViewOncePayload(rawMessage) {
  const base = rawMessage?.__rvoRaw || rawMessage;
  let cur = normalizeNode(base);
  let isViewOnce = false;
  const wrappers = [];

  for (let depth = 0; cur && typeof cur === "object" && depth < 10; depth++) {
    const voKey = Object.keys(cur).find((k) => VIEW_ONCE_KEYS.has(k));
    if (voKey && cur[voKey]?.message) {
      isViewOnce = true;
      wrappers.push(voKey);
      cur = normalizeNode(cur[voKey].message);
      continue;
    }

    const wrapKey = Object.keys(cur).find((k) => CONTAINER_KEYS.has(k));
    if (wrapKey && cur[wrapKey]?.message) {
      cur = normalizeNode(cur[wrapKey].message);
      continue;
    }

    break;
  }

  const extracted = typeof extractMessageContent === "function" ? extractMessageContent(cur) || cur : cur;
  if (!extracted || typeof extracted !== "object") {
    return { content: null, type: null, body: null, isViewOnce, wrappers, hasKeys: false, isStub: false };
  }

  if (typeof extracted.conversation === "string") {
    return {
      content: extracted,
      type: "conversation",
      body: extracted.conversation,
      isViewOnce,
      wrappers,
      hasKeys: true,
      isStub: false,
    };
  }

  let type =
    Object.keys(extracted).find(
      (k) => k.endsWith("Message") && k !== "senderKeyDistributionMessage" && k !== "messageContextInfo"
    ) || null;
  let body = type ? extracted[type] : null;

  // Fallback jika node sudah berupa media object mentah (mis. m.quoted.msg)
  if (!type && extracted.mimetype) {
    if (extracted.mimetype.startsWith("image/")) type = "imageMessage";
    else if (extracted.mimetype.startsWith("video/")) type = extracted.ptv ? "ptvMessage" : "videoMessage";
    else if (extracted.mimetype.startsWith("audio/") || /ogg|opus|mp3|m4a/i.test(extracted.mimetype)) type = "audioMessage";
    else type = "documentMessage";
    body = extracted;
  }

  if (body && typeof body === "object" && body.viewOnce === true) {
    isViewOnce = true;
  }

  const isStub = Boolean(body && typeof body === "object" && isAllZeroBuffer(body.fileSha256));
  const hasKeys = Boolean(
    body &&
    typeof body === "object" &&
    toMediaBuffer(body.mediaKey)?.length &&
    (body.directPath || body.url) &&
    !isStub
  );

  return {
    content: extracted,
    type,
    body,
    isViewOnce,
    wrappers,
    hasKeys,
    isStub,
  };
}

export function recordViewOnceSnapshot(id, key, message, timestamp = 0) {
  if (!message || typeof message !== "object") return;
  const sourceMsg = message.__rvoRaw || message;
  const probe = unwrapViewOncePayload(sourceMsg);
  if (!probe.isViewOnce && !probe.hasKeys) return;

  const cloned = cloneProtoValue(sourceMsg);
  const parsed = unwrapViewOncePayload(cloned);

  const existing = id ? idStore.get(id) : null;
  if (existing?.hasKeys && !parsed.hasKeys) return;

  const record = {
    id: id || key?.id || null,
    key: key ? cloneProtoValue(key) : id ? { id } : null,
    message: cloned,
    parsedType: parsed.type,
    isViewOnce: parsed.isViewOnce,
    hasKeys: parsed.hasKeys,
    timestamp: Number(timestamp || Date.now()),
  };

  if (record.id) {
    setBounded(idStore, record.id, record);
  }

  if (parsed.hasKeys) {
    const shaBuf = toMediaBuffer(parsed.body?.fileSha256);
    if (shaBuf?.length && !isAllZeroBuffer(shaBuf)) {
      setBounded(shaStore, shaBuf.toString("hex"), record);
    }

    const thumbHash = hashBuffer(parsed.body?.jpegThumbnail);
    if (thumbHash) {
      setBounded(thumbStore, thumbHash, record);
    }
  }
}

/**
 * Safe decode hook: hanya menyalin snapshot protobuf mentah (__rvoRaw)
 * tanpa menyentuh ClientPayload atau memalsukan platform/fingerprint WA.
 */
export function installSafeProtoDecodeHook() {
  try {
    const M = proto?.Message;
    if (M && !M.__lysiaRvoDecodePatched && typeof M.decode === "function") {
      const origDecode = M.decode;
      M.decode = function (...args) {
        const decoded = origDecode.apply(this, args);
        try {
          if (decoded && typeof decoded === "object") {
            const parsed = unwrapViewOncePayload(decoded);
            if (parsed.type && (parsed.isViewOnce || parsed.hasKeys)) {
              const snap = cloneProtoValue(decoded);
              Object.defineProperty(decoded, "__rvoRaw", {
                value: snap,
                enumerable: false,
                configurable: true,
              });
              if (parsed.hasKeys) {
                recordViewOnceSnapshot(null, null, snap);
              }
            }
          }
        } catch {}
        return decoded;
      };
      M.__lysiaRvoDecodePatched = true;
    }
  } catch {}
}

installSafeProtoDecodeHook();

export function lookupViewOnceById(id) {
  return id ? idStore.get(id) || null : null;
}

export function lookupViewOnceByPreview(previewMsg) {
  if (!previewMsg || typeof previewMsg !== "object") return [];
  const parsed = unwrapViewOncePayload(previewMsg);
  const hits = [];

  const shaBuf = toMediaBuffer(parsed.body?.fileSha256);
  if (shaBuf?.length && !isAllZeroBuffer(shaBuf)) {
    const bySha = shaStore.get(shaBuf.toString("hex"));
    if (bySha) hits.push({ label: "Sha256Store", record: bySha });
  }

  const thumbHash = hashBuffer(parsed.body?.jpegThumbnail);
  if (thumbHash) {
    const byThumb = thumbStore.get(thumbHash);
    if (byThumb) hits.push({ label: "ThumbHashStore", record: byThumb });
  }

  return hits;
}

export function findDeepContextInfo(obj, visited = new Set(), depth = 0) {
  if (!obj || typeof obj !== "object" || depth > 8 || visited.has(obj)) return null;
  visited.add(obj);

  if (obj.contextInfo && typeof obj.contextInfo === "object" && (obj.contextInfo.stanzaId || obj.contextInfo.quotedMessage)) {
    return obj.contextInfo;
  }

  for (const k of Object.keys(obj)) {
    if (k.startsWith("$") || k === "quoted" || k === "conn" || k === "sock") continue;
    const val = obj[k];
    if (val && typeof val === "object") {
      const found = findDeepContextInfo(val, visited, depth + 1);
      if (found) return found;
    }
  }
  return null;
}

export function collectViewOnceCandidates({
  stanzaId = "",
  extraSources = [],
  previewMessages = [],
} = {}) {
  const sources = [];
  const seen = new Set();

  const pushSource = (label, msgObj, keyObj = null) => {
    if (!msgObj || typeof msgObj !== "object") return;
    const rawContainer = msgObj.message && typeof msgObj.message === "object" ? msgObj.message : msgObj;
    const effectiveKey = keyObj || msgObj.key || null;

    if (rawContainer?.__rvoRaw && !seen.has(rawContainer.__rvoRaw)) {
      seen.add(rawContainer.__rvoRaw);
      sources.push({ label: `${label}:ProtoRaw`, message: rawContainer.__rvoRaw, key: effectiveKey });
    }
    if (rawContainer && typeof rawContainer === "object" && !seen.has(rawContainer)) {
      seen.add(rawContainer);
      sources.push({ label, message: rawContainer, key: effectiveKey });
    }
  };

  if (stanzaId) {
    const byId = lookupViewOnceById(stanzaId);
    if (byId) pushSource("RvoIdStore", byId.message, byId.key);
  }

  for (const preview of previewMessages) {
    for (const hit of lookupViewOnceByPreview(preview)) {
      pushSource(hit.label, hit.record.message, hit.record.key);
    }
  }

  for (const src of extraSources) {
    if (src?.message) pushSource(src.label || "Extra", src.message, src.key || null);
  }

  return sources.map((src) => ({
    ...src,
    parsed: unwrapViewOncePayload(src.message),
  }));
}

function prepareMediaNode(mediaObj) {
  const clean = { ...mediaObj };
  const mediaKey = toMediaBuffer(mediaObj.mediaKey);
  const fileEncSha256 = toMediaBuffer(mediaObj.fileEncSha256);
  const fileSha256 = toMediaBuffer(mediaObj.fileSha256);

  if (mediaKey) clean.mediaKey = mediaKey;
  if (fileEncSha256) clean.fileEncSha256 = fileEncSha256;
  if (fileSha256) clean.fileSha256 = fileSha256;

  return clean;
}

async function attemptDownloadOnce(cleanNode, hkdfType, targetProtoKey, msgKey, sock) {
  try {
    const stream = await downloadContentFromMessage(cleanNode, hkdfType);
    const chunks = [];
    for await (const chunk of stream) chunks.push(chunk);
    const buf = Buffer.concat(chunks);
    if (buf.length > 0) return buf;
  } catch {}

  const syntheticMsg = {
    key: msgKey || { remoteJid: "status@broadcast", id: "rvo", fromMe: false },
    message: { [targetProtoKey]: cleanNode },
  };

  const buf = await downloadMediaMessage(
    syntheticMsg,
    "buffer",
    {},
    {
      logger: silentLogger,
      reuploadRequest: sock?.updateMediaMessage,
    }
  );
  if (Buffer.isBuffer(buf) && buf.length > 0) return buf;

  throw new Error("Buffer hasil dekripsi kosong.");
}

export async function decryptViewOnceMedia(mediaObj, msgType, msgKey, sock) {
  const hkdfType = MEDIA_TYPE_MAP[msgType];
  if (!hkdfType) throw new Error(`Tipe media tidak didukung: ${msgType}`);

  const targetProtoKey = msgType === "ptvMessage" ? "videoMessage" : msgType;
  const cleanNode = prepareMediaNode(mediaObj);

  try {
    return await attemptDownloadOnce(cleanNode, hkdfType, targetProtoKey, msgKey, sock);
  } catch (firstErr) {
    if (typeof sock?.updateMediaMessage === "function" && msgKey?.id) {
      try {
        const retryInput = {
          key: msgKey,
          message: { [targetProtoKey]: cleanNode },
        };
        const refreshed = await sock.updateMediaMessage(retryInput);
        const refreshedBody = refreshed?.message?.[targetProtoKey];
        if (refreshedBody) {
          return await attemptDownloadOnce(
            prepareMediaNode(refreshedBody),
            hkdfType,
            targetProtoKey,
            msgKey,
            sock
          );
        }
      } catch {}
    }
    throw firstErr;
  }
}

export function buildDecodedMediaPayload(msgType, body, buffer, captionText = "") {
  if (msgType === "imageMessage") {
    return { image: buffer, caption: captionText };
  }
  if (msgType === "ptvMessage") {
    return { video: buffer, ptv: true, mimetype: body?.mimetype || "video/mp4" };
  }
  if (msgType === "videoMessage") {
    return { video: buffer, caption: captionText, mimetype: body?.mimetype || "video/mp4" };
  }
  if (msgType === "audioMessage") {
    return {
      audio: buffer,
      mimetype: body?.mimetype || "audio/ogg; codecs=opus",
      ptt: Boolean(body?.ptt),
    };
  }
  if (msgType === "stickerMessage") {
    return { sticker: buffer };
  }
  return {
    document: buffer,
    mimetype: body?.mimetype || "application/octet-stream",
    fileName: body?.fileName || `viewonce_${Date.now()}`,
    caption: captionText,
  };
}

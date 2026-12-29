import fs from "node:fs";
import { config } from "./config.js";
import DATA_PATHS from "./paths.js";
import { normJid } from "./utils.js";

const defenseFile = DATA_PATHS.defenseFile;

const MAX_TOTAL_TEXT_CHARS = 60_000;
const MAX_AST_DEPTH = 10;
const MAX_AST_NODES = 600;
const MAX_MENTIONS = 500;
const MAX_CAROUSEL_CARDS = 20;
const MAX_BUTTON_PARAMS_CHARS = 8192;
const MAX_MESSAGE_PARAMS_CHARS = 4096;
const MAX_NEWSLETTER_CAPTION_CHARS = 512;
const MAX_LOCATION_FIELD_CHARS = 2048;
const MAX_ORDER_ITEMS = 10_000;
const MAX_PAYMENT_AMOUNT = 1e12;
const MAX_MEDIA_SECONDS = 86_400;
const MAX_THUMB_BYTES = 256 * 1024;
const MAX_WAVEFORM_BYTES = 2048;

const CRASH_GLYPH_RUN_RE = /[\uA980-\uA9DF\u1780-\u17FF]{60,}/;
const CRASH_GLYPH_ALL_RE = /[\uA980-\uA9DF\u1780-\u17FF]/g;
const KNOWN_CRASH_CHARS_RE = /[\uA9BD\uA9BE\u17C4\u17DD]/g;
const INVISIBLE_FLOOD_RE = /[\u0300-\u036f\u0483-\u0489\u064b-\u065f\u0e31\u0e34-\u0e3a\u0e47-\u0e4e\u200b-\u200f\u202a-\u202e\u2060-\u206f]/g;
const COMBINING_RUN_RE = /[\u0300-\u036f\u0483-\u0489\u064b-\u065f\u0e31\u0e34-\u0e3a\u0e47-\u0e4e]{30,}/;
const CR_FLOOD_RE = /\r{100,}/;

const SENDER_BURST_WINDOW_MS = 4000;
const SENDER_BURST_MAX_MSGS = 20;
const SENDER_HEAVY_BURST_MAX = 5;
const SENDER_HEAVY_CHARS = 4096;
const ACTION_COOLDOWN_MS = 60_000;
const NOTIFY_COOLDOWN_MS = 60_000;

const STATUS_TYPE_REASON = "Pesan status dengan tipe yang tidak diizinkan";
const HEAVY_FLOOD_REASON = "Spam / flood payload berat beruntun";
const FAST_FLOOD_REASON = "Flood pesan beruntun terlalu cepat";

const senderBursts = new Map();
const actionCooldowns = new Map();
const notifyCooldowns = new Map();

const defenseStats = {
  blockedCount: 0,
  lastBlockedAt: 0,
  lastReason: "",
  lastSender: "",
  lastChat: "",
};

export function getDefenseStats() {
  return { ...defenseStats };
}

export function getDefenseConfig() {
  try {
    if (fs.existsSync(defenseFile)) {
      return JSON.parse(fs.readFileSync(defenseFile, "utf-8"));
    }
  } catch {}
  return {
    active: true,
    allow_status: [
      "extendedTextMessage",
      "videoMessage",
      "imageMessage",
      "audioMessage",
      "protocolMessage",
      "senderKeyDistributionMessage",
      "associatedChildMessage",
      "reactionMessage",
    ],
  };
}

export function getOwnerNumbersSet() {
  const envOwners = process.env.OWNER_NUMBERS
    ? process.env.OWNER_NUMBERS.split(",").map((n) => n.replace(/\D/g, "")).filter(Boolean)
    : [];
  const cfgOwners = Array.isArray(config.ownerNumbers)
    ? config.ownerNumbers.map((n) => String(n).replace(/\D/g, "")).filter(Boolean)
    : [];
  return new Set([...envOwners, ...cfgOwners]);
}

export function hasOwnerNumber(numbers) {
  const owners = getOwnerNumbersSet();
  return [...numbers].some((num) => owners.has(num));
}

function isOwnerRaw(rawMsg, senderNum) {
  if (rawMsg?.key?.fromMe) return true;
  const owners = getOwnerNumbersSet();
  if (senderNum && owners.has(senderNum)) return true;
  const altNum = normJid(rawMsg?.key?.participantAlt);
  return Boolean(altNum && owners.has(altNum));
}

export function sanitizeDisplayText(text, maxLen = 80) {
  return String(text || "")
    .replace(/\u0000/g, "")
    .replace(/[\u0300-\u036f\u0483-\u0489\u200b-\u200f\u202a-\u202e\u2060-\u206f\uA9BD\uA9BE\u17C4\u17DD]/g, "")
    .replace(/[\r\n]+/g, " ")
    .trim()
    .slice(0, maxLen);
}

function detectToxicText(str) {
  if (typeof str !== "string" || !str) return "";
  if (str.includes("\u0000")) return "Payload berisi null byte (\\u0000)";
  if (CR_FLOOD_RE.test(str)) return "Banjir karakter carriage-return (\\r)";
  if (CRASH_GLYPH_RUN_RE.test(str)) return "Karakter crash berulang (Jawa/Khmer virtex)";
  if (COMBINING_RUN_RE.test(str)) return "Banjir combining marks (Zalgo crash)";

  if (str.length >= 40) {
    const knownHits = str.match(KNOWN_CRASH_CHARS_RE);
    if (knownHits && knownHits.length >= 40) return "Karakter crash virtex (ꦾ/ꦽ/ោ៝)";
  }
  if (str.length >= 250) {
    const crashHits = str.match(CRASH_GLYPH_ALL_RE);
    if (crashHits && crashHits.length >= 250) return "Kepadatan karakter crash ekstrem";
    const invHits = str.match(INVISIBLE_FLOOD_RE);
    if (invHits && invHits.length >= 250) return "Banjir karakter invisible / bidi / zero-width";
  }
  return "";
}

function checkButtonParamsPayload(rawJson) {
  if (typeof rawJson !== "string") return "";
  if (rawJson.length > MAX_BUTTON_PARAMS_CHARS) {
    return "Payload buttonParamsJson berlebihan";
  }
  const toxic = detectToxicText(rawJson);
  if (toxic) return toxic;

  if (rawJson.includes("total_amount") || rawJson.includes("order")) {
    try {
      const parsed = JSON.parse(rawJson);
      const val = Number(parsed?.total_amount?.value);
      if (Number.isFinite(val) && (val < 0 || val > MAX_PAYMENT_AMOUNT)) {
        return "Nominal payment spoof ekstrem";
      }
      if (Array.isArray(parsed?.order?.items)) {
        for (const item of parsed.order.items) {
          const qty = Number(item?.quantity);
          const amt = Number(item?.amount?.value);
          if ((Number.isFinite(qty) && (qty < 0 || qty > MAX_ORDER_ITEMS)) || (Number.isFinite(amt) && amt > MAX_PAYMENT_AMOUNT)) {
            return "Item order payment spoof ekstrem";
          }
        }
      }
    } catch {}
  }
  return "";
}

function byteLengthOf(val) {
  if (!val) return 0;
  if (Buffer.isBuffer(val) || val instanceof Uint8Array) return val.byteLength;
  if (typeof val === "string") return val.length;
  return 0;
}

/**
 * Inspects either a raw Baileys WebMessageInfo or a message content tree for
 * crash/virtex/overload payloads without throwing on cyclic or deeply nested objects.
 */
export function inspectMessageThreat(input, { cfg = null } = {}) {
  if (!input || typeof input !== "object") return "";
  const activeCfg = cfg || getDefenseConfig();
  if (!activeCfg?.active) return "";

  const isStatus = input.from === "status@broadcast" || input.key?.remoteJid === "status@broadcast";
  const msgObj = input.message || input;
  if (!msgObj || typeof msgObj !== "object") return "";

  const topKeys = Object.keys(msgObj);
  const topType = input.type || topKeys.find((k) => k !== "messageContextInfo" && k !== "senderKeyDistributionMessage") || topKeys[0];
  if (isStatus && topType && Array.isArray(activeCfg.allow_status) && !activeCfg.allow_status.includes(topType)) {
    return STATUS_TYPE_REASON;
  }

  let nodeCount = 0;
  let totalTextChars = 0;
  const seen = new Set();

  const walk = (node, depth, keyName = "") => {
    if (node == null) return "";
    if (typeof node === "string") {
      if (keyName === "jpegThumbnail" || keyName === "waveform") {
        const bytes = node.length;
        if (keyName === "jpegThumbnail" && bytes > MAX_THUMB_BYTES) return "Thumbnail JPEG berukuran abnormal";
        if (keyName === "waveform" && bytes > MAX_WAVEFORM_BYTES) return "Waveform audio berukuran abnormal";
        return "";
      }
      totalTextChars += node.length;
      if (totalTextChars > MAX_TOTAL_TEXT_CHARS) {
        return `Total teks payload melebihi batas aman (${MAX_TOTAL_TEXT_CHARS} karakter)`;
      }
      return detectToxicText(node);
    }

    if (typeof node !== "object") return "";
    if (Buffer.isBuffer(node) || node instanceof Uint8Array) {
      if (keyName === "jpegThumbnail" && node.byteLength > MAX_THUMB_BYTES) return "Thumbnail JPEG berukuran abnormal";
      if (keyName === "waveform" && node.byteLength > MAX_WAVEFORM_BYTES) return "Waveform audio berukuran abnormal";
      return "";
    }

    if (seen.has(node)) return "";
    seen.add(node);

    if (depth > MAX_AST_DEPTH) return "Struktur wrapper pesan terlalu dalam (nested bomb)";
    if (++nodeCount > MAX_AST_NODES) return "Struktur objek pesan terlalu kompleks";

    if (Array.isArray(node)) {
      if (keyName === "mentionedJid" && node.length > MAX_MENTIONS) {
        return `Terlalu banyak penyebutan JID (${node.length})`;
      }
      if (keyName === "cards" && node.length > MAX_CAROUSEL_CARDS) {
        return `Terlalu banyak card carousel (${node.length})`;
      }
      for (let i = 0; i < node.length; i++) {
        const hit = walk(node[i], depth + 1, keyName);
        if (hit) return hit;
      }
      return "";
    }

    // Specific malformed protocol fields
    if (keyName === "newsletterAdminInviteMessage" && typeof node.caption === "string" && node.caption.length > MAX_NEWSLETTER_CAPTION_CHARS) {
      return "Teks berlebihan pada newsletterAdminInviteMessage";
    }
    if (keyName === "forwardedNewsletterMessageInfo" && typeof node.newsletterName === "string" && node.newsletterName.length > 256) {
      return "Nama newsletter berlebihan";
    }
    if (keyName === "nativeFlowMessage") {
      if (typeof node.messageParamsJson === "string" && node.messageParamsJson.length > MAX_MESSAGE_PARAMS_CHARS) {
        return "Teks berlebihan pada nativeFlowMessage.messageParamsJson";
      }
      if (Array.isArray(node.buttons)) {
        for (const btn of node.buttons) {
          const btnErr = checkButtonParamsPayload(btn?.buttonParamsJson);
          if (btnErr) return btnErr;
        }
      }
    }
    if (keyName === "orderMessage") {
      const cnt = Number(node.itemCount);
      if (Number.isFinite(cnt) && (cnt < 0 || cnt > MAX_ORDER_ITEMS)) {
        return "Jumlah item orderMessage tidak wajar (spoof)";
      }
    }
    if (keyName === "locationMessage" || keyName === "liveLocationMessage") {
      const lat = node.degreesLatitude;
      const lng = node.degreesLongitude;
      if ((lat !== undefined && (!Number.isFinite(Number(lat)) || Math.abs(Number(lat)) > 90)) ||
          (lng !== undefined && (!Number.isFinite(Number(lng)) || Math.abs(Number(lng)) > 180))) {
        return "Koordinat lokasi tidak valid (spoof)";
      }
      for (const f of ["name", "address", "url", "comment"]) {
        if (typeof node[f] === "string" && node[f].length > MAX_LOCATION_FIELD_CHARS) {
          return "Teks lokasi berlebihan";
        }
      }
    }
    if ((keyName === "audioMessage" || keyName === "videoMessage") && node.seconds !== undefined) {
      const sec = Number(node.seconds);
      if (Number.isFinite(sec) && (sec < 0 || sec > MAX_MEDIA_SECONDS)) {
        return "Durasi media spoofed / tidak wajar";
      }
    }

    if (byteLengthOf(node.jpegThumbnail) > MAX_THUMB_BYTES) return "Thumbnail JPEG berukuran abnormal";
    if (byteLengthOf(node.waveform) > MAX_WAVEFORM_BYTES) return "Waveform audio berukuran abnormal";

    for (const [k, v] of Object.entries(node)) {
      if (k.startsWith("_") || k === "fakeObj") continue;
      const hit = walk(v, depth + 1, k);
      if (hit) return hit;
    }
    return "";
  };

  if (typeof input.pushName === "string") {
    const pushErr = detectToxicText(input.pushName);
    if (pushErr) return `${pushErr} pada pushName`;
  }

  return walk(msgObj, 0, "");
}

function estimateRawTextWeight(msgObj) {
  let bytes = 0;
  try {
    // Isi biner (misal thumbnail foto) bukan teks, jadi foto biasa tidak ikut dihitung berat.
    bytes = JSON.stringify(msgObj || {}, (_, v) => (v?.type === "Buffer" ? undefined : v)).length;
  } catch {
    bytes = 0;
  }
  return bytes;
}

function checkSenderFlood(senderKey, rawMsg) {
  if (!senderKey) return "";
  const now = Date.now();
  if (senderBursts.size > 1000) {
    for (const [k, v] of senderBursts) {
      if (now - v.lastAt > SENDER_BURST_WINDOW_MS * 2) senderBursts.delete(k);
    }
  }
  let rec = senderBursts.get(senderKey);
  if (!rec || now - rec.startAt > SENDER_BURST_WINDOW_MS) {
    rec = { startAt: now, lastAt: now, count: 0, heavyCount: 0 };
  }
  rec.count++;
  rec.lastAt = now;
  const weight = estimateRawTextWeight(rawMsg?.message);
  if (weight >= SENDER_HEAVY_CHARS) rec.heavyCount++;
  senderBursts.set(senderKey, rec);

  if (rec.heavyCount >= SENDER_HEAVY_BURST_MAX) {
    return HEAVY_FLOOD_REASON;
  }
  if (rec.count >= SENDER_BURST_MAX_MSGS) {
    return FAST_FLOOD_REASON;
  }
  return "";
}

/**
 * Fast pre-store / pre-serialize check on raw Baileys message stanzas.
 * Returns threat reason string if malicious, or "" if safe.
 */
export function isThreatRawMessage(rawMsg, { trackFlood = false } = {}) {
  if (!rawMsg?.message) return "";
  const cfg = getDefenseConfig();
  if (!cfg?.active) return "";

  const rawParticipant = rawMsg.key?.remoteJid?.endsWith("@g.us")
    ? rawMsg.key?.participant || rawMsg.participant
    : rawMsg.key?.remoteJid;
  const senderNum = normJid(rawParticipant);
  if (isOwnerRaw(rawMsg, senderNum)) return "";

  const threat = inspectMessageThreat(rawMsg, { cfg });
  if (threat) return threat;

  const isStatus = rawMsg.key?.remoteJid === "status@broadcast";
  // Isi album datang sebagai banyak pesan sekaligus (associationType 1 = MEDIA_ALBUM).
  const contextInfo = rawMsg.message.messageContextInfo || rawMsg.message.ephemeralMessage?.message?.messageContextInfo;
  const isAlbumPart = contextInfo?.messageAssociation?.associationType === 1;
  if (trackFlood && !isStatus && !isAlbumPart && rawParticipant && !rawParticipant.endsWith("@newsletter")) {
    return checkSenderFlood(senderNum || rawParticipant, rawMsg);
  }
  return "";
}

function isBlockableUserJid(jid) {
  return typeof jid === "string" && (jid.endsWith("@s.whatsapp.net") || jid.endsWith("@lid"));
}

async function notifyOwners(sock, { reason, senderJid, chatJid, groupName, actionsTaken }) {
  const senderKey = normJid(senderJid) || senderJid || "unknown";
  const now = Date.now();
  const lastNotify = notifyCooldowns.get(senderKey) || 0;
  if (now - lastNotify < NOTIFY_COOLDOWN_MS) return;
  notifyCooldowns.set(senderKey, now);

  const owners = [...getOwnerNumbersSet()];
  if (!owners.length || !sock?.sendMessage) return;

  const safeSender = sanitizeDisplayText(normJid(senderJid) || senderJid, 40) || "Unknown";
  const safeReason = sanitizeDisplayText(reason, 120) || "Payload mencurigakan";
  const locationLabel =
    chatJid === "status@broadcast"
      ? "Status WhatsApp"
      : chatJid?.endsWith("@g.us")
        ? `Grup (${sanitizeDisplayText(groupName, 50) || chatJid})`
        : "Private Chat";

  const alertText = [
    "🛡️ *DEFENDER ALERT — ANCAMAN DIBLOKIR*",
    `> *Alasan:* ${safeReason}`,
    `> *Pelaku:* @${safeSender} (\`${senderJid}\`)`,
    `> *Lokasi:* ${locationLabel}`,
    `> *Tindakan:* ${actionsTaken.join(", ") || "Diabaikan"}`,
  ].join("\n");

  const mentions = isBlockableUserJid(senderJid) ? [senderJid] : [];
  for (const num of owners) {
    const ownerJid = `${num}@s.whatsapp.net`;
    await sock.sendMessage(ownerJid, { text: alertText, mentions }).catch(() => {});
  }
}

export async function enforceThreatAction({
  sock,
  handler,
  rawMsg = null,
  m = null,
  reason = "",
  refreshAdminFn = null,
  resolveGroupContextFn = null,
}) {
  if (!reason) return false;

  const key = m?.key || rawMsg?.key || {};
  const chatJid = m?.from || key.remoteJid || "";
  const isGroup = Boolean(m?.isGroup ?? chatJid.endsWith("@g.us"));
  const wireSender = key.participant || m?.sender || chatJid;
  const senderJid = m?.sender || wireSender;
  const senderNum = normJid(senderJid);

  if (key.fromMe || isOwnerRaw(rawMsg || m, senderNum)) return false;
  if (reason === STATUS_TYPE_REASON) return true;

  defenseStats.blockedCount++;
  defenseStats.lastBlockedAt = Date.now();
  defenseStats.lastReason = reason;
  defenseStats.lastSender = senderNum || senderJid;
  defenseStats.lastChat = chatJid;

  handler?.log?.warn?.("DEFENDER", `Pertahanan: ${reason} dari ${senderJid} di ${chatJid}`);

  // Banjir pesan sering tidak disengaja, jadi cukup dihapus tanpa blokir atau kick.
  const isFlood = reason === HEAVY_FLOOD_REASON || reason === FAST_FLOOD_REASON;
  const cooldownKey = `${chatJid}:${senderNum || senderJid}`;
  const now = Date.now();
  const punish = !isFlood && now - (actionCooldowns.get(cooldownKey) || 0) >= ACTION_COOLDOWN_MS;
  if (!isFlood) actionCooldowns.set(cooldownKey, now);

  const actionsTaken = [];

  try {
    if (punish && isBlockableUserJid(senderJid)) {
      await sock.updateBlockStatus(senderJid, "block").catch(() => {});
      actionsTaken.push("Block pengirim");
    }

    let isBotAdmin = Boolean(m?.isBotAdmin);
    let groupName = m?.groupName || "";
    let kickTarget = wireSender;
    if (isGroup && !isBotAdmin) {
      if (m && typeof refreshAdminFn === "function") {
        await refreshAdminFn(sock, m).catch(() => {});
        isBotAdmin = Boolean(m.isBotAdmin);
        groupName = m.groupName || groupName;
      } else if (typeof resolveGroupContextFn === "function") {
        const ctx = await resolveGroupContextFn(sock, chatJid, wireSender).catch(() => null);
        if (ctx) {
          isBotAdmin = Boolean(ctx.isBotAdmin);
          groupName = ctx.groupName || groupName;
          kickTarget = ctx.kickTarget || kickTarget;
        }
      }
    }

    if (isGroup && isBotAdmin) {
      await sock.sendMessage(chatJid, { delete: key }).catch(() => {});
      actionsTaken.push("Hapus pesan grup");

      if (punish && kickTarget && isBlockableUserJid(kickTarget)) {
        await sock.groupParticipantsUpdate(chatJid, [kickTarget], "remove").catch(() => {});
        actionsTaken.push("Kick pelaku");
      }
    } else if (!isFlood && chatJid && key.id) {
      await sock.chatModify(
        { deleteForMe: { deleteMedia: true, key, timestamp: Date.now() } },
        chatJid
      ).catch(() => {});
      actionsTaken.push("Hapus untuk saya");
    }

    if (punish) {
      await notifyOwners(sock, {
        reason,
        senderJid,
        chatJid,
        groupName,
        actionsTaken,
      });
    }
  } catch (err) {
    handler?.log?.error?.("DEFENDER_ERR", err.message);
  }

  return true;
}

export async function runDefender(m, { sock, handler, rawMsg = null, refreshAdminFn = null, resolveGroupContextFn = null }) {
  if (!m || m.fromMe || m.isOwner) return false;

  const cfg = getDefenseConfig();
  if (!cfg.active) return false;

  let reason = inspectMessageThreat(m, { cfg });
  if (!reason && rawMsg?.message) {
    reason = inspectMessageThreat(rawMsg, { cfg });
  }
  if (!reason) return false;

  return enforceThreatAction({ sock, handler, rawMsg, m, reason, refreshAdminFn, resolveGroupContextFn });
}

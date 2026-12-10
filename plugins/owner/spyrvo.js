import { downloadContentFromMessage, downloadMediaMessage } from "baileys";
import { config } from "../../src/config.js";
import { getChatFeature, getGroupSettings, getSpyRvoChats, updateChatFeature } from "../../src/database.js";
import {
  getRawMessageFromStoreById,
  getViewOnceFromStoreById,
  toBuffer,
} from "../../src/helper.js";
import { res } from "../../src/response.js";
import { normJid } from "../../src/utils.js";

const GLOBAL_SCOPE = "__GLOBAL__";
const VIEW_ONCE_WRAPPERS = ["viewOnceMessage", "viewOnceMessageV2", "viewOnceMessageV2Extension"];

function resolveOwnerJids() {
  const envOwners = process.env.OWNER_NUMBERS
    ? process.env.OWNER_NUMBERS.split(",").map((n) => n.replace(/\D/g, "")).filter(Boolean)
    : [];
  const cfgOwners = Array.isArray(config.ownerNumbers)
    ? config.ownerNumbers.map((n) => String(n).replace(/\D/g, "")).filter(Boolean)
    : [];
  const nums = [...new Set([...envOwners, ...cfgOwners])];
  return nums.map((n) => `${n}@s.whatsapp.net`);
}

function hasViewOnceFlag(obj, depth = 0) {
  if (!obj || typeof obj !== "object" || depth > 6) return false;
  for (const key of VIEW_ONCE_WRAPPERS) {
    if (obj[key]?.message) return true;
  }
  if (obj.viewOnce === true) return true;
  if (obj.deviceSentMessage?.message) return hasViewOnceFlag(obj.deviceSentMessage.message, depth + 1);
  if (obj.ephemeralMessage?.message) return hasViewOnceFlag(obj.ephemeralMessage.message, depth + 1);
  for (const k of ["imageMessage", "videoMessage", "audioMessage", "documentMessage"]) {
    if (obj[k]?.viewOnce === true) return true;
  }
  return false;
}

function extractMediaFromObject(obj, depth = 0) {
  if (!obj || typeof obj !== "object" || depth > 8) return null;

  if (obj.deviceSentMessage?.message) return extractMediaFromObject(obj.deviceSentMessage.message, depth + 1);
  for (const key of VIEW_ONCE_WRAPPERS) {
    if (obj[key]?.message) return extractMediaFromObject(obj[key].message, depth + 1);
  }
  if (obj.ephemeralMessage?.message) return extractMediaFromObject(obj.ephemeralMessage.message, depth + 1);
  if (obj.documentWithCaptionMessage?.message) {
    return extractMediaFromObject(obj.documentWithCaptionMessage.message, depth + 1);
  }

  if (obj.imageMessage) return { type: "image", node: obj.imageMessage, fullType: "imageMessage" };
  if (obj.videoMessage) return { type: "video", node: obj.videoMessage, fullType: "videoMessage" };
  if (obj.audioMessage) return { type: "audio", node: obj.audioMessage, fullType: "audioMessage" };
  if (obj.documentMessage) return { type: "document", node: obj.documentMessage, fullType: "documentMessage" };

  return null;
}

function isAllZeros(buf) {
  if (!buf) return false;
  const b = toBuffer(buf);
  return Boolean(b && b.length === 32 && b.every((byte) => byte === 0));
}

async function downloadViewOnceMedia(m, sock) {
  const candidates = [
    getViewOnceFromStoreById(m.id)?.message,
    getViewOnceFromStoreById(m.id)?.rawMessage,
    getRawMessageFromStoreById(m.id)?.message,
    getRawMessageFromStoreById(m.id),
    m.message,
  ].filter(Boolean);

  let mediaData = null;
  for (const cand of candidates) {
    const extracted = extractMediaFromObject(cand);
    if (!extracted?.node) continue;
    const node = extracted.node;
    const hasKey = Boolean(node.mediaKey);
    const hasUrl = Boolean(node.url || node.directPath);
    const isStub = isAllZeros(node.fileSha256);

    if (hasKey && hasUrl && !isStub) {
      mediaData = extracted;
      break;
    }
    if (hasKey && !isStub && !mediaData) mediaData = extracted;
  }

  if (!mediaData?.node) return null;
  const { type, fullType } = mediaData;
  const node = { ...mediaData.node };
  if (node.mediaKey) node.mediaKey = toBuffer(node.mediaKey);
  if (node.fileEncSha256) node.fileEncSha256 = toBuffer(node.fileEncSha256);
  if (node.fileSha256) node.fileSha256 = toBuffer(node.fileSha256);

  if (!node.mediaKey || (!node.url && !node.directPath)) return null;

  let buffer = null;
  try {
    const stream = await downloadContentFromMessage(node, type);
    const chunks = [];
    for await (const chunk of stream) chunks.push(chunk);
    buffer = Buffer.concat(chunks);
  } catch {
    const dummyMsg = { key: m.key, message: { [fullType]: node } };
    buffer = await downloadMediaMessage(
      dummyMsg,
      "buffer",
      {},
      { reuploadRequest: sock?.updateMediaMessage, logger: sock?.logger }
    );
  }

  if (!buffer?.length) return null;
  return { type, node, buffer };
}

const spyrvo = {
  cmd: ["spyrvo", "autorvo"],
  category: "owner",
  desc: "Tangkap pesan View Once secara diam-diam dan kirim hasilnya ke PC Owner",
  exec: async (m, { args, command }) => {
    if (!m.isOwner) return m.reply(res.owner);

    const pfx = m.prefix ?? ".";
    const sub = (args[0] || "").toLowerCase();
    const sub2 = (args[1] || "").toLowerCase();

    if (sub === "on" || sub === "off") {
      const next = sub === "on";
      const cur = getChatFeature(m.from).spyrvo;
      if (cur === next) {
        return m.reply(res.warn(`*SpyRVO* di chat ini sudah *${next ? "AKTIF" : "NONAKTIF"}*.`));
      }
      updateChatFeature(m.from, "spyrvo", next ? 1 : 0);
      return m.reply(
        res.success(
          next
            ? "*SpyRVO* diaktifkan untuk chat ini.\n> Setiap pesan View Once yang masuk akan ditangkap diam-diam dan dikirim langsung ke PC Owner."
            : "*SpyRVO* dinonaktifkan untuk chat ini."
        )
      );
    }

    if (sub === "global" || sub === "all") {
      if (sub2 === "on" || sub2 === "off") {
        const next = sub2 === "on";
        updateChatFeature(GLOBAL_SCOPE, "spyrvo", next ? 1 : 0);
        return m.reply(
          res.success(
            next
              ? "*SpyRVO Global* diaktifkan.\n> Semua pesan View Once dari seluruh grup/chat akan dikirim otomatis ke PC Owner."
              : "*SpyRVO Global* dinonaktifkan (kembali mengikuti pengaturan per chat)."
          )
        );
      }
      const isGlobal = getChatFeature(GLOBAL_SCOPE).spyrvo;
      return m.reply(
        res.format(
          pfx,
          `${command} global <on/off>`,
          ["on", "off"],
          `Status SpyRVO Global saat ini: *${isGlobal ? "AKTIF" : "NONAKTIF"}*.`
        )
      );
    }

    if (sub === "list") {
      const chats = getSpyRvoChats();
      const isGlobal = chats.includes(GLOBAL_SCOPE);
      const specific = chats.filter((c) => c !== GLOBAL_SCOPE);
      let text = `*♯ DAFTAR SPYRVO*\n> *Mode Global:* ${isGlobal ? "AKTIF" : "NONAKTIF"}\n`;
      if (!specific.length) {
        text += `\n_Belum ada chat/grup spesifik yang mengaktifkan SpyRVO._`;
      } else {
        text += `\n*Chat/Grup Aktif (${specific.length}):*\n`;
        specific.forEach((jid, idx) => {
          const name = jid.endsWith("@g.us") ? getGroupSettings(jid)?.name || jid : `@${normJid(jid)}`;
          text += `> ${idx + 1}. ${name} (\`${jid}\`)\n`;
        });
      }
      return m.reply(text.trim());
    }

    const chatActive = getChatFeature(m.from).spyrvo;
    const globalActive = getChatFeature(GLOBAL_SCOPE).spyrvo;
    return m.reply(
      res.format(
        pfx,
        `${command} <opsi>`,
        ["on", "off", "global on", "global off", "list"],
        `Status chat ini: *${chatActive ? "AKTIF" : "NONAKTIF"}* • Mode Global: *${globalActive ? "AKTIF" : "NONAKTIF"}*\nHasil capture dikirim diam-diam ke PC Owner (tanpa pesan di grup).`,
        "Auto-capture pesan View Once ke PC Owner"
      )
    );
  },

  before: async (m, { sock }) => {
    try {
      if (!m || m.fromMe || m.from === "status@broadcast") return false;

      const isEnabled = getChatFeature(m.from).spyrvo || getChatFeature(GLOBAL_SCOPE).spyrvo;
      if (!isEnabled) return false;

      const rawFromStore = getViewOnceFromStoreById(m.id)?.rawMessage || getRawMessageFromStoreById(m.id)?.message;
      const isVo = Boolean(m.isViewOnce || hasViewOnceFlag(m.message) || hasViewOnceFlag(rawFromStore));
      if (!isVo) return false;

      const ownerJids = resolveOwnerJids();
      if (!ownerJids.length) return false;

      // Hindari loop / kirim ulang jika pesan berasal dari PC owner sendiri
      if (!m.isGroup && ownerJids.some((oj) => normJid(oj) === normJid(m.from))) return false;

      const captured = await downloadViewOnceMedia(m, sock);
      if (!captured) return false;

      const { type, node, buffer } = captured;
      const senderNum = normJid(m.sender) || "unknown";
      const senderName = m.pushName && m.pushName !== "Unknown" ? m.pushName : senderNum;
      const originLabel = m.isGroup
        ? m.groupName || getGroupSettings(m.from)?.name || m.from
        : `Chat Pribadi (${senderName})`;

      const infoLines = [
        `*👁️ SPY VIEW ONCE*`,
        `> *Asal:* ${originLabel}`,
        `> *Pengirim:* ${senderName} (@${senderNum})`,
        `> *Tipe:* ${type.toUpperCase()}`,
      ];
      if (node.caption) infoLines.push(`> *Caption:* ${node.caption}`);
      const captionText = infoLines.join("\n");
      const mentions = m.sender ? [m.sender] : [];

      for (const ownerJid of ownerJids) {
        try {
          if (type === "image") {
            await sock.sendMessage(ownerJid, { image: buffer, caption: captionText, mentions });
          } else if (type === "video") {
            await sock.sendMessage(ownerJid, { video: buffer, caption: captionText, mentions });
          } else if (type === "audio") {
            await sock.sendMessage(ownerJid, { text: captionText, mentions });
            await sock.sendMessage(ownerJid, {
              audio: buffer,
              mimetype: node.mimetype || "audio/ogg; codecs=opus",
              ptt: Boolean(node.ptt),
            });
          } else if (type === "document") {
            await sock.sendMessage(ownerJid, {
              document: buffer,
              mimetype: node.mimetype || "application/octet-stream",
              fileName: node.fileName || `spyrvo_${Date.now()}`,
              caption: captionText,
              mentions,
            });
          }
        } catch (sendErr) {
          console.error(`[SPYRVO_SEND_ERR] ${ownerJid}:`, sendErr.message);
        }
      }
    } catch (err) {
      console.error("[SPYRVO_ERR]", err.message);
    }
    return false;
  },
};

export default spyrvo;

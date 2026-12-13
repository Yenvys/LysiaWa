import { config } from "../../src/config.js";
import { getChatFeature, getGroupSettings, getSpyRvoChats, updateChatFeature } from "../../src/database.js";
import { getRawMessageFromStoreById, getViewOnceFromStoreById } from "../../src/helper.js";
import {
  MEDIA_TYPE_MAP,
  buildDecodedMediaPayload,
  collectViewOnceCandidates,
  decryptViewOnceMedia,
  toMediaBuffer,
  unwrapViewOncePayload,
} from "../../src/lib/viewOnce.js";
import { res } from "../../src/response.js";
import { normJid } from "../../src/utils.js";

const GLOBAL_SCOPE = "__GLOBAL__";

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
        `• Status chat ini: *${chatActive ? "AKTIF" : "NONAKTIF"}* | Mode Global: *${globalActive ? "AKTIF" : "NONAKTIF"}*\n• Hasil capture dikirim diam-diam ke PC Owner (tanpa pesan di grup).`,
        "Auto-Capture Pesan View Once ke PC Owner"
      )
    );
  },

  before: async (m, { sock }) => {
    try {
      if (!m || m.fromMe || m.from === "status@broadcast") return false;

      const isEnabled = getChatFeature(m.from).spyrvo || getChatFeature(GLOBAL_SCOPE).spyrvo;
      if (!isEnabled) return false;

      const voStore = getViewOnceFromStoreById(m.id);
      const rawStore = getRawMessageFromStoreById(m.id);
      const candidates = collectViewOnceCandidates({
        stanzaId: m.id,
        previewMessages: [m.message, voStore?.rawMessage, rawStore?.message].filter(Boolean),
        extraSources: [
          voStore?.rawMessage ? { label: "ViewOnceRaw", message: voStore.rawMessage, key: voStore.key } : null,
          voStore?.message ? { label: "ViewOnceStore", message: voStore.message, key: voStore.key } : null,
          rawStore?.message ? { label: "RawStore", message: rawStore.message, key: rawStore.key } : null,
          m.message ? { label: "Incoming", message: m.message, key: m.key } : null,
        ].filter(Boolean),
      });

      const isVo = Boolean(
        m.isViewOnce ||
        candidates.some((c) => c.parsed.isViewOnce) ||
        unwrapViewOncePayload(m.message).isViewOnce
      );
      if (!isVo) return false;

      const ownerJids = resolveOwnerJids();
      if (!ownerJids.length) return false;

      // Hindari loop jika pesan berasal dari PC owner sendiri
      if (!m.isGroup && ownerJids.some((oj) => normJid(oj) === normJid(m.from))) return false;

      const senderNum = normJid(m.sender) || "unknown";
      const senderName = m.pushName && m.pushName !== "Unknown" ? m.pushName : senderNum;
      const originLabel = m.isGroup
        ? m.groupName || getGroupSettings(m.from)?.name || m.from
        : `Chat Pribadi (${senderName})`;

      const keyedMedia = candidates.filter((c) => (c.parsed.type in MEDIA_TYPE_MAP) && c.parsed.hasKeys);
      let decoded = null;
      for (const item of keyedMedia) {
        try {
          const buffer = await decryptViewOnceMedia(item.parsed.body, item.parsed.type, item.key || m.key, sock);
          decoded = { type: item.parsed.type, body: item.parsed.body, buffer };
          break;
        } catch {}
      }

      const mentions = m.sender ? [m.sender] : [];
      if (decoded) {
        const { type, body, buffer } = decoded;
        const infoLines = [
          `*👁️ SPY VIEW ONCE*`,
          `> *Asal:* ${originLabel}`,
          `> *Pengirim:* ${senderName} (@${senderNum})`,
          `> *Tipe:* ${MEDIA_TYPE_MAP[type].toUpperCase()}${type === "ptvMessage" ? " (PTV)" : ""}`,
        ];
        if (body?.caption) infoLines.push(`> *Caption:* ${body.caption}`);
        const captionText = infoLines.join("\n");
        const payload = buildDecodedMediaPayload(type, body, buffer, captionText);

        for (const ownerJid of ownerJids) {
          try {
            if (type === "audioMessage" || type === "ptvMessage" || type === "stickerMessage") {
              await sock.sendMessage(ownerJid, { text: captionText, mentions });
              await sock.sendMessage(ownerJid, payload);
            } else {
              await sock.sendMessage(ownerJid, { ...payload, mentions });
            }
          } catch (sendErr) {
            console.error(`[SPYRVO_SEND_ERR] ${ownerJid}:`, sendErr.message);
          }
        }
        return false;
      }

      // Fallback thumbnail ke PC Owner jika mediaKey dibatasi server WA
      const thumbBuf = toMediaBuffer(candidates.find((c) => c.parsed.body?.jpegThumbnail)?.parsed.body?.jpegThumbnail);
      if (thumbBuf?.length) {
        const captionText =
          `*👁️ SPY VIEW ONCE (Thumbnail)*\n` +
          `> *Asal:* ${originLabel}\n` +
          `> *Pengirim:* ${senderName} (@${senderNum})\n` +
          `> _Media penuh tidak memiliki mediaKey dari server WA._`;
        for (const ownerJid of ownerJids) {
          await sock.sendMessage(ownerJid, { image: thumbBuf, caption: captionText, mentions }).catch(() => {});
        }
      }
    } catch (err) {
      console.error("[SPYRVO_ERR]", err.message);
    }
    return false;
  },
};

export default spyrvo;

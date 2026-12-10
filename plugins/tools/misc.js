import { res } from "../../src/response.js";
import {
  getViewOnceFromStoreById,
  getRawMessageFromStoreById,
  getMessageFromStoreById,
} from "../../src/helper.js";
import {
  MEDIA_TYPE_MAP,
  buildDecodedMediaPayload,
  collectViewOnceCandidates,
  decryptViewOnceMedia,
  findDeepContextInfo,
  recordViewOnceSnapshot,
  toMediaBuffer,
} from "../../src/lib/viewOnce.js";

const DEFAULT_PP = "https://cdn.pixabay.com/photo/2015/10/05/22/37/blank-profile-picture-973460_960_720.png";

const getpp = {
  cmd: ["getpp", "pp", "foto"],
  category: "tools",
  desc: "Mengambil foto profil target WhatsApp",
  exec: async (m, { sock }) => {
    const target = m.quoted ? m.quoted.sender : m.mentionedJid?.[0] || m.sender;
    await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } });

    try {
      let ppUrl;
      try {
        ppUrl = await sock.profilePictureUrl(target, "image");
      } catch {
        ppUrl = DEFAULT_PP;
      }

      await sock.sendMessage(
        m.from,
        {
          image: { url: ppUrl },
          caption: `_JID:* @${target.split("@")[0]}_`,
          mentions: [target],
        },
        { quoted: m }
      );
      await sock.sendMessage(m.from, { react: { text: "", key: m.key } });
    } catch (e) {
      console.error("[GETPP_ERR]", e);
      await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
      await m.reply(res.error);
    }
  },
};

const rvo = {
  cmd: ["rvo", "readviewonce", "antiviewonce", "vv"],
  category: "tools",
  desc: "Membongkar isi pesan media sekali lihat (View Once) dengan multi-store & retry dekripsi",
  exec: async (m, { sock, command }) => {
    const ctx =
      m?.msg?.contextInfo ||
      m?.contextInfo ||
      findDeepContextInfo(m?.message) ||
      findDeepContextInfo(m?.quoted?.fakeObj?.message) ||
      null;

    if (!m.quoted && !ctx?.quotedMessage) {
      return m.reply(
        res.format(
          m.prefix,
          command,
          "",
          "Reply pesan media sekali lihat (View Once) dengan perintah ini",
          "Membongkar isi pesan media sekali lihat (View Once)"
        )
      );
    }

    const stanzaId =
      m?.quoted?.id ||
      m?.quoted?.key?.id ||
      m?.quoted?.fakeObj?.key?.id ||
      ctx?.stanzaId ||
      "";

    const voStore = getViewOnceFromStoreById(stanzaId);
    const rawStore = getRawMessageFromStoreById(stanzaId);
    const msgStore = getMessageFromStoreById(stanzaId);
    const fallbackKey = m?.quoted?.key || m?.quoted?.fakeObj?.key || (stanzaId ? { remoteJid: m.from, id: stanzaId } : null);

    const previewMessages = [
      m?.quoted?.fakeObj?.message,
      ctx?.quotedMessage,
      m?.quoted?.message,
      m?.quoted?.msg,
    ].filter(Boolean);

    const parsedCandidates = collectViewOnceCandidates({
      stanzaId,
      previewMessages,
      extraSources: [
        voStore?.rawMessage ? { label: "ViewOnceRaw", message: voStore.rawMessage, key: voStore.key } : null,
        voStore?.message ? { label: "ViewOnceStore", message: voStore.message, key: voStore.key } : null,
        rawStore?.message ? { label: "RawStore", message: rawStore.message, key: rawStore.key } : null,
        msgStore ? { label: "MsgStore", message: msgStore, key: fallbackKey } : null,
        m?.quoted?.fakeObj?.message ? { label: "QuotedFakeObj", message: m.quoted.fakeObj.message, key: fallbackKey } : null,
        ctx?.quotedMessage ? { label: "ContextQuoted", message: ctx.quotedMessage, key: fallbackKey } : null,
        m?.quoted?.message ? { label: "QuotedMessage", message: m.quoted.message, key: fallbackKey } : null,
        m?.quoted?.msg ? { label: "QuotedMsg", message: m.quoted.msg, key: fallbackKey } : null,
      ].filter(Boolean),
    });

    const validItems = parsedCandidates.filter((x) => x.parsed.type);
    if (!validItems.length) {
      return m.reply(
        res.warn("Pesan yang di-reply bukan merupakan media sekali lihat (View Once) atau format media tidak dikenali.")
      );
    }

    const keyedMediaItems = validItems.filter((x) => (x.parsed.type in MEDIA_TYPE_MAP) && x.parsed.hasKeys);
    const nonMediaItems = validItems.filter((x) => !(x.parsed.type in MEDIA_TYPE_MAP));

    await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } }).catch(() => {});

    let lastError = null;
    for (const item of keyedMediaItems) {
      const { type, body } = item.parsed;
      try {
        const buffer = await decryptViewOnceMedia(body, type, item.key || fallbackKey, sock);
        const captionText = body?.caption ? `*View Once Opened*\n\n${body.caption}` : "*View Once Opened*";
        const payload = buildDecodedMediaPayload(type, body, buffer, captionText);

        await sock.sendMessage(m.from, payload, { quoted: m });
        await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } }).catch(() => {});
        return;
      } catch (err) {
        lastError = err;
      }
    }

    // Jika View-Once berupa teks
    if (!keyedMediaItems.length && nonMediaItems.length) {
      for (const item of nonMediaItems) {
        const { type, body } = item.parsed;
        const textVal = type === "conversation" ? body : body?.text || body?.caption || "";
        if (textVal) {
          await sock.sendMessage(m.from, { text: `*View Once Opened*\n\n${textVal}` }, { quoted: m });
          await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } }).catch(() => {});
          return;
        }
      }
    }

    // Fallback thumbnail jika media penuh gagal / mediaKey dibatasi server WA
    const thumbBuf = toMediaBuffer(validItems.find((x) => x.parsed.body?.jpegThumbnail)?.parsed.body?.jpegThumbnail);
    const reasonText = lastError?.message
      ? lastError.message
      : "Kunci dekripsi (`mediaKey`) tidak tersedia dari server WhatsApp (batasan companion Multi-Device atau media kedaluwarsa).";

    if (thumbBuf?.length) {
      await sock.sendMessage(
        m.from,
        {
          image: thumbBuf,
          caption: `*View Once (Thumbnail Fallback)*\n> _Media penuh tidak dapat didekripsi: ${reasonText}_`,
        },
        { quoted: m }
      );
      await sock.sendMessage(m.from, { react: { text: "⚠️", key: m.key } }).catch(() => {});
      return;
    }

    await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } }).catch(() => {});
    return m.reply(
      res.warn(
        `Gagal membongkar pesan View Once!\n\n` +
        `> *Penyebab:* ${reasonText}\n` +
        `> *Tips:* Kirim ulang pesan View Once baru saat bot aktif agar snapshot tersimpan penuh.`
      )
    );
  },

  before: async (m) => {
    try {
      if (!m) return false;
      const id = m.key?.id || m.id;
      const raw = m.message || m.fakeObj?.message;
      if (id && raw) {
        recordViewOnceSnapshot(id, m.key, raw, m.messageTimestamp);
      }
    } catch {}
    return false;
  },
};

export default [getpp, rvo];

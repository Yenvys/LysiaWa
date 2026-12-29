/*
- Name   : Read View-Once (Raw Proto Snapshot + Cross-JID Store Scanner)
- Type   : Plugin ESM
- Base   : @whiskeysockets/baileys (ori baileys latest)
- follow  : https://whatsapp.com/channel/0029VbBhZWdGJP8HlbGaE63Q
- note    : jangan hapus wm plis hargai, aku juga pengen terkenal 🥺
- Author : Nimzz
 */

import { proto } from "baileys";
import { res } from "../../src/response.js";
import { getActiveSock } from "../../src/client.js";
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
  lookupViewOnceById,
  toMediaBuffer,
} from "../../src/lib/viewOnce.js";

const DEFAULT_PP = "https://cdn.pixabay.com/photo/2015/10/05/22/37/blank-profile-picture-973460_960_720.png";

const STORE_LIMIT = 3000;

// Di globalThis supaya isinya tetap ada saat plugin ini dimuat ulang.
const rvoUnavailableStore = (globalThis.__rvoUnavailableStore ??= new Map());
const boundSocketsV5 = (globalThis.__rvoBoundSocketsV5 ??= new WeakSet());

function markUnavailable(id) {
  rvoUnavailableStore.set(id, true);
  if (rvoUnavailableStore.size > STORE_LIMIT) {
    rvoUnavailableStore.delete(rvoUnavailableStore.keys().next().value);
  }
}

const isAbsentStub = (params) => params?.[0] === "Message absent from node";

globalThis.__rvoHooksV5 = {
  onClientPayload(message) {
    if (!message?.userAgent || message.devicePairingData) return;
    const androidPlatform = proto?.ClientPayload?.UserAgent?.Platform?.ANDROID ?? 0;
    message.userAgent.platform = androidPlatform;
    if (!message.userAgent.osVersion || message.userAgent.osVersion === "0.1") {
      message.userAgent.osVersion = "13";
    }
    if (!message.userAgent.device || message.userAgent.device === "Desktop") {
      message.userAgent.device = "Android";
    }
    if ("webInfo" in message) {
      delete message.webInfo;
    }
    globalThis.__rvoClientPayloadPatchedAt = Date.now();
  },
  onUpsert(payload) {
    for (const msg of payload?.messages || []) {
      const id = msg?.key?.id;
      if (!id) continue;
      if (msg.message) rvoUnavailableStore.delete(id);
      else if (msg.key.isViewOnce || isAbsentStub(msg.messageStubParameters)) markUnavailable(id);
    }
  },
  onUpdate(updates) {
    for (const item of updates || []) {
      const id = item?.key?.id;
      if (!id) continue;
      if (item.update?.message) rvoUnavailableStore.delete(id);
      else if (isAbsentStub(item.update?.messageStubParameters) && !lookupViewOnceById(id)) markUnavailable(id);
    }
  },
};

function installGlobalPatches() {
  try {
    const CP = proto?.ClientPayload;
    if (CP && !CP.__rvoV5Patched && typeof CP.encode === "function") {
      const origEncode = CP.encode;
      CP.encode = function (message, writer) {
        try {
          globalThis.__rvoHooksV5?.onClientPayload?.(message);
        } catch {}
        return origEncode.call(this, message, writer);
      };
      CP.__rvoV5Patched = true;
      return true;
    }
  } catch {}

  return false;
}

function attachSocketHooks(client, { shouldReconnect = false } = {}) {
  installGlobalPatches();
  if (!client || typeof client !== "object" || !client.ev) return;

  if (!boundSocketsV5.has(client)) {
    boundSocketsV5.add(client);

    const upsertHandler = (payload) => globalThis.__rvoHooksV5?.onUpsert?.(payload);
    const updateHandler = (updates) => globalThis.__rvoHooksV5?.onUpdate?.(updates);

    if (typeof client.ev.prependListener === "function") {
      client.ev.prependListener("messages.upsert", upsertHandler);
      client.ev.prependListener("messages.update", updateHandler);
    } else {
      client.ev.on("messages.upsert", upsertHandler);
      client.ev.on("messages.update", updateHandler);
    }
  }

  if (
    shouldReconnect &&
    client.authState?.creds?.registered &&
    client.ws?.isOpen &&
    !globalThis.__rvoReconnectedV5
  ) {
    globalThis.__rvoReconnectedV5 = true;
    setTimeout(() => {
      try {
        client.ws?.close?.();
      } catch {}
    }, 600);
  }
}

const newlyPatchedClientPayload = installGlobalPatches();
const initialSock = getActiveSock() || global.mainSock;
if (initialSock) {
  attachSocketHooks(initialSock, { shouldReconnect: newlyPatchedClientPayload });
}

function extractContextInfo(m) {
  return (
    m?.msg?.contextInfo ||
    m?.contextInfo ||
    findDeepContextInfo(m?.message) ||
    findDeepContextInfo(m?.quoted?.fakeObj?.message) ||
    null
  );
}

function getStanzaId(m, ctx) {
  return (
    m?.quoted?.id ||
    m?.quoted?.key?.id ||
    m?.quoted?.fakeObj?.key?.id ||
    ctx?.stanzaId ||
    ""
  );
}

function collectCandidates(m, ctx, stanzaId) {
  const fakeObj = m?.quoted?.fakeObj;
  const quotedKey = fakeObj?.key || m?.quoted?.key;
  const voStore = getViewOnceFromStoreById(stanzaId);
  const rawStore = getRawMessageFromStoreById(stanzaId);

  return collectViewOnceCandidates({
    stanzaId,
    previewMessages: [fakeObj?.message, ctx?.quotedMessage, m?.quoted?.message].filter(Boolean),
    extraSources: [
      { label: "ExternalStore", message: voStore?.rawMessage, key: voStore?.key },
      { label: "ExternalStore", message: voStore?.message, key: voStore?.key },
      { label: "ExternalStore", message: rawStore?.message, key: rawStore?.key },
      { label: "ExternalStore", message: getMessageFromStoreById(stanzaId), key: { id: stanzaId } },
      { label: "QuotedFakeObj", message: fakeObj?.message, key: quotedKey },
      { label: "ContextQuoted", message: ctx?.quotedMessage, key: quotedKey },
      { label: "QuotedMessage", message: m?.quoted?.message, key: m?.quoted?.key },
    ],
  });
}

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
  cmd: ["rvo", "rvo2", "vv", "vo", "readviewonce", "antiviewonce"],
  category: "tools",
  desc: "Membongkar isi pesan media sekali lihat (View Once) dengan Raw Proto Snapshot & Cross-JID Store Scanner",

  attach: async (sock) => {
    attachSocketHooks(sock);
  },

  exec: async (m, extra = {}) => {
    const { sock, command = "rvo" } = extra;
    const client = sock || getActiveSock() || global.mainSock;
    const chatJid = m.from || m.chat;
    const usedPrefix = typeof m.prefix === "string" ? m.prefix : ".";

    attachSocketHooks(client);

    const sendText = (text) =>
      typeof m.reply === "function"
        ? m.reply(text)
        : client.sendMessage(chatJid, { text }, { quoted: m });

    const ctx = extractContextInfo(m);
    const stanzaId = getStanzaId(m, ctx);

    if (!m.quoted && !ctx?.quotedMessage) {
      return sendText(
        res.format(
          usedPrefix,
          command,
          "(reply pesan View Once)",
          "Balas (reply) foto, video, atau VN sekali lihat (View Once) yang ingin dibongkar.",
          "Membongkar Pesan Media Sekali Lihat (View Once)"
        )
      );
    }

    const parsedCandidates = collectCandidates(m, ctx, stanzaId);

    const hasAnyViewOnceFlag =
      Boolean(m?.quoted?.isViewOnce) || parsedCandidates.some((x) => x.parsed.isViewOnce);
    const validItems = parsedCandidates.filter((x) => x.parsed.type);

    if (!validItems.length) {
      return sendText("Payload View-Once kosong, kirim ulang pesan sekali lihat yang baru.");
    }

    if (!hasAnyViewOnceFlag) {
      return sendText("Pesan itu bukan *View-Once!*");
    }

    const keyedMediaItems = validItems.filter((x) => (x.parsed.type in MEDIA_TYPE_MAP) && x.parsed.hasKeys);
    const unkeyedMediaItems = validItems.filter((x) => (x.parsed.type in MEDIA_TYPE_MAP) && !x.parsed.hasKeys);
    const nonMediaItems = validItems.filter((x) => !(x.parsed.type in MEDIA_TYPE_MAP));

    await client.sendMessage(chatJid, { react: { text: "⏳", key: m.key } }).catch(() => {});

    let lastError = null;

    for (const item of keyedMediaItems) {
      const { type, body } = item.parsed;
      try {
        const buffer = await decryptViewOnceMedia(body, type, item.key || m?.quoted?.key, client);
        const payload = buildDecodedMediaPayload(type, body, buffer, body.caption || "");
        const sent = await client.sendMessage(chatJid, payload, { quoted: m });
        await client.sendMessage(chatJid, { react: { text: "✅", key: m.key } }).catch(() => {});
        return sent;
      } catch (err) {
        lastError = err;
      }
    }

    if (!keyedMediaItems.length && !unkeyedMediaItems.length) {
      for (const item of nonMediaItems) {
        const { type, body, content, wrappers } = item.parsed;
        if (type === "conversation" || type === "extendedTextMessage") {
          const textVal = type === "conversation" ? body : body?.text || body?.caption || "";
          if (!textVal) continue;
          const sent = await client.sendMessage(
            chatJid,
            { text: `*View-Once (${wrappers[0] || "Text"})*\n\n${textVal}` },
            { quoted: m }
          );
          await client.sendMessage(chatJid, { react: { text: "✅", key: m.key } }).catch(() => {});
          return sent;
        }

        if (content && typeof content === "object") {
          try {
            const cloned = JSON.parse(JSON.stringify(content));
            if (cloned[type] && typeof cloned[type] === "object") {
              delete cloned[type].viewOnce;
            }
            const sent = await client.relayMessage(chatJid, cloned, {});
            await client.sendMessage(chatJid, { react: { text: "✅", key: m.key } }).catch(() => {});
            return sent;
          } catch (err) {
            lastError = err;
          }
        }
      }
    }

    if (!keyedMediaItems.length && unkeyedMediaItems.length) {
      const checkedLabels = validItems
        .map((x) => `${x.label}(keys:${x.parsed.hasKeys ? "yes" : "no"})`)
        .join(", ");
      const inRvoStore = Boolean(lookupViewOnceById(stanzaId));
      const unavailableStub = stanzaId ? rvoUnavailableStore.get(stanzaId) : null;
      const androidHandshake = Boolean(globalThis.__rvoClientPayloadPatchedAt);

      if (unavailableStub) {
        lastError = new Error(
          `Server WhatsApp mengirim stub kosong (<unavailable type="view_once">) tanpa mediaKey ` +
          `(stanzaId: ${stanzaId}, androidHandshake: ${androidHandshake ? "yes" : "no"}, sumber: ${checkedLabels}). ` +
          `Pembatasan server WhatsApp pada perangkat tertaut (companion).`
        );
      } else {
        lastError = new Error(
          `Pesan asli belum terekam di store saat dikirim (stanzaId: ${stanzaId || "none"}, inStore: ${inRvoStore}, ` +
          `androidHandshake: ${androidHandshake ? "yes" : "no"}, sumber: ${checkedLabels}). ` +
          `Pastikan bot sudah restart, lalu kirim pesan View-Once BARU dan reply dengan ${usedPrefix}${command}.`
        );
      }
    }

    const thumbCandidate = validItems.find((x) => x.parsed.body?.jpegThumbnail)?.parsed.body?.jpegThumbnail;
    if (thumbCandidate) {
      const thumbBuf = toMediaBuffer(thumbCandidate);
      if (thumbBuf?.length) {
        const sent = await client.sendMessage(
          chatJid,
          {
            image: thumbBuf,
            caption: `*Thumbnail Fallback*\n> _${lastError?.message || "Media penuh tidak tersedia."}_`,
          },
          { quoted: m }
        );
        await client.sendMessage(chatJid, { react: { text: "⚠️", key: m.key } }).catch(() => {});
        return sent;
      }
    }

    await client.sendMessage(chatJid, { react: { text: "❌", key: m.key } }).catch(() => {});
    return sendText(
      `Gagal membongkar View-Once: ${lastError?.message || "Media sudah kedaluwarsa atau belum terekam."}`
    );
  },

};

export default [getpp, rvo];

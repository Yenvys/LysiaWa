import { getContentType, jidNormalizedUser, downloadMediaMessage } from "baileys";
import db, { getLidMapping, saveContact, saveMetadata } from "./database.js";
import fs from "node:fs";
import path from "node:path";
import { getMessageFromStoreById, getRawMessageFromStoreById, groupCache, getAlbumMessages } from "./helper.js";
import { normJid } from "./utils.js";

const GROUP_CACHE_TTL = 300000;
const VIEW_ONCE_TYPES = new Set([
  "deviceSentMessage",
  "viewOnceMessageV2",
  "viewOnceMessage",
  "viewOnceMessageV2Extension",
  "ephemeralMessage",
  "documentWithCaptionMessage",
]);

const MAX_UNWRAP_DEPTH = 8;

function unwrapMessage(msg) {
  let content = msg;
  for (let depth = 0; depth < MAX_UNWRAP_DEPTH && content && typeof content === "object"; depth++) {
    if (content.deviceSentMessage?.message) {
      content = content.deviceSentMessage.message;
      continue;
    }
    const type = getContentType(content);
    if (VIEW_ONCE_TYPES.has(type)) {
      content = content[type]?.message || content[type];
    } else break;
  }
  return content;
}

export async function resolveBotIdentifiers(sock) {
  const nums = new Set();
  const me = sock?.authState?.creds?.me;
  const rawIds = [sock?.user?.id, sock?.user?.lid, me?.id, me?.lid].filter(Boolean);

  for (const id of rawIds) {
    const n = normJid(id);
    if (n) nums.add(n);
  }

  for (const id of rawIds) {
    if (typeof id !== "string") continue;
    if (id.endsWith("@s.whatsapp.net") && sock?.signalRepository?.lidMapping?.getLIDForPN) {
      try {
        const lid = await sock.signalRepository.lidMapping.getLIDForPN(jidNormalizedUser(id));
        const n = normJid(lid);
        if (n) nums.add(n);
      } catch {}
    } else if (id.endsWith("@lid")) {
      const mapped = getLidMapping(jidNormalizedUser(id)) || (await sock?.signalRepository?.lidMapping?.getPNForLID?.(jidNormalizedUser(id)).catch(() => null));
      const n = normJid(mapped);
      if (n) nums.add(n);
    }
  }

  return nums;
}

export async function resolveParticipantIdentifiers(sock, p) {
  const nums = new Set();
  const candidates = typeof p === "string" ? [p] : [p?.id, p?.jid, p?.phoneNumber, p?.lid];

  for (const c of candidates) {
    if (!c) continue;
    const n = normJid(c);
    if (n) nums.add(n);
  }

  for (const c of candidates) {
    if (typeof c !== "string" || !c.endsWith("@lid")) continue;
    const normLid = jidNormalizedUser(c);
    let mapped = getLidMapping(normLid);
    if (!mapped && sock?.signalRepository?.lidMapping?.getPNForLID) {
      try {
        mapped = await sock.signalRepository.lidMapping.getPNForLID(normLid);
      } catch {}
    }
    const n = normJid(mapped);
    if (n) nums.add(n);
  }

  return nums;
}

export const isParticipantAdmin = (p) =>
  p?.admin === "admin" || p?.admin === "superadmin" || Boolean(p?.isAdmin || p?.isSuperAdmin);

async function fetchGroupMetadataFresh(sock, groupJid, timeoutMs = 8000) {
  const metadata = await Promise.race([
    sock.groupMetadata(groupJid).catch(() => null),
    new Promise((resolve) => setTimeout(() => resolve(null), timeoutMs)),
  ]);
  if (metadata) {
    metadata._cachedAt = Date.now();
    groupCache.set(groupJid, metadata);
    setImmediate(() => {
      saveMetadata(groupJid, metadata.subject, metadata.desc?.toString(), metadata.participants);
    });
  }
  return metadata;
}

async function applyGroupMetadataFlags(sock, m, metadata) {
  m.isAdmin = false;
  m.isBotAdmin = false;
  if (!metadata) return;

  m.groupName = metadata.subject;
  const botNums = await resolveBotIdentifiers(sock);
  const senderNums = new Set(
    [normJid(m.sender), normJid(m.key?.participant), normJid(m.key?.participantAlt)].filter(Boolean)
  );

  for (const p of metadata.participants || []) {
    if (!isParticipantAdmin(p)) continue;
    const pNums = await resolveParticipantIdentifiers(sock, p);
    for (const n of pNums) {
      if (senderNums.has(n)) m.isAdmin = true;
      if (botNums.has(n)) m.isBotAdmin = true;
    }
    if (m.isAdmin && m.isBotAdmin) break;
  }
}

/**
 * Refreshes group admin/botAdmin flags directly from WhatsApp when cached
 * metadata may be stale (e.g., bot promoted while running).
 */
export async function refreshGroupAdminFlags(sock, m, { minStaleMs = 3000 } = {}) {
  if (!m?.isGroup || !sock || !m._groupMetaCachedAt) return m;
  if (Date.now() - m._groupMetaCachedAt < minStaleMs) return m;

  const metadata = await fetchGroupMetadataFresh(sock, m.from, 5000);
  if (metadata) {
    m._groupMetaCachedAt = 0;
    await applyGroupMetadataFlags(sock, m, metadata);
  }
  return m;
}

/**
 * Resolves user-supplied/mentioned/quoted JIDs to each member's exact `p.id`
 * from group metadata (preserving @lid vs @s.whatsapp.net addressingMode).
 */
export async function resolveGroupTargetJids(sock, groupJid, rawTargets = [], { quoted = null } = {}) {
  if (!groupJid?.endsWith("@g.us")) return rawTargets.filter(Boolean);

  let metadata = groupCache.get(groupJid);
  if (!metadata || Date.now() - (metadata._cachedAt || 0) >= GROUP_CACHE_TTL) {
    metadata = await sock.groupMetadata(groupJid).catch(() => metadata || null);
    if (metadata) {
      metadata._cachedAt = Date.now();
      groupCache.set(groupJid, metadata);
    }
  }

  const participants = metadata?.participants || [];
  if (!participants.length) return rawTargets.filter(Boolean);

  const participantByNum = new Map();
  for (const p of participants) {
    const pNums = await resolveParticipantIdentifiers(sock, p);
    for (const n of pNums) {
      if (!participantByNum.has(n)) participantByNum.set(n, p.id);
    }
  }

  // When replying without mentions, check both quoted.participant (wire JID) and quoted.sender as one target
  const targetGroups =
    quoted && rawTargets.length === 1 && rawTargets[0] === quoted.sender && quoted.participant
      ? [[quoted.participant, quoted.sender]]
      : rawTargets.filter(Boolean).map((t) => [t]);

  const out = [];
  const seen = new Set();
  for (const group of targetGroups) {
    let resolvedId = null;
    for (const candidate of group) {
      if (!candidate) continue;
      const tNums = await resolveParticipantIdentifiers(sock, candidate);
      for (const n of tNums) {
        if (participantByNum.has(n)) {
          resolvedId = participantByNum.get(n);
          break;
        }
      }
      if (resolvedId) break;
    }
    const finalJid = resolvedId || group[0];
    if (finalJid && !seen.has(finalJid)) {
      seen.add(finalJid);
      out.push(finalJid);
    }
  }

  return out;
}

export async function serialize(sock, m) {
  if (!m) return m;

  if (m.key) {
    m.id = m.key.id;
    m.from = jidNormalizedUser(m.key.remoteJid);
    m.isGroup = m.from.endsWith("@g.us");
    m.isNewsletter = m.from.endsWith("@newsletter");

    let participant = m.isGroup ? m.key.participant : m.from;
    if (participant?.endsWith("@lid")) {
      const normLid = jidNormalizedUser(participant);
      const alt = m.key.participantAlt?.endsWith("@s.whatsapp.net") ? m.key.participantAlt : null;
      const mapped =
        getLidMapping(normLid) ||
        alt ||
        (await sock?.signalRepository?.lidMapping?.getPNForLID?.(normLid).catch(() => null));
      if (mapped) participant = mapped;
    }
    m.sender = jidNormalizedUser(participant);
    m.fromMe = m.key.fromMe;
  }

  if (m.message) {
    const rawType = getContentType(m.message);
    const hasViewOnce =
      ["viewOnceMessageV2", "viewOnceMessage", "viewOnceMessageV2Extension"].includes(rawType) ||
      Boolean(m.message?.[rawType]?.message?.imageMessage?.viewOnce) ||
      Boolean(m.message?.[rawType]?.message?.videoMessage?.viewOnce) ||
      Boolean(m.message?.[rawType]?.message?.audioMessage?.viewOnce) ||
      Boolean(m.message?.[rawType]?.viewOnce);

    m.message = unwrapMessage(m.message) || m.message;
    m.type = getContentType(m.message);
    m.isViewOnce = hasViewOnce || Boolean(m.message?.[m.type]?.viewOnce);

    const msgContent = m.message[m.type] || {};
    m.msg = msgContent;
    m.mimetype = msgContent?.mimetype || "";
    const contextInfo = msgContent?.contextInfo || m.message?.extendedTextMessage?.contextInfo || {};

    m.newsletterName = contextInfo?.forwardedNewsletterMessageInfo?.newsletterName || null;
    m.pushName = m.pushName || msgContent?.senderName || contextInfo?.externalAdReply?.title || "Unknown";

    let body = "";
    if (m.type === "conversation") body = m.message.conversation;
    else if (m.type === "extendedTextMessage") body = msgContent?.text;
    else if (m.type === "imageMessage" || m.type === "videoMessage" || m.type === "documentMessage") body = msgContent?.caption;
    else if (m.type === "templateButtonReplyMessage") body = msgContent?.selectedId || msgContent?.selectedDisplayText;
    else if (m.type === "buttonsResponseMessage") body = msgContent?.selectedButtonId || msgContent?.selectedDisplayText;
    else if (m.type === "listResponseMessage") body = msgContent?.singleSelectReply?.selectedRowId || msgContent?.title;
    else if (m.type === "interactiveResponseMessage") {
      try {
        const nf = msgContent?.nativeFlowResponseMessage;
        const p = JSON.parse(nf?.paramsJson || nf?.responseJson || "{}");
        body = p?.id || p?.selectedId || p?.selectedRowId || msgContent?.body?.text || nf?.name || "";
      } catch {
        body = msgContent?.body?.text || "";
      }
    }
    m.body = body || "";

    if (m.isNewsletter && m.newsletterName) m.groupName = m.newsletterName;

    m.args = m.body.trim().split(/ +/).slice(1);
    m.query = m.args.join(" ");
    m.expiration = contextInfo?.expiration || 0;
    m.mentionedJid = contextInfo?.mentionedJid || [];
    m.download = () => downloadMediaMessage(m, "buffer").catch(() => null);

    const quotedHeader = contextInfo?.quotedMessage;
    if (quotedHeader) {
      const stanzaId = contextInfo.stanzaId;
      const rawQuoted = getRawMessageFromStoreById(stanzaId);
      const rawQuotedMsg = rawQuoted?.message || getMessageFromStoreById(stanzaId) || quotedHeader;
      let checkVo = rawQuotedMsg;
      for (let depth = 0; depth < MAX_UNWRAP_DEPTH && checkVo && typeof checkVo === "object"; depth++) {
        if (checkVo.deviceSentMessage?.message) checkVo = checkVo.deviceSentMessage.message;
        else if (checkVo.ephemeralMessage?.message) checkVo = checkVo.ephemeralMessage.message;
        else break;
      }
      const rawQuotedType = getContentType(checkVo);
      const isQuotedVo =
        ["viewOnceMessageV2", "viewOnceMessage", "viewOnceMessageV2Extension"].includes(rawQuotedType) ||
        Boolean(checkVo?.[rawQuotedType]?.message?.imageMessage?.viewOnce) ||
        Boolean(checkVo?.[rawQuotedType]?.message?.videoMessage?.viewOnce) ||
        Boolean(checkVo?.[rawQuotedType]?.message?.audioMessage?.viewOnce) ||
        Boolean(checkVo?.[rawQuotedType]?.viewOnce);

      const qMessage = unwrapMessage(rawQuotedMsg);
      const qType = getContentType(qMessage);
      const qMsg = qMessage?.[qType] || qMessage;

      const botNums = await resolveBotIdentifiers(sock);
      const botJid = jidNormalizedUser(sock.user?.id || sock.user?.lid);
      const rawParticipant = rawQuoted?.key?.participant || contextInfo.participant || "";
      let qJid = rawParticipant;
      if (qJid?.endsWith("@lid")) {
        const normLid = jidNormalizedUser(qJid);
        const mapped =
          getLidMapping(normLid) ||
          (await sock?.signalRepository?.lidMapping?.getPNForLID?.(normLid).catch(() => null));
        if (mapped) qJid = mapped;
      }

      const rawQNums = new Set([normJid(rawParticipant), normJid(qJid)].filter(Boolean));
      let isQuotedFromMe = false;
      if (rawQuoted?.key?.fromMe !== undefined) {
        isQuotedFromMe = Boolean(rawQuoted.key.fromMe);
      } else if (rawQNums.size) {
        isQuotedFromMe = [...rawQNums].some((n) => botNums.has(n));
      } else if (!m.isGroup) {
        isQuotedFromMe = stanzaId?.startsWith("3EB0") || stanzaId?.startsWith("BAE5") || !m.fromMe;
      }

      // Preserve the exact wire participant JID (e.g. @lid in LID groups) so WhatsApp accepts revokes/replies
      const exactWireParticipant = rawQuoted?.key?.participant || contextInfo.participant || qJid;
      const quotedKey = rawQuoted?.key?.id
        ? {
            remoteJid: rawQuoted.key.remoteJid || m.from,
            fromMe: Boolean(rawQuoted.key.fromMe),
            id: rawQuoted.key.id,
            ...(rawQuoted.key.participant ? { participant: rawQuoted.key.participant } : {}),
          }
        : {
            remoteJid: m.from,
            fromMe: isQuotedFromMe,
            id: stanzaId,
            ...(m.isGroup && !isQuotedFromMe && exactWireParticipant
              ? { participant: exactWireParticipant }
              : {}),
          };

      m.quoted = {
        id: stanzaId,
        fromMe: isQuotedFromMe,
        key: quotedKey,
        remoteJid: m.from,
        participant: contextInfo.participant || rawQuoted?.key?.participant || (isQuotedFromMe ? botJid : undefined),
        sender: isQuotedFromMe ? botJid : (qJid ? jidNormalizedUser(qJid) : (!m.isGroup ? m.sender : undefined)),
        type: qType,
        mtype: qType,
        isViewOnce: isQuotedVo || Boolean(qMsg?.viewOnce),
        message: qMessage,
        msg: qMsg,
        mimetype: qMsg?.mimetype || "",
        album: getAlbumMessages(m.from, stanzaId, {
          id: stanzaId,
          type: qType,
          sender: qJid,
          message: qMessage,
          msg: qMsg,
        }),
        text:
          qType === "conversation"
            ? qMessage.conversation
            : qType === "extendedTextMessage"
              ? qMsg?.text
              : ["imageMessage", "videoMessage", "documentMessage"].includes(qType)
                ? qMsg?.caption
                : "",
        download: () =>
          downloadMediaMessage(
            {
              key: quotedKey,
              message: qMessage,
            },
            "buffer",
            {},
            {
              reuploadRequest: sock?.updateMediaMessage,
              logger: { info: () => {}, error: () => {}, warn: () => {}, debug: () => {} },
            }
          ).catch(() => null),
      };
    }
  }

  m.isAdmin = false;
  m.isBotAdmin = false;
  m._groupMetaCachedAt = 0;

  if (m.isGroup) {
    const cached = groupCache.get(m.from);
    let metadata = cached && Date.now() - cached._cachedAt < GROUP_CACHE_TTL ? cached : null;

    if (metadata) {
      m._groupMetaCachedAt = metadata._cachedAt || Date.now();
    } else {
      metadata = await fetchGroupMetadataFresh(sock, m.from, 8000);
    }

    await applyGroupMetadataFlags(sock, m, metadata);
  }

  setImmediate(() => {
    if (m.sender && !m.fromMe) {
      saveContact(m.sender, m.key?.participant?.endsWith("@lid") ? m.key.participant : null, m.pushName);
    }
  });

  m.getResolvedText = (text) => {
    if (!text) return "";
    const matches = [...text.matchAll(/@(\d+)/g)];
    if (!matches.length) return text;

    const jids = [...new Set(matches.map((v) => `${v[1]}@s.whatsapp.net`))];
    const rows = db.prepare(`SELECT jid, pushname FROM contacts WHERE jid IN (${jids.map(() => "?").join(",")})`).all(...jids);
    const map = new Map(rows.filter((r) => r.pushname && r.pushname !== "null").map((r) => [r.jid, r.pushname]));

    return text.replace(/@(\d+)/g, (match, p1) => {
      const name = map.get(`${p1}@s.whatsapp.net`);
      return name ? `@${name}` : match;
    });
  };

  m.reply = (text, options = {}) =>
    sock.sendMessage(
      m.from,
      {
        text: String(text),
        mentions: options.mentions || [...String(text).matchAll(/@(\d+)/g)].map((v) => `${v[1]}@s.whatsapp.net`),
        ...options,
      },
      { quoted: m }
    );

  m.react = (emoji) =>
    sock.sendMessage(m.from, { react: { text: emoji, key: m.key } });

  m.tree = (dir = ".") => {
    try {
      const root = path.resolve(dir);
      const build = (currentDir, prefix = "") => {
        let res = "";
        const items = fs
          .readdirSync(currentDir, { withFileTypes: true })
          .filter((i) => !/node_modules|\.git|data.*|tmp/i.test(i.name))
          .sort((a, b) => (a.isDirectory() === b.isDirectory() ? a.name.localeCompare(b.name) : a.isDirectory() ? -1 : 1));

        for (let idx = 0; idx < items.length; idx++) {
          const item = items[idx];
          const isLast = idx === items.length - 1;
          res += `${prefix}${isLast ? "└── " : "├── "}${item.name}${item.isDirectory() ? "/" : ""}\n`;
          if (item.isDirectory()) {
            res += build(path.join(currentDir, item.name), prefix + (isLast ? "    " : "│   "));
          }
        }
        return res;
      };
      return `${path.basename(root) || "."}/\n` + (build(root) || "(empty)");
    } catch {
      return "Gagal membaca direktori";
    }
  };

  return m;
}

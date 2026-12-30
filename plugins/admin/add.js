import { getBinaryNodeChild } from "baileys";
import { getLidMapping } from "../../src/database.js";
import { res } from "../../src/response.js";
import { normJid } from "../../src/utils.js";

function normalizePhoneNumber(raw) {
  let digits = String(raw || "").replace(/\D/g, "");
  if (!digits) return "";
  if (digits.startsWith("0")) digits = `62${digits.slice(1)}`;
  if (digits.length < 7 || digits.length > 15) return "";
  return digits;
}

function extractVcardNumbers(quoted) {
  const vcards = [];
  if (quoted?.msg?.vcard) vcards.push(quoted.msg.vcard);
  if (Array.isArray(quoted?.msg?.contacts)) {
    for (const c of quoted.msg.contacts) {
      if (c?.vcard) vcards.push(c.vcard);
    }
  }
  const nums = [];
  for (const vcard of vcards) {
    const waidMatch = vcard.match(/waid=(\d{7,15})/i);
    if (waidMatch?.[1]) {
      nums.push(waidMatch[1]);
      continue;
    }
    const telMatch = vcard.match(/TEL[^:]*:([^\r\n]+)/i);
    if (telMatch?.[1]) {
      const norm = normalizePhoneNumber(telMatch[1]);
      if (norm) nums.push(norm);
    }
  }
  return nums;
}

function parseAddTargets(m, query) {
  const results = [];
  const seen = new Set();

  const pushJid = (rawJid) => {
    if (!rawJid) return;
    let jid = String(rawJid).trim();
    if (jid.endsWith("@lid")) {
      jid = getLidMapping(jid) || jid;
    }
    if (!jid.includes("@")) {
      const norm = normalizePhoneNumber(jid);
      if (!norm) return;
      jid = `${norm}@s.whatsapp.net`;
    } else if (jid.endsWith("@s.whatsapp.net")) {
      const norm = normalizePhoneNumber(normJid(jid));
      if (!norm) return;
      jid = `${norm}@s.whatsapp.net`;
    }
    const key = normJid(jid);
    if (!key || seen.has(key)) return;
    seen.add(key);
    results.push(jid);
  };

  if (m.mentionedJid?.length) {
    for (const jid of m.mentionedJid) pushJid(jid);
  }

  const rawQuery = String(query || "").trim();
  if (rawQuery) {
    const strippedQuery = rawQuery.replace(/@\d+/g, " ").trim();
    if (strippedQuery) {
      const segments = strippedQuery.split(/[,;\n]+/).map((s) => s.trim()).filter(Boolean);
      for (const seg of segments) {
        const wsTokens = seg.split(/\s+/).filter(Boolean);
        const phoneLikeTokens = wsTokens.filter((t) => normalizePhoneNumber(t));
        if (wsTokens.length > 1 && phoneLikeTokens.length === wsTokens.length) {
          for (const tok of wsTokens) pushJid(tok);
        } else {
          pushJid(seg);
        }
      }
    }
  }

  if (!results.length && m.quoted) {
    const vcardNums = extractVcardNumbers(m.quoted);
    if (vcardNums.length) {
      for (const num of vcardNums) pushJid(num);
    } else if (m.quoted.sender) {
      pushJid(m.quoted.sender);
    }
  }

  return results;
}

async function sendGroupInviteFallback(sock, groupJid, groupName, targetJid, addResultItem) {
  const addReq = addResultItem?.content ? getBinaryNodeChild(addResultItem.content, "add_request") : null;
  const reqCode = addReq?.attrs?.code;
  const reqExp = Number(addReq?.attrs?.expiration) || Math.floor(Date.now() / 1000) + 3 * 24 * 60 * 60;

  if (reqCode) {
    try {
      await sock.sendMessage(targetJid, {
        groupInvite: {
          subject: groupName,
          jid: groupJid,
          text: `Halo, kamu diundang untuk bergabung ke grup *${groupName}*.`,
          inviteCode: reqCode,
          inviteExpiration: reqExp,
        },
      });
      return true;
    } catch {}
  }

  try {
    const inviteCode = await sock.groupInviteCode(groupJid).catch(() => null);
    if (!inviteCode) return false;
    await sock.sendMessage(targetJid, {
      text: `Halo! Admin grup *${groupName}* mengundangmu untuk bergabung:\nhttps://chat.whatsapp.com/${inviteCode}`,
    });
    return true;
  } catch {
    return false;
  }
}

const addPlugin = {
  cmd: ["add", "tambah"],
  category: "admin",
  desc: "Menambahkan member ke grup (mendukung 08xxx/62xxx, multi-nomor, kontak, & undangan DM otomatis)",
  exec: async (m, { sock, command }) => {
    if (!m.isGroup) return m.reply(res.group);
    if (!m.isOwner && !m.isAdmin) return m.reply(res.admin);
    if (!m.isBotAdmin) return m.reply(res.botAdmin);

    const targets = parseAddTargets(m, m.query);
    if (!targets.length) {
      return m.reply(
        res.format(
          m.prefix,
          `${command} <nomor/@tag/reply>`,
          ["081234567890", "62812xxx, 62856xxx", "@user"],
          "• Mendukung awalan 08 / +62 / 62, reply pesan/kontak, atau beberapa nomor dipisah koma\n• Jika target mengaktifkan privasi grup, bot otomatis mengirim undangan via chat pribadi",
          "Menambahkan member ke grup"
        )
      );
    }

    if (targets.length > 20) {
      return m.reply(res.warn("Maksimal 20 nomor sekaligus dalam satu perintah untuk menghindari pembatasan WhatsApp."));
    }

    await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } }).catch(() => {});

    try {
      const meta = await sock.groupMetadata(m.from).catch(() => null);
      const groupName = meta?.subject || m.groupName || "Grup WhatsApp";
      const existingIds = new Set();
      for (const p of meta?.participants || []) {
        if (p.id) existingIds.add(normJid(p.id));
        if (p.phoneNumber) existingIds.add(normJid(p.phoneNumber));
        if (p.lid) existingIds.add(normJid(p.lid));
      }

      const added = [];
      const invited = [];
      const alreadyIn = [];
      const notRegistered = [];
      const failed = [];
      const toAdd = [];

      for (const jid of targets) {
        if (existingIds.has(normJid(jid))) {
          alreadyIn.push(jid);
        } else {
          toAdd.push(jid);
        }
      }

      const verifiedTargets = [];
      const phoneTargets = toAdd.filter((j) => j.endsWith("@s.whatsapp.net"));
      const nonPhoneTargets = toAdd.filter((j) => !j.endsWith("@s.whatsapp.net"));

      if (phoneTargets.length && typeof sock.onWhatsApp === "function") {
        const checkRes = await sock.onWhatsApp(...phoneTargets.map((j) => normJid(j))).catch(() => null);
        if (Array.isArray(checkRes)) {
          if (phoneTargets.length === 1 && checkRes.length === 1 && checkRes[0]?.exists && checkRes[0]?.jid) {
            verifiedTargets.push(checkRes[0].jid);
          } else {
            const checkMap = new Map(checkRes.filter((r) => r?.exists && r?.jid).map((r) => [normJid(r.jid), r.jid]));
            for (const jid of phoneTargets) {
              const canonicalJid = checkMap.get(normJid(jid));
              if (canonicalJid) {
                verifiedTargets.push(canonicalJid);
              } else {
                notRegistered.push(jid);
              }
            }
          }
        } else {
          verifiedTargets.push(...phoneTargets);
        }
      } else {
        verifiedTargets.push(...phoneTargets);
      }
      verifiedTargets.push(...nonPhoneTargets);

      for (let i = 0; i < verifiedTargets.length; i++) {
        const jid = verifiedTargets[i];
        if (i > 0) await new Promise((r) => setTimeout(r, 500));

        try {
          const result = await sock.groupParticipantsUpdate(m.from, [jid], "add");
          const item = Array.isArray(result) ? result[0] : null;
          const status = String(item?.status || "200");

          if (status === "200") {
            added.push(jid);
          } else if (status === "409") {
            alreadyIn.push(jid);
          } else if (status === "404") {
            notRegistered.push(jid);
          } else if (status === "403" || status === "408") {
            const reasonLabel = status === "408" ? "baru keluar grup" : "privasi grup aktif";
            const sentInvite = await sendGroupInviteFallback(sock, m.from, groupName, jid, item);
            if (sentInvite) {
              invited.push({ jid, reason: reasonLabel });
            } else {
              failed.push({ jid, reason: `${reasonLabel}, gagal kirim undangan DM` });
            }
          } else if (status === "401") {
            failed.push({ jid, reason: "bot diblokir atau tidak diizinkan" });
          } else {
            failed.push({ jid, reason: `ditolak WhatsApp (kode ${status})` });
          }
        } catch (err) {
          failed.push({ jid, reason: err?.message || "gagal menghubungi server WhatsApp" });
        }
      }

      const mentions = [
        ...added,
        ...invited.map((x) => x.jid),
        ...alreadyIn,
        ...failed.map((x) => x.jid),
      ];
      const tag = (jid) => `@${normJid(jid)}`;
      const lines = [];

      if (added.length) {
        lines.push(`✅ *Berhasil ditambahkan (${added.length}):*`);
        lines.push(...added.map((j) => `> • ${tag(j)}`));
      }
      if (invited.length) {
        lines.push(`${lines.length ? "\n" : ""}📩 *Undangan dikirim ke chat pribadi (${invited.length}):*`);
        lines.push(...invited.map((x) => `> • ${tag(x.jid)} _(${x.reason})_`));
      }
      if (alreadyIn.length) {
        lines.push(`${lines.length ? "\n" : ""}ℹ️ *Sudah berada di grup (${alreadyIn.length}):*`);
        lines.push(...alreadyIn.map((j) => `> • ${tag(j)}`));
      }
      if (notRegistered.length) {
        lines.push(`${lines.length ? "\n" : ""}🔍 *Tidak terdaftar di WhatsApp (${notRegistered.length}):*`);
        lines.push(...notRegistered.map((j) => `> • ${normJid(j)}`));
      }
      if (failed.length) {
        lines.push(`${lines.length ? "\n" : ""}❌ *Gagal ditambahkan (${failed.length}):*`);
        lines.push(...failed.map((x) => `> • ${tag(x.jid)} _(${x.reason})_`));
      }

      const reactEmoji = added.length || invited.length ? "✅" : alreadyIn.length && !failed.length && !notRegistered.length ? "ℹ️" : "❌";
      await sock.sendMessage(m.from, { react: { text: reactEmoji, key: m.key } }).catch(() => {});
      return m.reply(lines.join("\n") || res.error("Tidak ada target yang dapat diproses."), { mentions });
    } catch (e) {
      console.error("[ADD_MEMBER_ERR]", e);
      await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } }).catch(() => {});
      return m.reply(res.error(`Gagal menambahkan member: ${e.message || e}`));
    }
  },
};

export default addPlugin;

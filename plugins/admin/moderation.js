import { getBinaryNodeChild } from "baileys";
import { config } from "../../src/config.js";
import {
  clearGroupMutedMembers,
  getLidMapping,
  getMutedMembers,
  muteGroupMember,
  unmuteGroupMember,
} from "../../src/database.js";
import { groupCache } from "../../src/helper.js";
import { res } from "../../src/response.js";
import * as serializeMod from "../../src/serialize.js";
import { normJid, resolveTargets } from "../../src/utils.js";

const isOwnerJid = (jid) => {
  const num = normJid(jid);
  const owners = Array.isArray(config.ownerNumbers) ? config.ownerNumbers : [];
  return owners.some((o) => normJid(o) === num);
};

function createChatAccessPlugin(mode, cmd, emoji, desc, successText, failPrefix) {
  return {
    cmd,
    category: "admin",
    desc,
    exec: async (m, { sock }) => {
      if (!m.isGroup) return m.reply(res.group);
      if (!m.isOwner && !m.isAdmin) return m.reply(res.admin);
      if (!m.isBotAdmin) return m.reply(res.botAdmin);

      try {
        await sock.groupSettingUpdate(m.from, mode);
        await m.react(emoji);
        return m.reply(res.success(successText));
      } catch (e) {
        console.error(`[${mode.toUpperCase()}_ERR]`, e);
        await m.react("❌");
        return m.reply(res.error(`${failPrefix}: ${e.message || e}`));
      }
    },
  };
}

const openPlugin = createChatAccessPlugin(
  "not_announcement",
  ["open", "buka"],
  "🔓",
  "Membuka grup agar semua peserta dapat mengirim pesan",
  "Obrolan grup dibuka. Semua peserta sekarang dapat mengirim pesan.",
  "Gagal membuka grup"
);

const closePlugin = createChatAccessPlugin(
  "announcement",
  ["close", "tutup"],
  "🔒",
  "Menutup grup agar hanya admin yang dapat mengirim pesan",
  "Obrolan grup ditutup. Hanya admin yang dapat mengirim pesan.",
  "Gagal menutup grup"
);

const kickPlugin = {
  cmd: ["kick", "tendang", "kickall", "kicksemua", "ratain"],
  category: "admin",
  desc: "Mengeluarkan member atau semua member non-admin dari grup",
  exec: async (m, { sock, command }) => {
    if (!m.isGroup) return m.reply(res.group);
    if (!m.isOwner && !m.isAdmin) return m.reply(res.admin);
    if (!m.isBotAdmin) return m.reply(res.botAdmin);

    const isAll = ["kickall", "kicksemua", "ratain"].includes(command) || m.query?.trim()?.toLowerCase() === "all";

    if (isAll) {
      await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } });
      let waitMsg = null;

      try {
        const meta = await sock.groupMetadata(m.from).catch(() => null);
        if (!meta) throw new Error("Gagal mengambil metadata grup.");

        const botNum = normJid(sock.user?.id);
        const botLid = normJid(sock.user?.lid);

        const targets = (meta.participants || [])
          .filter((p) => {
            const num = normJid(p.id);
            const lid = normJid(p.lid);
            const isBot = (botNum && (num === botNum || lid === botNum)) || (botLid && (num === botLid || lid === botLid));
            const isGroupAdmin = p.admin === "admin" || p.admin === "superadmin";
            return !isBot && !isGroupAdmin && !isOwnerJid(p.id);
          })
          .map((p) => p.id);

        if (targets.length === 0) {
          await sock.sendMessage(m.from, { react: { text: "ℹ️", key: m.key } });
          return m.reply(res.empty("Tidak ada member non-admin yang bisa dikeluarkan."));
        }

        waitMsg = await m.reply(`_Mengeluarkan *${targets.length}* member non-admin dari grup..._`);
        await sock.groupParticipantsUpdate(m.from, targets, "remove");
        await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
        return sock.sendMessage(m.from, {
          text: res.success(`Berhasil mengeluarkan *${targets.length}* member non-admin dari grup.`),
          edit: waitMsg.key,
        });
      } catch (err) {
        console.error("[KICKALL ERROR]", err);
        await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
        if (waitMsg?.key) {
          return sock.sendMessage(m.from, { text: res.error(`Gagal mengeluarkan member: ${err.message}`), edit: waitMsg.key });
        }
        return m.reply(res.error(`Gagal mengeluarkan member: ${err.message}`));
      }
    }

    const botNum = normJid(sock.user?.id);
    const botLid = normJid(sock.user?.lid);
    const rawTargets = resolveTargets(m, m.query);

    if (!rawTargets.length) {
      return m.reply(
        res.format(
          m.prefix,
          `${command} [@tag/reply/all]`,
          ["@user", "all"],
          "Gunakan 'all' atau perintah 'kickall' untuk mengeluarkan semua member non-admin sekaligus.",
          "Mengeluarkan member atau semua member non-admin dari grup"
        )
      );
    }

    const targets =
      typeof serializeMod.resolveGroupTargetJids === "function"
        ? await serializeMod.resolveGroupTargetJids(sock, m.from, rawTargets, { quoted: m.quoted })
        : rawTargets;

    const validTargets = targets.filter((t) => {
      const n = normJid(t);
      return n !== botNum && n !== botLid && !isOwnerJid(t);
    });

    if (!validTargets.length) return m.reply(res.owner);

    try {
      await sock.groupParticipantsUpdate(m.from, validTargets, "remove");
      groupCache.delete(m.from);
      await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
    } catch (e) {
      console.error("[KICK_MEMBER_ERR]", e);
      await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
      await m.reply(res.error);
    }
  },
};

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

const delPlugin = {
  cmd: ["del", "delete"],
  category: "admin",
  desc: "Hapus pesan di grup (reply pesan yang ingin dihapus)",
  exec: async (m, { sock }) => {
    if (!m.isGroup) return m.reply(res.group);
    if (!m.isOwner && !m.isAdmin) return m.reply(res.admin);
    if (!m.isBotAdmin) return m.reply(res.botAdmin);
    if (!m.quoted) return m.reply(res.warn("Reply pesan yang ingin dihapus!"));

    try {
      const isBotMsg = Boolean(m.quoted.fromMe);
      const wireParticipant = m.quoted.key?.participant || m.quoted.participant || m.quoted.sender;
      const deleteKey = m.quoted.key?.id
        ? {
            remoteJid: m.quoted.key.remoteJid || m.from,
            fromMe: Boolean(m.quoted.key.fromMe),
            id: m.quoted.key.id,
            ...(!m.quoted.key.fromMe && wireParticipant ? { participant: wireParticipant } : {}),
          }
        : {
            remoteJid: m.from,
            fromMe: isBotMsg,
            id: m.quoted.id,
            ...(!isBotMsg && wireParticipant ? { participant: wireParticipant } : {}),
          };

      try {
        await sock.sendMessage(m.from, { delete: deleteKey });
      } catch (firstErr) {
        if (!deleteKey.fromMe && wireParticipant && typeof serializeMod.resolveGroupTargetJids === "function") {
          const [resolvedParticipant] = await serializeMod.resolveGroupTargetJids(sock, m.from, [wireParticipant], {
            quoted: m.quoted,
          });
          if (resolvedParticipant && resolvedParticipant !== deleteKey.participant) {
            await sock.sendMessage(m.from, {
              delete: { ...deleteKey, participant: resolvedParticipant },
            });
            return;
          }
        }
        throw firstErr;
      }
    } catch (err) {
      console.error("[DEL_ERR]", err?.message || err);
      m.reply(res.error(`Gagal menghapus pesan: ${err?.message || "Pastikan bot adalah admin grup."}`));
    }
  },
};

const groupSettingPlugin = {
  cmd: ["groupsetting", "setgc", "editinfo"],
  category: "admin",
  desc: "Mengatur izin edit info grup (nama, deskripsi, foto grup)",
  exec: async (m, { sock, args, command }) => {
    if (!m.isGroup) return m.reply(res.group);
    if (!m.isOwner && !m.isAdmin) return m.reply(res.admin);
    if (!m.isBotAdmin) return m.reply(res.botAdmin);

    const action = (args[0] || "").toLowerCase();
    const validActions = { locked: "locked", kunci: "locked", unlocked: "unlocked", buka: "unlocked", bukakunci: "unlocked" };
    const selected = validActions[action];

    if (!selected) {
      return m.reply(
        res.format(
          m.prefix,
          command,
          ["locked", "unlocked"],
          "• locked / kunci: Hanya admin yang dapat mengedit info grup\n• unlocked / buka: Semua peserta dapat mengedit info grup",
          "Pengaturan Izin Edit Info Grup"
        )
      );
    }

    try {
      await sock.groupSettingUpdate(m.from, selected);
      await m.react("✅");
      const desc = selected === "locked" ? "Hanya admin yang dapat mengedit info grup." : "Semua peserta dapat mengedit info grup.";
      return m.reply(res.success(`Setelan edit info grup berhasil diubah:\n> ${desc}`));
    } catch (e) {
      console.error("[GROUPSETTING_ERR]", e);
      await m.react("❌");
      return m.reply(res.error(`Gagal mengubah setelan grup: ${e.message || e}`));
    }
  },
};

async function resolveMemberEntries(sock, groupJid, rawTargets) {
  const meta = await sock.groupMetadata(groupJid).catch(() => null);
  const participants = meta?.participants || [];
  const entries = [];
  const seen = new Set();

  for (const raw of rawTargets) {
    const tNorm = normJid(raw);
    if (!tNorm) continue;

    const participant = participants.find(
      (p) => normJid(p.id) === tNorm || normJid(p.lid) === tNorm || normJid(p.phoneNumber) === tNorm
    );

    const mappedFromLid = raw.endsWith("@lid") ? getLidMapping(raw) : participant?.id?.endsWith("@lid") ? getLidMapping(participant.id) : null;
    const canonicalPhone =
      (participant?.phoneNumber && normJid(participant.phoneNumber)) ||
      (participant?.id?.endsWith("@s.whatsapp.net") && normJid(participant.id)) ||
      (mappedFromLid && normJid(mappedFromLid)) ||
      tNorm;

    if (!canonicalPhone || seen.has(canonicalPhone)) continue;
    seen.add(canonicalPhone);

    const mentionJid =
      (participant?.phoneNumber?.includes("@") && participant.phoneNumber) ||
      (participant?.id?.endsWith("@s.whatsapp.net") && participant.id) ||
      mappedFromLid ||
      (raw.includes("@") ? raw : `${canonicalPhone}@s.whatsapp.net`);

    const allKnownIds = [
      ...new Set([canonicalPhone, tNorm, normJid(participant?.id), normJid(participant?.lid), normJid(participant?.phoneNumber)].filter(Boolean)),
    ];

    entries.push({
      canonicalId: canonicalPhone,
      mentionJid,
      allKnownIds,
      isGroupAdmin: participant?.admin === "admin" || participant?.admin === "superadmin",
    });
  }

  return { entries, participants };
}

async function replyMutedList(m) {
  const list = getMutedMembers(m.from);
  if (!list.length) return m.reply(res.empty("Tidak ada member yang sedang di-mute di grup ini."));

  const mentions = list.map((row) => (row.user_id.includes("@") ? row.user_id : `${row.user_id}@s.whatsapp.net`));
  const lines = list.map((row, idx) => `${idx + 1}. @${row.user_id}`).join("\n");
  return m.reply(`🔇 *DAFTAR MEMBER DI-MUTE*\n\n${lines}\n\n_Total: ${list.length} member_`, { mentions });
}

const mutePlugin = {
  cmd: ["mute", "bisukan"],
  category: "admin",
  desc: "Mute member grup (tidak bisa memakai bot & pesan dihapus otomatis)",
  exec: async (m, { sock, args, command }) => {
    if (!m.isGroup) return m.reply(res.group);
    if (!m.isOwner && !m.isAdmin) return m.reply(res.admin);

    if ((args[0] || "").toLowerCase() === "list") return replyMutedList(m);
    if (!m.isBotAdmin) return m.reply(res.botAdmin);

    const rawTargets = resolveTargets(m, m.query);
    if (!rawTargets.length) {
      return m.reply(
        res.format(
          m.prefix,
          `${command} <@tag/reply/nomor | off | list>`,
          ["@user", "off @user (batalkan mute)", "list (daftar member di-mute)"],
          "Member yang di-mute tidak dapat menggunakan bot dan setiap pesan yang dikirim akan dihapus otomatis. Alias `.unmute` & `.mutelist` tetap jalan.",
          "Mute & Unmute Member Grup"
        )
      );
    }

    const botNum = normJid(sock.user?.id);
    const botLid = normJid(sock.user?.lid);
    const { entries } = await resolveMemberEntries(sock, m.from, rawTargets);

    const mutedNow = [];
    const skipped = [];

    for (const entry of entries) {
      const isBot = entry.allKnownIds.some((id) => id === botNum || id === botLid);
      const isOwnerTarget = entry.allKnownIds.some((id) => isOwnerJid(id));
      if (isBot || isOwnerTarget) {
        skipped.push(`@${entry.canonicalId} (bot/owner)`);
        continue;
      }
      if (entry.isGroupAdmin && !m.isOwner) {
        skipped.push(`@${entry.canonicalId} (admin grup)`);
        continue;
      }

      muteGroupMember(m.from, entry.canonicalId, normJid(m.sender));
      mutedNow.push(entry);
    }

    if (!mutedNow.length) {
      return m.reply(res.warn(`Tidak ada target yang bisa di-mute.\n> Dilewati: ${skipped.join(", ") || "-"}`), {
        mentions: entries.map((e) => e.mentionJid),
      });
    }

    await m.react("🔇");
    const tags = mutedNow.map((e) => `@${e.canonicalId}`).join(", ");
    const skipNote = skipped.length ? `\n> Dilewati: ${skipped.join(", ")}` : "";
    return m.reply(
      res.success(`${tags} telah di-mute di grup ini.\n> Akses bot diblokir dan pesan baru akan dihapus otomatis.${skipNote}`),
      { mentions: mutedNow.map((e) => e.mentionJid) }
    );
  },
};

const unmutePlugin = {
  cmd: ["unmute", "unbisukan"],
  category: "admin",
  desc: "Membatalkan mute member grup agar dapat mengirim pesan dan memakai bot kembali",
  exec: async (m, { sock, args, query, command }) => {
    if (!m.isGroup) return m.reply(res.group);
    if (!m.isOwner && !m.isAdmin) return m.reply(res.admin);

    if ((args[0] || "").toLowerCase() === "all") {
      const count = clearGroupMutedMembers(m.from);
      if (!count) return m.reply(res.empty("Tidak ada member yang sedang di-mute di grup ini."));
      await m.react("🔊");
      return m.reply(res.success(`Berhasil meng-unmute seluruh member (*${count}* orang) di grup ini.`));
    }

    const rawTargets = resolveTargets(m, query ?? m.query);
    if (!rawTargets.length) {
      return m.reply(
        res.format(
          m.prefix,
          `${command} <@tag/reply/nomor/all>`,
          ["@user", "all"],
          "Tag, reply pesan, atau tulis nomor member yang ingin di-unmute (atau `all` untuk semua).",
          "Unmute Member Grup"
        )
      );
    }

    const { entries } = await resolveMemberEntries(sock, m.from, rawTargets);
    const unmuted = [];
    const notMuted = [];

    for (const entry of entries) {
      let removed = false;
      for (const id of entry.allKnownIds) {
        if (unmuteGroupMember(m.from, id)) removed = true;
      }
      if (removed) unmuted.push(entry);
      else notMuted.push(entry);
    }

    if (!unmuted.length) {
      const tags = notMuted.map((e) => `@${e.canonicalId}`).join(", ");
      return m.reply(res.warn(`${tags} tidak sedang dalam status mute.`), {
        mentions: notMuted.map((e) => e.mentionJid),
      });
    }

    await m.react("🔊");
    const tags = unmuted.map((e) => `@${e.canonicalId}`).join(", ");
    return m.reply(res.success(`${tags} telah di-unmute dan dapat mengirim pesan serta memakai bot kembali.`), {
      mentions: unmuted.map((e) => e.mentionJid),
    });
  },
};

const mutelistPlugin = {
  cmd: ["mutelist", "listmute"],
  category: "admin",
  desc: "Lihat daftar member yang sedang di-mute di grup",
  exec: async (m) => {
    if (!m.isGroup) return m.reply(res.group);
    if (!m.isOwner && !m.isAdmin) return m.reply(res.admin);
    return replyMutedList(m);
  },
};

const groupPlugin = {
  cmd: ["group", "gc", "open", "buka", "close", "tutup", "groupsetting", "editinfo"],
  category: "admin",
  desc: "Buka/tutup chat grup dan atur izin edit info grup (open, close, locked, unlocked)",
  exec: async (m, ctx) => {
    const cmd = String(ctx.command || "group").toLowerCase();
    if (cmd === "open" || cmd === "buka") return openPlugin.exec(m, ctx);
    if (cmd === "close" || cmd === "tutup") return closePlugin.exec(m, ctx);
    if (cmd === "groupsetting" || cmd === "editinfo") return groupSettingPlugin.exec(m, ctx);

    const args = ctx.args || [];
    const sub = (args[0] || "").toLowerCase();
    if (sub === "open" || sub === "buka") return openPlugin.exec(m, { ...ctx, command: "open" });
    if (sub === "close" || sub === "tutup") return closePlugin.exec(m, { ...ctx, command: "close" });
    if (["locked", "kunci", "unlocked", "bukakunci"].includes(sub)) {
      return groupSettingPlugin.exec(m, { ...ctx, command: "groupsetting" });
    }
    if (sub === "info" || sub === "editinfo" || sub === "setting") {
      const restArgs = args.slice(1);
      const restText = restArgs.join(" ");
      return groupSettingPlugin.exec(m, { ...ctx, args: restArgs, text: restText, query: restText, command: "groupsetting" });
    }

    return m.reply(
      res.format(
        m.prefix,
        `${cmd} <open|close|locked|unlocked>`,
        ["open", "close", "locked", "unlocked"],
        "• *open / close:* buka atau tutup obrolan grup\n• *locked / unlocked:* batasi izin edit info grup\n• Alias lama: `.open`, `.close`, `.editinfo`",
        "Pengaturan Akses Grup"
      )
    );
  },
};

const muteRouterPlugin = {
  cmd: ["mute", "bisukan", "unmute", "unbisukan", "mutelist", "listmute"],
  category: "admin",
  desc: "Mute/unmute member grup dan lihat daftar member di-mute",
  exec: async (m, ctx) => {
    const cmd = String(ctx.command || "mute").toLowerCase();
    if (cmd === "unmute" || cmd === "unbisukan") return unmutePlugin.exec(m, ctx);
    if (cmd === "mutelist" || cmd === "listmute") return mutelistPlugin.exec(m, ctx);

    const args = ctx.args || [];
    const sub = (args[0] || "").toLowerCase();
    if (sub === "off" || sub === "unmute" || sub === "del" || sub === "hapus") {
      const restArgs = args.slice(1);
      const restText = restArgs.join(" ");
      return unmutePlugin.exec(m, { ...ctx, args: restArgs, text: restText, query: restText, command: "unmute" });
    }

    return mutePlugin.exec(m, ctx);
  },
};

export default [groupPlugin, kickPlugin, addPlugin, delPlugin, muteRouterPlugin];

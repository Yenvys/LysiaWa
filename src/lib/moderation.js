import { getLidMapping, getMutedMembers } from "../database.js";
import { res } from "../response.js";
import { normJid } from "../utils.js";

export function createChatAccessPlugin(mode, cmd, emoji, desc, successText, failPrefix) {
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

export async function resolveMemberEntries(sock, groupJid, rawTargets) {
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

export async function replyMutedList(m) {
  const list = getMutedMembers(m.from);
  if (!list.length) return m.reply(res.empty("Tidak ada member yang sedang di-mute di grup ini."));

  const mentions = list.map((row) => (row.user_id.includes("@") ? row.user_id : `${row.user_id}@s.whatsapp.net`));
  const lines = list.map((row, idx) => `${idx + 1}. @${row.user_id}`).join("\n");
  return m.reply(`🔇 *DAFTAR MEMBER DI-MUTE*\n\n${lines}\n\n_Total: ${list.length} member_`, { mentions });
}

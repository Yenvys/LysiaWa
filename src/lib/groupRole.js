import { groupCache } from "../helper.js";
import { res } from "../response.js";
import * as serializeMod from "../serialize.js";
import { normJid, resolveTargets } from "../utils.js";

export const checkAdminFlag = (p) =>
  typeof serializeMod.isParticipantAdmin === "function"
    ? serializeMod.isParticipantAdmin(p)
    : p?.admin === "admin" || p?.admin === "superadmin" || Boolean(p?.isAdmin || p?.isSuperAdmin);

export const collectBotNums = async (sock) => {
  if (typeof serializeMod.resolveBotIdentifiers === "function") {
    return serializeMod.resolveBotIdentifiers(sock);
  }
  const me = sock?.authState?.creds?.me;
  return new Set([sock?.user?.id, sock?.user?.lid, me?.id, me?.lid].map(normJid).filter(Boolean));
};

export const collectParticipantNums = async (sock, p) => {
  if (typeof serializeMod.resolveParticipantIdentifiers === "function") {
    return serializeMod.resolveParticipantIdentifiers(sock, p);
  }
  return new Set([p?.id, p?.jid, p?.phoneNumber, p?.lid].map(normJid).filter(Boolean));
};

const resolveRoleTargets = async (sock, m, rawTargets) => {
  if (typeof serializeMod.resolveGroupTargetJids === "function") {
    return serializeMod.resolveGroupTargetJids(sock, m.from, rawTargets, { quoted: m.quoted });
  }
  return rawTargets;
};

export function createRolePlugin(action, cmd, desc, promptNote, successVerb, failPrefix) {
  return {
    cmd,
    category: "admin",
    desc,
    exec: async (m, { sock, query, command }) => {
      if (!m.isGroup) return m.reply(res.group);
      if (!m.isOwner && !m.isAdmin) return m.reply(res.admin);
      if (!m.isBotAdmin) return m.reply(res.botAdmin);

      const rawTargets = resolveTargets(m, query);
      if (!rawTargets.length) {
        return m.reply(
          res.format(
            m.prefix,
            `${command} <@tag / reply>`,
            ["@user", "(reply pesan target)"],
            "Tag atau balas pesan member yang ingin diubah jabatannya.",
            promptNote
          )
        );
      }

      const targets = await resolveRoleTargets(sock, m, rawTargets);
      const displayTargets = m.quoted?.sender ? [m.quoted.sender] : rawTargets;

      try {
        const result = await sock.groupParticipantsUpdate(m.from, targets, action);
        groupCache.delete(m.from);

        const failed = Array.isArray(result) ? result.filter((r) => r?.status && String(r.status) !== "200") : [];
        if (failed.length && failed.length === targets.length) {
          throw new Error(`Ditolak WhatsApp (status ${failed.map((f) => f.status).join(", ")})`);
        }

        await m.react("✅");
        const mentionIds = displayTargets.length === targets.length ? displayTargets : targets;
        const mentionsText = mentionIds.map((t) => `@${normJid(t)}`).join(", ");
        return m.reply(res.success(`Berhasil ${successVerb} ${mentionsText}.`), { mentions: mentionIds });
      } catch (e) {
        groupCache.delete(m.from);
        console.error(`[${action.toUpperCase()}_ERR]`, e);
        await m.react("❌");

        const is403 = e?.data === 403 || /forbidden/i.test(e?.message || "");
        if (is403) {
          const freshMeta = await sock.groupMetadata(m.from).catch(() => null);
          const botNums = await collectBotNums(sock);
          let stillBotAdmin = false;
          for (const p of freshMeta?.participants || []) {
            if (!checkAdminFlag(p)) continue;
            const pNums = await collectParticipantNums(sock, p);
            if ([...pNums].some((n) => botNums.has(n))) {
              stillBotAdmin = true;
              break;
            }
          }
          if (freshMeta && !stillBotAdmin) {
            return m.reply(res.botAdmin);
          }
          return m.reply(
            res.error(
              `${failPrefix}: Akses ditolak WhatsApp (403). Pastikan target masih ada di grup dan bukan pembuat grup (superadmin) atau admin lain yang dilindungi.`
            )
          );
        }

        return m.reply(res.error(`${failPrefix}: ${e.message || e}`));
      }
    },
  };
}

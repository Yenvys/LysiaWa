import { hasOwnerNumber } from "../../src/defender.js";
import { groupCache } from "../../src/helper.js";
import { res } from "../../src/response.js";
import * as serializeMod from "../../src/serialize.js";
import { resolveTargets } from "../../src/utils.js";

const isBotOrOwner = async (sock, participant) => {
  const nums = await serializeMod.resolveParticipantIdentifiers(sock, participant);
  const botNums = await serializeMod.resolveBotIdentifiers(sock);
  return hasOwnerNumber(nums) || [...nums].some((n) => botNums.has(n));
};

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

        const targets = [];
        for (const p of meta.participants || []) {
          if (!serializeMod.isParticipantAdmin(p) && !(await isBotOrOwner(sock, p))) targets.push(p.id);
        }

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

    const participants = groupCache.get(m.from)?.participants || [];
    const validTargets = [];
    for (const t of targets) {
      if (!(await isBotOrOwner(sock, participants.find((p) => p.id === t) || t))) validTargets.push(t);
    }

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

export default kickPlugin;

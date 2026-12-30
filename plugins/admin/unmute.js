import { clearGroupMutedMembers, unmuteGroupMember } from "../../src/database.js";
import { res } from "../../src/response.js";
import { resolveTargets } from "../../src/utils.js";
import { resolveMemberEntries } from "../../src/lib/moderation.js";

export const unmutePlugin = {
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

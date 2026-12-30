import { res } from "../../src/response.js";

const leftPlugin = {
  cmd: ["left", "leftgc", "leavegc", "out"],
  category: "owner",
  desc: "Mengeluarkan bot dari grup saat ini atau berdasarkan JID/indeks.",
  exec: async (m, { sock, args = [], command }) => {
    if (!m.isOwner) return m.reply(res.owner);

    const firstArg = args[0]?.trim();

    if (firstArg?.toLowerCase() === "list") {
      const participating = await sock.groupFetchAllParticipating().catch(() => ({}));
      const groups = Object.values(participating).sort((a, b) =>
        String(a.subject || "").localeCompare(String(b.subject || ""))
      );
      if (!groups.length) return m.reply(res.empty("Bot belum tergabung di grup mana pun."));

      global.leftGroupCache = groups.map((g) => ({ jid: g.id, subject: g.subject || "Tanpa Nama" }));
      const lines = global.leftGroupCache
        .map((g, i) => `${i + 1}. *${g.subject}*\n     └ ${g.jid}`)
        .join("\n\n");
      return m.reply(
        `⌗ *DAFTAR GRUP AKTIF (${groups.length})*\n\n${lines}\n\n` +
          `_Gunakan ${m.prefix}${command} <nomor | JID> untuk keluar dari grup._`
      );
    }

    let targetJid = null;
    if (firstArg && /^\d+$/.test(firstArg) && global.leftGroupCache?.[Number(firstArg) - 1]) {
      targetJid = global.leftGroupCache[Number(firstArg) - 1].jid;
    } else if (firstArg?.endsWith("@g.us")) {
      targetJid = firstArg;
    } else if (!firstArg && m.isGroup) {
      targetJid = m.from;
    }

    if (!targetJid) {
      return m.reply(
        res.format(
          m.prefix,
          command,
          "[JID_grup | nomor | list]",
          `Jalankan di dalam grup, atau pakai ${m.prefix}${command} list untuk melihat daftar JID grup`,
          "Mengeluarkan bot dari grup"
        )
      );
    }

    try {
      const meta = await sock.groupMetadata(targetJid).catch(() => null);
      const subject = meta?.subject || targetJid;

      if (targetJid === m.from) {
        await m.reply("_Pamit undur diri atas perintah Owner._");
      }

      await sock.groupLeave(targetJid);

      if (targetJid !== m.from) {
        return m.reply(`_Sukses keluar dari grup *${subject}* (${targetJid})._`);
      }
    } catch (err) {
      return m.reply(res.error(`Gagal keluar dari grup: ${err?.message || "Terjadi kesalahan."}`));
    }
  },
};

export default leftPlugin;

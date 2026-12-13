import { res } from "../../src/response.js";
import { getInputText } from "../../src/utils.js";

const INVITE_URL_REGEX = /(?:https?:\/\/)?chat\.whatsapp\.com\/(?:invite\/)?([0-9A-Za-z]{20,24})/i;
const INVITE_CODE_REGEX = /^[0-9A-Za-z]{20,24}$/;

/**
 * Extract a WhatsApp group invite code from text or a direct code string.
 * @param {string} raw
 * @returns {string | null}
 */
function extractInviteCode(raw) {
  const input = String(raw || "").trim();
  if (!input) return null;
  const match = input.match(INVITE_URL_REGEX);
  if (match?.[1]) return match[1];
  const token = input.split(/\s+/)[0];
  return INVITE_CODE_REGEX.test(token) ? token : null;
}

const joinPlugin = {
  cmd: ["join", "joingc"],
  category: "owner",
  desc: "Memasukkan bot ke grup melalui tautan undangan WhatsApp.",
  exec: async (m, { sock, args = [], command }) => {
    if (!m.isOwner) return m.reply(res.owner);

    const rawInput = getInputText(m, args);
    const inviteCode = extractInviteCode(rawInput);

    if (!inviteCode) {
      return m.reply(
        res.format(
          m.prefix,
          `${command} <link_grup>`,
          "https://chat.whatsapp.com/xxxxxxxx",
          "Tempelkan atau reply tautan undangan grup WhatsApp (chat.whatsapp.com/...).",
          "Memasukkan Bot ke Grup via Tautan Undangan"
        )
      );
    }

    await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } });

    try {
      const groupJid = await sock.groupAcceptInvite(inviteCode);
      const meta = groupJid ? await sock.groupMetadata(groupJid).catch(() => null) : null;
      const subject = meta?.subject || "Grup WhatsApp";

      await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
      return m.reply(
        `*BERHASIL BERGABUNG KE GRUP*\n\n` +
          `> *Grup:* ${subject}\n` +
          `> *JID:* ${groupJid || "-"}`
      );
    } catch (err) {
      const msg = String(err?.message || err || "");
      if (/pending|approval|admin|409|401/i.test(msg)) {
        await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
        return m.reply("_Permintaan bergabung telah dikirim dan menunggu persetujuan admin grup._");
      }
      await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
      return m.reply(res.error(`Gagal bergabung ke grup: ${msg || "Link tidak valid atau sudah kedaluwarsa."}`));
    }
  },
};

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

export default [joinPlugin, leftPlugin];

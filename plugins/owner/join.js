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

export default joinPlugin;

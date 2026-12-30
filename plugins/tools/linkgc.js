import { res } from "../../src/response.js";

const linkgcPlugin = {
  cmd: ["linkgc", "linkgrup", "linkgroup", "link"],
  category: "tools",
  desc: "Mengambil tautan undangan grup WhatsApp saat ini",
  exec: async (m, { sock }) => {
    if (!m.isGroup) return m.reply(res.group);
    if (!m.isBotAdmin) return m.reply(res.botAdmin);

    try {
      const code = await sock.groupInviteCode(m.from);
      return m.reply(`*LINK GRUP*\n\nhttps://chat.whatsapp.com/${code}`);
    } catch (err) {
      return m.reply(res.error(`Gagal mengambil link grup: ${err.message || err}`));
    }
  },
};

export default linkgcPlugin;

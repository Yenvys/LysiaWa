import { res } from "../../src/response.js";

export default {
  cmd: ["clearchat", "clrchat"],
  category: "owner",
  desc: "Menghapus riwayat obrolan di chat ini untuk akun bot (Khusus Owner)",
  exec: async (m, { sock }) => {
    if (!m.isOwner) return m.reply(res.owner);
    try {
      const ts = Number(m.messageTimestamp) || Math.floor(Date.now() / 1000);
      await sock.chatModify(
        { delete: true, lastMessages: [{ key: m.key, messageTimestamp: ts }] },
        m.from
      );
      return m.reply(res.success("Riwayat obrolan berhasil dihapus."));
    } catch (e) {
      console.error("[CLEARCHAT_ERR]", e);
      return m.reply(res.error(`Gagal menghapus obrolan: ${e.message || e}`));
    }
  },
};

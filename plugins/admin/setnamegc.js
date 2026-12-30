import { res } from "../../src/response.js";

export const setnamegcPlugin = {
  cmd: ["setnamegc", "setnamagc", "setsubject"],
  category: "admin",
  desc: "Mengubah subjek / nama grup WhatsApp",
  exec: async (m, { sock, text, query, args, command }) => {
    if (!m.isGroup) return m.reply(res.group);
    if (!m.isOwner && !m.isAdmin) return m.reply(res.admin);
    if (!m.isBotAdmin) return m.reply(res.botAdmin);

    const input = (query || text || args?.join(" ") || m.query || "").trim();
    if (!input) {
      return m.reply(res.format(m.prefix, command, "Komunitas Lysia Official", "Ketik nama atau subjek baru untuk grup.", "Ubah Nama / Subjek Grup"));
    }
    if (input.length > 100) return m.reply(res.warn("Nama grup maksimal 100 karakter!"));

    try {
      await sock.groupUpdateSubject(m.from, input);
      await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
      return m.reply(res.success(`Nama grup berhasil diperbarui menjadi:\n> *${input}*`));
    } catch (e) {
      await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
      return m.reply(res.error(`Gagal mengubah nama grup: ${e.message || e}`));
    }
  },
};

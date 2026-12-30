import { res } from "../../src/response.js";
import { getInputText } from "../../src/utils.js";

export const setdescPlugin = {
  cmd: ["setdesc", "setdesk", "setdescription"],
  category: "admin",
  desc: "Mengubah deskripsi grup WhatsApp",
  exec: async (m, { sock, text, query, args, command }) => {
    if (!m.isGroup) return m.reply(res.group);
    if (!m.isOwner && !m.isAdmin) return m.reply(res.admin);
    if (!m.isBotAdmin) return m.reply(res.botAdmin);

    const input = getInputText(m, { query, text, args });
    if (!input) {
      return m.reply(
        res.format(
          m.prefix,
          command,
          "Selamat datang di grup kami, harap patuhi peraturan dan jaga ketertiban!",
          "Ketik deskripsi baru atau balas (reply) pesan yang ingin dijadikan deskripsi grup.",
          "Ubah Deskripsi Grup"
        )
      );
    }

    try {
      await sock.groupUpdateDescription(m.from, input);
      await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
      return m.reply(res.success("Deskripsi grup berhasil diperbarui."));
    } catch (e) {
      await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
      return m.reply(res.error(`Gagal memperbarui deskripsi grup: ${e.message || e}`));
    }
  },
};

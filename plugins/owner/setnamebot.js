import { res } from "../../src/response.js";
import { getInputText } from "../../src/utils.js";

export const setnamebotPlugin = {
  cmd: ["setnamebot", "setbotname", "setnamabot"],
  category: "owner",
  desc: "Mengubah nama tampilan bot di profil WhatsApp dan konfigurasi",
  exec: async (m, { sock, handler, text, query, args, command }) => {
    if (!m.isOwner) return m.reply(res.owner);

    const input = getInputText(m, { query, text, args });
    if (!input) {
      return m.reply(res.format(m.prefix, command, "Lysia Multi-Device", "Masukkan nama baru untuk bot.", "Ubah Nama Tampilan Bot"));
    }

    try {
      try {
        await sock.updateProfileName(input);
      } catch (errProfile) {
        console.warn("[SETNAMEBOT WARN] WhatsApp profile name update skipped:", errProfile.message);
      }

      await handler.changeConfig({ botName: input });

      await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
      return m.reply(res.success(`Nama bot berhasil diperbarui menjadi:\n> *${input}*`));
    } catch (e) {
      console.error("[SETNAMEBOT ERROR]", e);
      await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
      return m.reply(res.error(`Gagal mengubah nama bot: ${e.message || e}`));
    }
  },
};

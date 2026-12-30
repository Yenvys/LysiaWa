import { removeBackground } from "../../src/scrape/backgroundremover.js";
import { res } from "../../src/response.js";

const removebg = {
  cmd: ["removebg", "nobg", "hapusbg"],
  category: "media",
  desc: "Menghapus background (latar belakang) foto secara otomatis (nadermx/backgroundremover)",
  exec: async (m, { sock, args, command }) => {
    const q = m.quoted || m;
    const mime = (q.msg || q).mimetype || q.mimetype || "";

    if (!/image/.test(mime)) {
      return m.reply(
        res.format(
          m.prefix,
          `${command} [doc]`,
          ["(kirim / reply foto)", "doc (hasil PNG transparan penuh)"],
          "Kirim atau balas (reply) foto yang ingin dihapus latar belakangnya.",
          "Hapus Background Foto Otomatis"
        )
      );
    }

    const argStr = args.join(" ").toLowerCase();
    const asDoc = /\bdoc\b|-doc|document|png/i.test(argStr);
    const model = /human|person|orang/.test(argStr)
      ? "u2net_human_seg"
      : /fast|cepat|u2netp/.test(argStr)
        ? "u2netp"
        : "u2net";

    await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } });

    try {
      const buffer = await q.download();
      if (!buffer?.length) throw new Error("Gagal mengunduh gambar.");

      const result = await removeBackground(buffer, mime, model);
      const caption = `*BACKGROUND REMOVER*\n\n> *Engine:* ${result.engine}\n\n_Latar belakang foto berhasil dihapus._`;

      if (asDoc) {
        await sock.sendMessage(
          m.from,
          { document: result.buffer, mimetype: "image/png", fileName: `nobg_${Date.now()}.png`, caption },
          { quoted: m }
        );
      } else {
        await sock.sendMessage(m.from, { image: result.buffer, caption, mimetype: "image/png" }, { quoted: m });
      }

      await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
    } catch (e) {
      console.error("[REMOVE BG ERROR]", e.message);
      await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
      return m.reply(res.error(`Gagal menghapus background: ${e.message || e}`));
    }
  },
};

export default removebg;

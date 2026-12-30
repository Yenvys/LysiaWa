import { res } from "../../src/response.js";

const hidetagPlugin = {
  cmd: ["hidetag", "ht", "pengumuman"],
  category: "admin",
  desc: "Tag semua member secara tersembunyi (Admin/Owner)",
  exec: async (m, { sock, args }) => {
    if (!m.isGroup) return m.reply(res.group);
    if (!m.isAdmin && !m.isOwner) return m.reply(res.admin);

    let target = m;
    let text = args.join(" ");
    if (!text && m.quoted) {
      text = m.quoted.text || m.quoted.body || "";
      target = m.quoted;
    }
    if (!text) text = "📢 Pengumuman!";

    try {
      const groupMetadata = await sock.groupMetadata(m.from);
      const mentions = groupMetadata.participants.map((v) => v.id);
      const mime = target.mimetype || "";

      if (/image|video/.test(mime) && target.download) {
        const media = await target.download();
        if (media) {
          return await sock.sendMessage(m.from, { [/video/.test(mime) ? "video" : "image"]: media, caption: text, mentions });
        }
      }

      await sock.sendMessage(m.from, { text, mentions });
    } catch (e) {
      console.error("[HIDETAG_ERR]", e);
      m.reply("_Gagal melakukan hidetag._");
    }
  },
};

export default hidetagPlugin;

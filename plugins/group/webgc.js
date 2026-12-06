import { res } from "../../src/response.js";
import { getGroupSettings, updateGroupSettings } from "../../src/database.js";
import { invalidateWebGroupCache } from "../../src/web/server.js";

export default {
  cmd: ["webgc", "publikgc", "listgcweb"],
  category: "group",
  desc: "Tampilkan atau sembunyikan grup ini di website direktori grup Lysia",
  exec: async (m, { args, command }) => {
    if (!m.isGroup) return m.reply(res.group);
    if (!m.isOwner && !m.isAdmin) return m.reply(res.admin);

    const sub = (args[0] || "").toLowerCase();
    const current = getGroupSettings(m.from).webPublic;

    if (["on", "1", "enable", "tampil"].includes(sub)) {
      if (!m.isBotAdmin) {
        return m.reply(res.warn("Bot harus jadi admin supaya link undangan grup bisa ditampilkan di website."));
      }
      updateGroupSettings(m.from, "webpublic", 1);
      invalidateWebGroupCache();
      return m.reply(res.success("Grup ini sekarang tampil di website. Link undangan diambil otomatis dan ikut berubah kalau link direset."));
    }

    if (["off", "0", "disable", "sembunyi"].includes(sub)) {
      updateGroupSettings(m.from, "webpublic", 0);
      invalidateWebGroupCache();
      return m.reply(res.success("Grup ini disembunyikan dari website."));
    }

    return m.reply(
      res.format(
        m.prefix,
        `${command} <on/off>`,
        ["on", "off"],
        `Status grup ini: ${current ? "Tampil di website" : "Tidak tampil"}`,
        "Atur tampilan grup di website direktori Lysia"
      )
    );
  },
};

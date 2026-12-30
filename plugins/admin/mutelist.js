import { res } from "../../src/response.js";
import { replyMutedList } from "../../src/lib/moderation.js";

export const mutelistPlugin = {
  cmd: ["mutelist", "listmute"],
  category: "admin",
  desc: "Lihat daftar member yang sedang di-mute di grup",
  exec: async (m) => {
    if (!m.isGroup) return m.reply(res.group);
    if (!m.isOwner && !m.isAdmin) return m.reply(res.admin);
    return replyMutedList(m);
  },
};

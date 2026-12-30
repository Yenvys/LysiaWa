import { res } from "../../src/response.js";

export const setprefixPlugin = {
  cmd: ["setprefix", "prefix"],
  category: "owner",
  desc: "Mengubah prefix (awalan) perintah bot.",
  exec: async (m, { handler, args, query }) => {
    if (!m.isOwner) return m.reply(res.owner);

    const raw = (query ?? m.query ?? "").trim();
    if (!args[0] || !raw) {
      return m.reply(
        res.format(
          m.prefix,
          "setprefix <simbol>",
          ["!", "!,.,#", "none"],
          `Prefix aktif saat ini: ${handler.prefix?.filter(Boolean).join(", ") || "none"}`,
          "Mengubah awalan (prefix) perintah bot"
        )
      );
    }

    let newPrefixes;
    if (raw.toLowerCase() === "none") {
      newPrefixes = [""];
    } else {
      newPrefixes = raw
        .split(",")
        .map((p) => p.trim())
        .filter(Boolean);
      if (raw.startsWith(",")) newPrefixes.unshift(",");
    }

    await handler.changePrefix(newPrefixes);
    return m.reply(`_Sukses! Prefix bot berhasil diubah ke: *${newPrefixes.join(", ") || "Tanpa Prefix (none)"}*_`);
  },
};

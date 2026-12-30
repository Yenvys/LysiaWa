import { getGroupSettings, updateGroupSettings } from "../database.js";
import { res } from "../response.js";

export function createGreetingPlugin({ key, cmd, desc, title, defaultExample, variablesHint }) {
  return {
    cmd,
    category: "admin",
    desc,
    exec: async (m, { args, command }) => {
      if (!m.isGroup) return m.reply(res.group);
      if (!m.isOwner && !m.isAdmin) return m.reply(res.admin);

      const sub = (args[0] || "").toLowerCase();
      const current = getGroupSettings(m.from) || {};

      if (sub === "on" || sub === "off") {
        updateGroupSettings(m.from, key, sub === "on" ? 1 : 0);
        await m.react("✅");
        const note = sub === "on" && !current.isWhitelist ? `\n> Belum akan terkirim: owner harus memasukkan grup ini ke whitelist dulu lewat \`${m.prefix}wl add\`.` : "";
        return m.reply(res.success(`Notifikasi pesan *${key.toUpperCase()}* grup telah diubah menjadi: *${sub.toUpperCase()}*${note}`));
      }

      if (sub === "set") {
        const textTemplate = args.slice(1).join(" ");
        if (!textTemplate) {
          return m.reply(res.format(m.prefix, `${command} set <template>`, defaultExample, `Variabel tersedia: ${variablesHint}`, title));
        }
        updateGroupSettings(m.from, `${key}Text`, textTemplate);
        await m.react("✅");
        return m.reply(res.success(`Template pesan *${key.toUpperCase()}* berhasil diperbarui:\n\n> ${textTemplate}`));
      }

      return m.reply(
        res.format(
          m.prefix,
          `${command} <on|off|set>`,
          ["on", "off", `set ${defaultExample}`],
          `• Status saat ini: *${current[key] ? "ON" : "OFF"}*\n• Template aktif: ${current[`${key}Text`] || "Default"}\n• Variabel: ${variablesHint}`,
          title
        )
      );
    },
  };
}

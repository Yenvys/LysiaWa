import { res } from "../response.js";

export function createTogglePlugin({ feature, cmd, label, statusLabel, desc, formatDesc }) {
  return {
    cmd,
    category: "owner",
    desc,
    exec: async (m, { command, args, handler }) => {
      if (!m.isOwner) return m.reply(res.owner);
      const action = (args[0] || "").toLowerCase();

      if (["on", "enable", "1"].includes(action)) {
        await handler.changeFeature(feature, true);
        return m.reply(res.success(`Fitur ${label} berhasil diaktifkan.`));
      }

      if (["off", "disable", "0"].includes(action)) {
        await handler.changeFeature(feature, false);
        return m.reply(res.success(`Fitur ${label} berhasil dinonaktifkan.`));
      }

      return m.reply(
        res.format(
          m.prefix,
          `${command} <on/off>`,
          ["on", "off"],
          `Status ${statusLabel} saat ini: ${handler[feature] ? "Aktif" : "Nonaktif"}`,
          formatDesc
        )
      );
    },
  };
}

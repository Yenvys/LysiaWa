import { getGroupSettings } from "../../src/database.js";
import { res } from "../../src/response.js";
import { antiKudetaPlugin } from "./antikudeta.js";
import { antilinkPlugin } from "./antilink.js";
import { antideletePlugin } from "./antidelete.js";

const antiPlugin = {
  cmd: ["anti", ...antilinkPlugin.cmd, ...antideletePlugin.cmd, ...antiKudetaPlugin.cmd],
  category: "admin",
  desc: "Proteksi grup 3-in-1: anti-link (WA/all), anti-delete, dan anti-kudeta",
  exec: async (m, ctx) => {
    const cmd = String(ctx.command || "anti").toLowerCase();
    if (antilinkPlugin.cmd.includes(cmd)) return antilinkPlugin.exec(m, ctx);
    if (antideletePlugin.cmd.includes(cmd)) return antideletePlugin.exec(m, ctx);
    if (antiKudetaPlugin.cmd.includes(cmd)) return antiKudetaPlugin.exec(m, ctx);

    const args = ctx.args || [];
    const sub = (args[0] || "").toLowerCase();
    const restArgs = args.slice(1);
    const restText = restArgs.join(" ");
    const subCtx = (targetCmd) => ({ ...ctx, args: restArgs, text: restText, query: restText, command: targetCmd });

    if (["link", "linkwa", "linkall", ...antilinkPlugin.cmd].includes(sub)) {
      const targetCmd = sub === "linkall" || sub === "antilinkall" ? "antilinkall" : "antilink";
      return antilinkPlugin.exec(m, subCtx(targetCmd));
    }
    if (["delete", "del", "tarik", ...antideletePlugin.cmd].includes(sub)) {
      return antideletePlugin.exec(m, subCtx("antidelete"));
    }
    if (["kudeta", "raid", "kickall", ...antiKudetaPlugin.cmd].includes(sub)) {
      return antiKudetaPlugin.exec(m, subCtx("antikudeta"));
    }

    if (!m.isGroup) return m.reply(res.group);
    if (!m.isOwner && !m.isAdmin) return m.reply(res.admin);
    const g = getGroupSettings(m.from) || {};
    const status = [
      `• *Anti-Link WA:* ${g.antilink ? "✅ ON" : "❌ OFF"}`,
      `• *Anti-Link All:* ${g.antilinkall ? "✅ ON" : "❌ OFF"}`,
      `• *Anti-Delete:* ${g.antidelete ? "✅ ON" : "❌ OFF"}`,
      `• *Anti-Kudeta:* ${g.antikudeta ? "✅ ON" : "❌ OFF"}`,
      `• Alias lama: \`.antilink\`, \`.antidelete\`, \`.antikudeta\``,
    ].join("\n");

    return m.reply(
      res.format(
        m.prefix,
        `${cmd} <link|delete|kudeta> <on|off>`,
        ["link on", "link all on", "delete on", "kudeta on"],
        status,
        "Proteksi Grup (3-in-1)"
      )
    );
  },
  attach: async (sock) => {
    if (typeof antiKudetaPlugin.attach === "function") {
      await antiKudetaPlugin.attach(sock);
    }
  },
  before: async (m, ctx) => {
    if (typeof antilinkPlugin.before === "function") {
      const stopped = await antilinkPlugin.before(m, ctx);
      if (stopped === true) return true;
    }
    if (typeof antiKudetaPlugin.before === "function") {
      const stopped = await antiKudetaPlugin.before(m, ctx);
      if (stopped === true) return true;
    }
    return false;
  },
};

export default antiPlugin;

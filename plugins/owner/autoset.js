import { res } from "../../src/response.js";
import { getDefenseConfig } from "../../src/defender.js";
import { autoreadPlugin } from "./autoread.js";
import { autoreactPlugin } from "./autoreact.js";
import { autorejectPlugin } from "./autoreject.js";
import { defensePlugin } from "./defense.js";

const autosetPlugin = {
  cmd: ["autoset", ...autoreadPlugin.cmd, ...autoreactPlugin.cmd, ...autorejectPlugin.cmd, ...defensePlugin.cmd],
  category: "owner",
  desc: "Pengaturan otomatis bot (autoread, autoreact, autoreject, defense)",
  exec: async (m, ctx) => {
    const cmd = String(ctx.command || "autoset").toLowerCase();
    if (autoreadPlugin.cmd.includes(cmd)) return autoreadPlugin.exec(m, ctx);
    if (autoreactPlugin.cmd.includes(cmd)) return autoreactPlugin.exec(m, ctx);
    if (autorejectPlugin.cmd.includes(cmd)) return autorejectPlugin.exec(m, ctx);
    if (defensePlugin.cmd.includes(cmd)) return defensePlugin.exec(m, ctx);

    if (!m.isOwner) return m.reply(res.owner);
    const args = ctx.args || [];
    const sub = (args[0] || "").toLowerCase();
    const restArgs = args.slice(1);
    const restText = restArgs.join(" ");
    const subCtx = (targetCmd) => ({ ...ctx, args: restArgs, text: restText, query: restText, command: targetCmd });

    if (["read", ...autoreadPlugin.cmd].includes(sub)) return autoreadPlugin.exec(m, subCtx("autoread"));
    if (["react", ...autoreactPlugin.cmd].includes(sub)) return autoreactPlugin.exec(m, subCtx("autoreact"));
    if (["reject", "call", ...autorejectPlugin.cmd].includes(sub)) return autorejectPlugin.exec(m, subCtx("autoreject"));
    if (["defense", "def", "skip", "smp"].includes(sub)) {
      return defensePlugin.exec(m, subCtx(sub === "def" ? "defense" : sub));
    }

    const defCfg = getDefenseConfig();
    const status = [
      `• *Auto Read:* ${ctx.handler?.autoread ? "✅ ON" : "❌ OFF"}`,
      `• *Auto React:* ${ctx.handler?.autoreact ? "✅ ON" : "❌ OFF"}`,
      `• *Auto Reject:* ${ctx.handler?.autoreject ? "✅ ON" : "❌ OFF"}`,
      `• *Defense:* ${defCfg?.active ? "✅ ON" : "❌ OFF"}`,
      "• Alias lama: `.autoread`, `.autoreact`, `.autoreject`, `.defense`, `.skip`, `.smp`",
    ].join("\n");

    return m.reply(
      res.format(
        m.prefix,
        `${cmd} <read|react|reject|defense> <on|off>`,
        ["read on", "react off", "reject on", "defense on"],
        status,
        "Pengaturan Fitur Otomatis Bot (4-in-1)"
      )
    );
  },
};

export default autosetPlugin;

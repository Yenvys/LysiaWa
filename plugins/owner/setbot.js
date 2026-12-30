import { res } from "../../src/response.js";
import { setnamebotPlugin } from "./setnamebot.js";
import { setppPlugin } from "./setpp.js";
import { modePlugin } from "./mode.js";
import { setprefixPlugin } from "./setprefix.js";

const setbotPlugin = {
  cmd: ["setbot", ...setnamebotPlugin.cmd, ...setppPlugin.cmd, ...setprefixPlugin.cmd, ...modePlugin.cmd],
  category: "owner",
  desc: "Konfigurasi bot 4-in-1: nama profil, foto profil, prefix, dan mode",
  exec: async (m, ctx) => {
    const cmd = String(ctx.command || "setbot").toLowerCase();
    if (setnamebotPlugin.cmd.includes(cmd)) return setnamebotPlugin.exec(m, ctx);
    if (setppPlugin.cmd.includes(cmd)) return setppPlugin.exec(m, ctx);
    if (setprefixPlugin.cmd.includes(cmd)) return setprefixPlugin.exec(m, ctx);
    if (modePlugin.cmd.includes(cmd)) return modePlugin.exec(m, ctx);

    if (!m.isOwner) return m.reply(res.owner);
    const args = ctx.args || [];
    const sub = (args[0] || "").toLowerCase();
    const restArgs = args.slice(1);
    const restText = restArgs.join(" ");
    const subCtx = (targetCmd) => ({ ...ctx, args: restArgs, text: restText, query: restText, command: targetCmd });

    if (["name", "nama", ...setnamebotPlugin.cmd].includes(sub)) return setnamebotPlugin.exec(m, subCtx("setnamebot"));
    if (["pp", "foto", ...setppPlugin.cmd].includes(sub)) return setppPlugin.exec(m, subCtx(setppPlugin.cmd.includes(sub) ? sub : "setpp"));
    if (["prefix", ...setprefixPlugin.cmd].includes(sub)) return setprefixPlugin.exec(m, subCtx("setprefix"));
    if (["mode", "m"].includes(sub)) return modePlugin.exec(m, subCtx("mode"));

    const info = [
      `• *Mode:* ${(ctx.handler?.mode || "-").toUpperCase()}`,
      `• *Prefix:* ${ctx.handler?.prefix?.filter(Boolean).join(", ") || "none"}`,
      "• Alias lama: `.setnamebot`, `.setpp`, `.setprefix`, `.mode`",
    ].join("\n");

    return m.reply(
      res.format(
        m.prefix,
        `${cmd} <name|pp|prefix|mode> [nilai]`,
        ["name Lysia AI", "pp full (reply foto)", "prefix !,.", "mode groupwl"],
        info,
        "Pengaturan Profil & Sistem Bot (4-in-1)"
      )
    );
  },
};

export default setbotPlugin;

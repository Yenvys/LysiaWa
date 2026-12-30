import { res } from "../../src/response.js";
import { openPlugin } from "./open.js";
import { closePlugin } from "./close.js";
import { groupSettingPlugin } from "./groupsetting.js";

const groupPlugin = {
  cmd: ["group", "gc", "open", "buka", "close", "tutup", "groupsetting", "editinfo"],
  category: "admin",
  desc: "Buka/tutup chat grup dan atur izin edit info grup (open, close, locked, unlocked)",
  exec: async (m, ctx) => {
    const cmd = String(ctx.command || "group").toLowerCase();
    if (cmd === "open" || cmd === "buka") return openPlugin.exec(m, ctx);
    if (cmd === "close" || cmd === "tutup") return closePlugin.exec(m, ctx);
    if (cmd === "groupsetting" || cmd === "editinfo") return groupSettingPlugin.exec(m, ctx);

    const args = ctx.args || [];
    const sub = (args[0] || "").toLowerCase();
    if (sub === "open" || sub === "buka") return openPlugin.exec(m, { ...ctx, command: "open" });
    if (sub === "close" || sub === "tutup") return closePlugin.exec(m, { ...ctx, command: "close" });
    if (["locked", "kunci", "unlocked", "bukakunci"].includes(sub)) {
      return groupSettingPlugin.exec(m, { ...ctx, command: "groupsetting" });
    }
    if (sub === "info" || sub === "editinfo" || sub === "setting") {
      const restArgs = args.slice(1);
      const restText = restArgs.join(" ");
      return groupSettingPlugin.exec(m, { ...ctx, args: restArgs, text: restText, query: restText, command: "groupsetting" });
    }

    return m.reply(
      res.format(
        m.prefix,
        `${cmd} <open|close|locked|unlocked>`,
        ["open", "close", "locked", "unlocked"],
        "• *open / close:* buka atau tutup obrolan grup\n• *locked / unlocked:* batasi izin edit info grup\n• Alias lama: `.open`, `.close`, `.editinfo`",
        "Pengaturan Akses Grup"
      )
    );
  },
};

export default groupPlugin;

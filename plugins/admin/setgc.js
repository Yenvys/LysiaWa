import { res } from "../../src/response.js";
import { setnamegcPlugin } from "./setnamegc.js";
import { setdescPlugin } from "./setdesc.js";
import { setppgcPlugin } from "./setppgc.js";
import { settemaPlugin } from "./tema.js";

const SETGC_ROUTES = [
  { key: "name", aliases: ["setnamegc", "setnamagc", "setsubject", "name", "nama", "subject"], handler: setnamegcPlugin },
  { key: "desc", aliases: ["setdesc", "setdesk", "setdescription", "desc", "desk", "deskripsi"], handler: setdescPlugin },
  { key: "pp", aliases: ["setppgc", "setppgroup", "pp", "foto", "icon"], handler: setppgcPlugin },
  {
    key: "tema",
    aliases: ["tema", "settema", "theme", "temagc", "resettheme", "resettema", "cleartheme", "cleartema", "deltheme", "deltema"],
    handler: settemaPlugin,
  },
];

const setgcPlugin = {
  cmd: [
    "setgc",
    ...setnamegcPlugin.cmd,
    ...setdescPlugin.cmd,
    ...setppgcPlugin.cmd,
    ...settemaPlugin.cmd,
  ],
  category: "admin",
  desc: "Ubah profil & tema grup (nama, deskripsi, foto profil, tema/wallpaper)",
  exec: async (m, ctx) => {
    const cmd = String(ctx.command || "setgc").toLowerCase();
    if (cmd !== "setgc") {
      const hit = SETGC_ROUTES.find((r) => r.handler.cmd.includes(cmd));
      if (hit) return hit.handler.exec(m, ctx);
    }

    const args = ctx.args || [];
    const sub = (args[0] || "").toLowerCase();
    const bySub = SETGC_ROUTES.find((r) => r.aliases.includes(sub));
    if (bySub) {
      const restArgs = args.slice(1);
      const restText = restArgs.join(" ");
      return bySub.handler.exec(m, {
        ...ctx,
        args: restArgs,
        text: restText,
        query: restText,
        command: bySub.handler.cmd.includes(sub) ? sub : bySub.handler.cmd[0],
      });
    }

    return m.reply(
      res.format(
        m.prefix,
        `${cmd} <name|desc|pp|tema> [nilai]`,
        ["name Komunitas Lysia", "desc Patuhi aturan grup", "pp (reply foto)", "tema pink", "tema reset"],
        "Alias lama .setnamegc, .setdesc, .setppgc, .tema, .resettheme tetap bisa dipakai langsung.",
        "Pengaturan Profil & Tema Grup (4-in-1)"
      )
    );
  },
};

export default setgcPlugin;

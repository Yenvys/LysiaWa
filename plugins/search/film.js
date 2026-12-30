import { res } from "../../src/response.js";
import { iqiyi } from "./iqiyi.js";
import { wetv } from "./wetv.js";
import { lk21 } from "./lk21.js";
import { loklok } from "./loklok.js";

const STREAM_PROVIDERS = [
  { key: "lk21", handler: lk21, aliases: ["lk21", "layarkaca21"] },
  { key: "loklok", handler: loklok, aliases: ["loklok"] },
  { key: "iqiyi", handler: iqiyi, aliases: ["iqiyi", "iq"] },
  { key: "wetv", handler: wetv, aliases: ["wetv"] },
];

const film = {
  cmd: ["film", "nonton", ...STREAM_PROVIDERS.flatMap((p) => p.aliases)],
  category: "search",
  desc: "Cari & streaming film/drama dari LK21, Loklok, iQIYI, dan WeTV",
  exec: async (m, ctx) => {
    const cmd = String(ctx.command || "").toLowerCase();
    const byCmd = STREAM_PROVIDERS.find((p) => p.aliases.includes(cmd));
    if (byCmd) return byCmd.handler.exec(m, ctx);

    const args = ctx.args || [];
    const first = (args[0] || "").toLowerCase();
    if (!ctx.text?.trim()) {
      return m.reply(
        res.format(
          m.prefix,
          `${cmd} [lk21|loklok|iqiyi|wetv] <judul>`,
          ["avatar the way of water", "loklok solo leveling", "iqiyi love between fairy", "wetv love mechanics"],
          "Default mencari di LK21. Bisa juga langsung pakai alias .lk21, .loklok, .iqiyi, atau .wetv.",
          "Film & Drama Streaming Search (4-in-1)"
        )
      );
    }

    const byArg = STREAM_PROVIDERS.find((p) => p.aliases.includes(first));
    if (byArg) {
      const restArgs = args.slice(1);
      const restText = restArgs.join(" ").trim();
      return byArg.handler.exec(m, {
        ...ctx,
        args: restArgs,
        text: restText,
        query: restText,
        command: byArg.key,
      });
    }

    if (first === "ep" || first === "episode" || (first === "stream" && args.length >= 3)) {
      return loklok.exec(m, { ...ctx, command: "loklok" });
    }
    return lk21.exec(m, { ...ctx, command: "lk21" });
  },
};

export default film;

import { res } from "../../src/response.js";
import { getInputText } from "../../src/utils.js";
import { mediafire } from "./mediafire.js";
import { pixeldrain } from "./pixeldrain.js";
import { krakenfiles } from "./krakenfiles.js";
import { mp4upload } from "./mp4upload.js";
import { gdrive } from "./gdrive.js";

const HOST_ROUTES = [
  { handler: gdrive, cmds: ["gdrive", "gdrivedl", "googledrive"], re: /(?:drive\.google\.com|drive\.usercontent\.google\.com)/i },
  { handler: mediafire, cmds: ["mediafire", "mf"], re: /mediafire\.com/i },
  { handler: pixeldrain, cmds: ["pixeldrain", "pxl", "pxldl"], re: /pixeldrain\.com/i },
  { handler: krakenfiles, cmds: ["krakenfiles", "kraken", "krakendl"], re: /krakenfiles\.com/i },
  { handler: mp4upload, cmds: ["mp4upload", "mp4up"], re: /mp4upload\.com/i },
];

const filedl = {
  cmd: ["filedl", ...HOST_ROUTES.flatMap((r) => r.cmds)],
  category: "downloader",
  desc: "Download file dari Google Drive, MediaFire, Pixeldrain, Krakenfiles, dan Mp4Upload",
  exec: async (m, ctx) => {
    const cmd = String(ctx.command || "").toLowerCase();
    const byCmd = HOST_ROUTES.find((r) => r.cmds.includes(cmd));
    if (byCmd) return byCmd.handler.exec(m, ctx);

    const raw = getInputText(m, ctx);
    const byUrl = HOST_ROUTES.find((r) => r.re.test(raw));
    if (byUrl) return byUrl.handler.exec(m, { ...ctx, command: byUrl.cmds[0] });

    return m.reply(
      res.format(
        m.prefix,
        `${cmd} <url>`,
        [
          "https://drive.google.com/file/d/xxxx/view",
          "https://www.mediafire.com/file/xxxx/file.zip/file",
          "https://pixeldrain.com/u/xxxx",
        ],
        "Mendukung Google Drive, MediaFire, Pixeldrain, Krakenfiles, dan Mp4Upload (auto-deteksi link, atau pakai alias .gdrive / .mf / .pxl / .kraken / .mp4up).",
        "Filehost Downloader (5-in-1)"
      )
    );
  },
};

export default filedl;

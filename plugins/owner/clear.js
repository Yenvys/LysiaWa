import fs from "node:fs";
import fsPromises from "node:fs/promises";
import path from "node:path";
import { res } from "../../src/response.js";
import UserRPG from "../../src/rpg/schema.js";
import DATA_PATHS from "../../src/paths.js";

const HISTORY_DIR = DATA_PATHS.historyDir;

const cleanPlugin = {
  cmd: ["clear", "cleanup", "c", "resetdb", "wipedata", "clean", "clearchat", "clrchat"],
  category: "owner",
  desc: "Pemeliharaan sistem: bersihkan chat, sampah sesi, riwayat AI, atau database.",
  exec: async (m, { sock, args, command }) => {
    if (!m.isOwner) return m.reply(res.owner);
    const cmd = command?.toLowerCase();
    const opt = args[0]?.toLowerCase();

    if (cmd === "clearchat" || cmd === "clrchat" || opt === "chat" || opt === "--chat") {
      try {
        const ts = Number(m.messageTimestamp) || Math.floor(Date.now() / 1000);
        await sock.chatModify(
          { delete: true, lastMessages: [{ key: m.key, messageTimestamp: ts }] },
          m.from
        );
        return m.reply(res.success("Riwayat obrolan berhasil dihapus."));
      } catch (e) {
        console.error("[CLEARCHAT_ERR]", e);
        return m.reply(res.error(`Gagal menghapus obrolan: ${e.message || e}`));
      }
    }

    if (cmd === "resetdb" || cmd === "wipedata" || opt === "resetdb" || opt === "db") {
      const confirmArg = cmd === "resetdb" || cmd === "wipedata" ? args[0] : args[1];
      if (confirmArg !== "confirm") {
        return m.reply(`*PERINGATAN KERAS!*\n> _Menghapus *SELURUH* data user secara permanen._\n_Ketik: *${m.prefix}${cmd === "resetdb" || cmd === "wipedata" ? cmd : `${cmd} ${opt}`} confirm*_`);
      }
      try {
        await UserRPG.deleteMany({});
        if (sock.interview) sock.interview = {};
        return m.reply("_Proses wipe data selesai. Database berhasil dikosongkan._");
      } catch (err) {
        console.error("[RESET_DB_ERR]", err);
        return m.reply(res.error);
      }
    }

    if (opt === "--session" || opt === "-s" || opt === "session") {
      const configuredSessId = process.argv[2] || process.env.SESSION_ID || "default";
      const fallbackSessId = sock.user?.id ? sock.user.id.split(":")[0] : "default";
      const sessionDir = fs.existsSync(DATA_PATHS.sessionDir(configuredSessId))
        ? DATA_PATHS.sessionDir(configuredSessId)
        : DATA_PATHS.sessionDir(fallbackSessId);
      if (!fs.existsSync(sessionDir)) return m.reply(res.error("Direktori sesi bot tidak ditemukan."));

      const files = await fsPromises.readdir(sessionDir);
      let deleted = 0;
      await Promise.all(
        files
          .filter((f) => /^(app-state-sync-|pre-key-(?!.*lock))/.test(f))
          .map(async (f) => {
            await fsPromises.unlink(path.join(sessionDir, f)).catch(() => {});
            deleted++;
          })
      );
      return m.reply(`_Pembersihan sesi selesai. Berhasil menghapus ${deleted} berkas sampah._`);
    }

    if (opt === "--history" || opt === "-h" || opt === "history" || opt === "ai") {
      const id = m.isGroup ? m.from : m.sender;
      await fsPromises.unlink(path.join(HISTORY_DIR, `${id}.json`)).catch(() => {});
      return m.reply("_Riwayat percakapan AI pada ruang obrolan ini berhasil dibersihkan._");
    }

    return m.reply(
      res.format(
        m.prefix,
        `${cmd} <opsi>`,
        ["chat", "session", "history", "resetdb confirm"],
        "Opsi: chat (.clearchat), session (--session / -s), history (--history / -h / ai), resetdb (Wipe database)",
        "Manajemen pemeliharaan dan pembersihan berkas bot"
      )
    );
  },
};

export default cleanPlugin;

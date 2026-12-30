import { getWhitelistedGroups, updateGroupSettings } from "../../src/database.js";
import { res } from "../../src/response.js";
import { userWhitelistPlugin } from "./userwhitelist.js";

const whitelistPlugin = {
  cmd: ["whitelist", "wl"],
  category: "owner",
  desc: "Atur whitelist grup (Support Index)",
  exec: async (m, { sock, command, args }) => {
    if (!m.isOwner) return m.reply(res.owner);

    const effArgs = args ?? m.args;
    const action = effArgs[0]?.toLowerCase();
    const input = effArgs[1];
    global.whitelistCache = global.whitelistCache || [];

    switch (action) {
      case "add": {
        const jidAdd = input || m.from;
        if (!jidAdd.endsWith("@g.us")) return m.reply(res.warn("Target harus berupa JID grup (@g.us)."));

        const meta = await sock.groupMetadata(jidAdd).catch(() => ({ subject: "Grup Tidak Dikenal" }));
        await updateGroupSettings(jidAdd, "whitelist", 1, meta.subject);
        return m.reply(`*BERHASIL MENAMBAHKAN WHITELIST*\n\n> *Grup:* ${meta.subject}\n> *JID:* ${jidAdd}`);
      }

      case "remove":
      case "del": {
        if (!input) {
          return m.reply(res.format(m.prefix, `${command} ${action}`, "<indeks | JID_grup>", "Masukkan nomor urut list atau JID grup (@g.us)", "Menghapus grup dari daftar izin whitelist"));
        }
        const targetJid = !isNaN(input) && global.whitelistCache[parseInt(input) - 1] ? global.whitelistCache[parseInt(input) - 1].jid : input;
        await updateGroupSettings(targetJid, "whitelist", 0);
        return m.reply(`_Sukses menghapus grup dengan JID: \`${targetJid}\` dari Whitelist._`);
      }

      case "list": {
        const list = await getWhitelistedGroups();
        if (!list.length) return m.reply(res.empty("Tidak ada grup yang terdaftar dalam izin Whitelist saat ini."));

        global.whitelistCache = list;
        const txt = list.map((v, i) => `${i + 1}. *${v.name || "Grup Tidak Diketahui"}*\n     └ ${v.jid}`).join("\n\n");
        return m.reply(`⌗ *DAFTAR GRUP WHITELIST*\n\n${txt}`);
      }

      default:
        return m.reply(res.format(m.prefix, "wl <aksi>", ["add <jid_grup>", "del <indeks/jid_grup>", "list"], "Kelola daftar grup yang diizinkan saat mode groupwl", "Manajemen whitelist grup bot"));
    }
  },
};

const whitelistRouter = {
  cmd: ["whitelist", "wl", "userwhitelist", "uwl"],
  category: "owner",
  desc: "Atur whitelist grup & pengguna (gc / user)",
  exec: async (m, ctx) => {
    const cmd = String(ctx.command || "whitelist").toLowerCase();
    if (cmd === "userwhitelist" || cmd === "uwl") {
      return userWhitelistPlugin.exec(m, ctx);
    }

    if (!m.isOwner) return m.reply(res.owner);
    const args = ctx.args || [];
    const sub = (args[0] || "").toLowerCase();

    if (["user", "u", "pengguna"].includes(sub)) {
      const restArgs = args.slice(1);
      const restText = restArgs.join(" ");
      return userWhitelistPlugin.exec(m, { ...ctx, args: restArgs, text: restText, query: restText, command: "uwl" });
    }

    if (["gc", "group", "grup"].includes(sub)) {
      const restArgs = args.slice(1);
      const restText = restArgs.join(" ");
      return whitelistPlugin.exec(m, { ...ctx, args: restArgs, text: restText, query: restText, command: "wl" });
    }

    if (["add", "del", "remove", "list"].includes(sub)) {
      return whitelistPlugin.exec(m, ctx);
    }

    return m.reply(
      res.format(
        m.prefix,
        `${cmd} [gc|user] <add|del|list>`,
        ["add", "list", "del 1", "user add @tag", "user list"],
        "Default tanpa 'user' mengatur whitelist grup. Alias lama .wl dan .uwl tetap bisa dipakai langsung.",
        "Manajemen Whitelist Grup & User (2-in-1)"
      )
    );
  },
};

export default whitelistRouter;

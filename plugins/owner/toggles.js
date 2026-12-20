import fs from "node:fs";
import path from "node:path";
import { res } from "../../src/response.js";
import { getDefenseConfig, getDefenseStats } from "../../src/defender.js";
import DATA_PATHS from "../../src/paths.js";
import { setnamebotPlugin, setppPlugin } from "./system.js";

const defenseFile = DATA_PATHS.defenseFile;

function saveDefenseConfig(cfg) {
  fs.mkdirSync(path.dirname(defenseFile), { recursive: true });
  fs.writeFileSync(defenseFile, JSON.stringify(cfg, null, 2));
}

function createTogglePlugin({ feature, cmd, label, statusLabel, desc, formatDesc }) {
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

const autoreadPlugin = createTogglePlugin({
  feature: "autoread",
  cmd: ["autoread", "aread"],
  label: "baca otomatis (*Auto Read*)",
  statusLabel: "baca otomatis",
  desc: "Membaca pesan masuk secara otomatis (Auto Read)",
  formatDesc: "Menandai pesan masuk sebagai telah dibaca secara otomatis",
});

const autoreactPlugin = createTogglePlugin({
  feature: "autoreact",
  cmd: ["autoreact", "areact"],
  label: "reaksi otomatis (*Auto React*)",
  statusLabel: "reaksi otomatis",
  desc: "Memberikan reaksi emoji secara otomatis pada pesan masuk (Auto React)",
  formatDesc: "Memberikan reaksi emoji secara otomatis pada pesan yang masuk",
});

const autorejectPlugin = createTogglePlugin({
  feature: "autoreject",
  cmd: ["autoreject", "reject"],
  label: "tolak panggilan otomatis (*Auto Reject*)",
  statusLabel: "tolak panggilan",
  desc: "Menolak panggilan suara / video masuk secara otomatis (Auto Reject)",
  formatDesc: "Menolak panggilan suara / video masuk secara otomatis",
});

const MODE_DESCRIPTIONS = {
  group: "Bot hanya akan merespons di dalam obrolan Grup.",
  private: "Bot hanya akan merespons lewat Chat Pribadi (PC).",
  self: "Bot hanya merespons perintah dari Owner.",
  public: "Akses dibuka penuh (Grup & Chat Pribadi).",
  groupwl: "Bot hanya merespons di dalam Grup yang terdaftar di Whitelist.",
  userwl: "Bot hanya merespons perintah dari User yang terdaftar di Whitelist.",
};

const modePlugin = {
  cmd: ["mode", "m"],
  category: "owner",
  desc: "Mengubah cakupan mode operasional bot (group/private/self/public/groupwl/userwl)",
  exec: async (m, { handler, args }) => {
    if (!m.isOwner) return m.reply(res.owner);

    const targetMode = args[0]?.toLowerCase();
    if (!targetMode || !MODE_DESCRIPTIONS[targetMode]) {
      return m.reply(
        res.format(
          m.prefix,
          "mode <opsi>",
          Object.keys(MODE_DESCRIPTIONS),
          `Mode aktif saat ini: ${handler.mode.toUpperCase()}`,
          "Mengubah cakupan mode operasional bot"
        )
      );
    }

    await handler.changeMode(targetMode);
    return m.reply(`_Sukses! Mode bot berhasil diubah ke: *${targetMode.toUpperCase()}*_\n> _${MODE_DESCRIPTIONS[targetMode]}_`);
  },
};

const setprefixPlugin = {
  cmd: ["setprefix", "prefix"],
  category: "owner",
  desc: "Mengubah prefix (awalan) perintah bot.",
  exec: async (m, { handler, args, query }) => {
    if (!m.isOwner) return m.reply(res.owner);

    const raw = (query ?? m.query ?? "").trim();
    if (!args[0] || !raw) {
      return m.reply(
        res.format(
          m.prefix,
          "setprefix <simbol>",
          ["!", "!,.,#", "none"],
          `Prefix aktif saat ini: ${handler.prefix?.filter(Boolean).join(", ") || "none"}`,
          "Mengubah awalan (prefix) perintah bot"
        )
      );
    }

    let newPrefixes;
    if (raw.toLowerCase() === "none") {
      newPrefixes = [""];
    } else {
      newPrefixes = raw
        .split(",")
        .map((p) => p.trim())
        .filter(Boolean);
      if (raw.startsWith(",")) newPrefixes.unshift(",");
    }

    await handler.changePrefix(newPrefixes);
    return m.reply(`_Sukses! Prefix bot berhasil diubah ke: *${newPrefixes.join(", ") || "Tanpa Prefix (none)"}*_`);
  },
};

const defensePlugin = {
  cmd: ["defense", "skip", "smp"],
  category: "owner",
  desc: "Mengatur status sistem pertahanan (Defense) bot",
  exec: async (m, { command, args, sock }) => {
    if (!m.isOwner) return m.reply(res.owner);
    const config = getDefenseConfig();

    if (command === "smp") {
      try {
        const data = Buffer.from(JSON.stringify(m, null, 2));
        const fileName = `${m.from}_${m.sender.split("@")[0]}_${Date.now()}.json`;
        return await sock.sendMessage(
          m.from,
          { document: data, fileName, mimetype: "application/json", caption: `*From* : ${m.pushName || "User"} (${m.sender})\n*Chat* : ${m.from}` },
          { quoted: m }
        );
      } catch {
        return m.reply(res.error("Gagal membuat sample message."));
      }
    }

    if (command === "defense") {
      const action = (args[0] || "").toLowerCase();
      if (["on", "enable", "1"].includes(action)) {
        config.active = true;
        saveDefenseConfig(config);
        return m.reply(res.success("Sistem pertahanan bot berhasil diaktifkan."));
      }
      if (["off", "disable", "0"].includes(action)) {
        config.active = false;
        saveDefenseConfig(config);
        return m.reply(res.success("Sistem pertahanan bot berhasil dinonaktifkan."));
      }

      const stats = getDefenseStats();
      const extraInfo = stats.blockedCount
        ? `\n• *Serangan Diblokir:* ${stats.blockedCount} (terakhir: ${stats.lastReason || "-"})`
        : "";
      return m.reply(
        res.format(
          m.prefix,
          `${command} <on/off>`,
          ["on", "off"],
          `Status pertahanan saat ini: ${config.active ? "Aktif" : "Nonaktif ⚠️"}\n` +
            `• Proteksi: Anti-NativeFlow/Interactive, Anti-Virtex/NullByte, Anti-Location/Order/Duration Spoof, Anti-Mention/Nesting, Anti-Flood (>60k char / spam), & Notif Owner${extraInfo}`,
          "Mengatur status sistem pertahanan (Defense) bot"
        )
      );
    }

    if (command === "skip") {
      const action = (args[0] || "").toLowerCase();
      const typeArg = args[1];

      if (["add", "+"].includes(action)) {
        if (!typeArg) {
          return m.reply(
            res.format(
              m.prefix,
              "skip add <tipe>",
              "audioMessage",
              `Tipe aktif: ${config.allow_status.join(", ")}`,
              "Menambahkan tipe pesan status WhatsApp yang diizinkan"
            )
          );
        }
        if (!config.allow_status.includes(typeArg)) {
          config.allow_status.push(typeArg);
          saveDefenseConfig(config);
        }
        return m.reply(res.success(`Tipe pesan *${typeArg}* berhasil ditambahkan ke daftar izin status.`));
      }

      if (["del", "delete", "remove", "-"].includes(action)) {
        if (!typeArg) {
          return m.reply(
            res.format(
              m.prefix,
              "skip del <tipe>",
              "audioMessage",
              `Tipe aktif: ${config.allow_status.join(", ")}`,
              "Menghapus tipe pesan status WhatsApp yang diizinkan"
            )
          );
        }
        config.allow_status = config.allow_status.filter((t) => t !== typeArg);
        saveDefenseConfig(config);
        return m.reply(res.success(`Tipe pesan *${typeArg}* berhasil dihapus dari daftar izin status.`));
      }

      const listFormatted = config.allow_status.map((t) => `> • \`${t}\``).join("\n");
      return m.reply(
        `*🛡️ DAFTAR TIPE PESAN STATUS DIIZINKAN*\n_Pesan status dengan tipe di bawah ini tidak akan diblokir oleh defender_\n\n` +
          listFormatted +
          `\n\n*Cara Mengatur:*\n> • \`${m.prefix}skip add <tipe>\` (Tambah izin)\n> • \`${m.prefix}skip del <tipe>\` (Hapus izin)`
      );
    }
  },
};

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

export default [autosetPlugin, setbotPlugin];

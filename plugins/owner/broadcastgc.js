import fs from "node:fs";
import path from "node:path";
import { config } from "../../src/config.js";
import { res } from "../../src/response.js";
import { getInputText } from "../../src/utils.js";
import DATA_PATHS from "../../src/paths.js";

const SETTINGS_FILE = DATA_PATHS.broadcastSettings;

function getBcSettings() {
  try {
    if (fs.existsSync(SETTINGS_FILE)) return JSON.parse(fs.readFileSync(SETTINGS_FILE, "utf-8"));
  } catch {}
  return { excluded: [] };
}

function saveBcSettings(data) {
  try {
    const dir = path.dirname(SETTINGS_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(SETTINGS_FILE, JSON.stringify(data, null, 2), "utf-8");
  } catch (err) {
    console.error("[BROADCAST SETTINGS SAVE ERROR]", err.message);
  }
}

const broadcastgcPlugin = {
  cmd: ["broadcastgc", "bcgc"],
  category: "owner",
  desc: "Siarkan pesan/media ke seluruh grup bot beserta pengaturan daftar grup",
  exec: async (m, { sock, text, query, args, command }) => {
    if (!m.isOwner) return m.reply(res.owner);

    const sub = (args?.[0] || "").toLowerCase();
    const settings = getBcSettings();

    if (sub === "list" || sub === "--list") {
      await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } });
      try {
        const groups = await sock.groupFetchAllParticipating();
        const groupList = Object.values(groups || {});
        if (!groupList.length) {
          await sock.sendMessage(m.from, { react: { text: "⚠️", key: m.key } });
          return m.reply(res.warn("Bot belum bergabung ke grup manapun."));
        }

        let out = `*DAFTAR GRUP AKTIF BOT (${groupList.length} Grup)*\n\n`;
        groupList.forEach((g, idx) => {
          const status = settings.excluded.includes(g.id) ? "[Dikecualikan]" : "[Aktif Siaran]";
          out += `*${idx + 1}. ${g.subject || "Tanpa Nama"}*\n> JID: \`${g.id}\`\n> Member: ${g.participants?.length || 0} | Status: ${status}\n\n`;
        });
        out += `_Gunakan \`${m.prefix + command} toggle <nomor/JID>\` untuk mengaktifkan/mengecualikan grup._`;

        await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
        return m.reply(out.trim());
      } catch (err) {
        console.error("[BROADCAST GC LIST ERROR]", err);
        await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
        return m.reply(res.error(`Gagal memuat daftar grup: ${err.message}`));
      }
    }

    if (["toggle", "exclude", "include"].includes(sub)) {
      const targetParam = (args[1] || "").trim();
      if (!targetParam) {
        return m.reply(res.format(m.prefix, `${command} toggle`, "1 atau 120363xxx@g.us", "Ketik nomor urut dari daftar grup (.broadcastgc list) atau langsung masukkan JID grup.", "Toggle Pengecualian Grup Broadcast"));
      }

      await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } });
      try {
        const groups = await sock.groupFetchAllParticipating();
        const groupList = Object.values(groups || {});
        let targetJid = "";
        let targetSubject = "";

        if (/^\d+$/.test(targetParam)) {
          const idx = parseInt(targetParam, 10) - 1;
          if (idx >= 0 && idx < groupList.length) {
            targetJid = groupList[idx].id;
            targetSubject = groupList[idx].subject;
          }
        } else if (targetParam.endsWith("@g.us")) {
          targetJid = targetParam;
          targetSubject = groups[targetParam]?.subject || targetParam;
        }

        if (!targetJid) {
          await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
          return m.reply(res.warn(`Grup dengan target "${targetParam}" tidak ditemukan di daftar grup bot.`));
        }

        if (settings.excluded.includes(targetJid)) {
          settings.excluded = settings.excluded.filter((id) => id !== targetJid);
          saveBcSettings(settings);
          await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
          return m.reply(res.success(`Grup *${targetSubject}* berhasil diaktifkan kembali untuk menerima broadcast.`));
        }

        settings.excluded.push(targetJid);
        saveBcSettings(settings);
        await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
        return m.reply(res.success(`Grup *${targetSubject}* berhasil dikecualikan dari daftar broadcast.`));
      } catch (err) {
        console.error("[BROADCAST GC TOGGLE ERROR]", err);
        await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
        return m.reply(res.error(`Gagal mengubah status grup: ${err.message}`));
      }
    }

    const q = m.quoted || m;
    const mime = (q.msg || q).mimetype || q.mimetype || "";
    const isMedia = /image|video|audio/.test(mime);
    const rawContent = getInputText(m, { query, text, args });

    if (!rawContent && !isMedia) {
      return m.reply(
        res.format(
          m.prefix,
          `${command} <pesan / opsi>`,
          ["Halo semuanya! Ada pengumuman penting hari ini.", "list (lihat daftar grup)", "toggle 1 (kecualikan/aktifkan grup)"],
          "Bisa juga reply teks/media untuk disiarkan ke seluruh grup aktif.",
          "Broadcast Pesan ke Grup"
        )
      );
    }

    const waitMsg = await m.reply("_Memulai pengiriman siaran ke grup aktif..._");

    try {
      const groups = await sock.groupFetchAllParticipating();
      const groupList = Object.values(groups || {});
      if (!groupList.length) return sock.sendMessage(m.from, { text: res.warn("Bot belum bergabung ke grup manapun."), edit: waitMsg.key });

      const eligibleGroups = groupList.filter((g) => !settings.excluded.includes(g.id));
      if (!eligibleGroups.length) {
        return sock.sendMessage(m.from, { text: res.warn("Semua grup sedang dalam status dikecualikan pada daftar pengaturan."), edit: waitMsg.key });
      }

      let success = 0;
      let failed = 0;
      const botName = config.botName || "Lysia";
      const broadcastCaption = [`*PENGUMUMAN RESMI [ ${botName.toUpperCase()} ]*`, "", rawContent, "", "> Disiarkan langsung oleh Owner Bot"].join("\n");

      let mediaBuffer = null;
      let mediaType = "";
      if (isMedia && q) {
        mediaBuffer = await q.download?.();
        if (!mediaBuffer?.length) {
          return sock.sendMessage(m.from, { text: res.error("Media gagal diunduh, jadi siaran dibatalkan. Kirim ulang medianya lalu coba lagi."), edit: waitMsg.key });
        }
        if (/image/.test(mime)) mediaType = "image";
        else if (/video/.test(mime)) mediaType = "video";
        else if (/audio/.test(mime)) mediaType = "audio";
      }

      for (const g of eligibleGroups) {
        try {
          if (mediaBuffer && mediaType === "image") await sock.sendMessage(g.id, { image: mediaBuffer, caption: broadcastCaption });
          else if (mediaBuffer && mediaType === "video") await sock.sendMessage(g.id, { video: mediaBuffer, caption: broadcastCaption });
          else if (mediaBuffer && mediaType === "audio") {
            await sock.sendMessage(g.id, { audio: mediaBuffer, mimetype: mime, ptt: false });
            if (rawContent) await sock.sendMessage(g.id, { text: broadcastCaption });
          } else {
            await sock.sendMessage(g.id, { text: broadcastCaption });
          }
          success++;
          await new Promise((r) => setTimeout(r, 900));
        } catch {
          failed++;
        }
      }

      const report =
        `*LAPORAN SIARAN GRUP*\n\n` +
        `> *Total Grup:* ${groupList.length}\n` +
        `> *Target Aktif:* ${eligibleGroups.length}\n` +
        `> *Dikecualikan:* ${settings.excluded.length}\n` +
        `> *Terkirim:* ${success}\n` +
        `> *Gagal:* ${failed}`;

      return sock.sendMessage(m.from, { text: report.trim(), edit: waitMsg.key });
    } catch (e) {
      console.error("[BROADCAST GC ERROR]", e);
      return sock.sendMessage(m.from, { text: res.error(`Terjadi kesalahan saat broadcast: ${e.message}`), edit: waitMsg.key });
    }
  },
};

export default broadcastgcPlugin;

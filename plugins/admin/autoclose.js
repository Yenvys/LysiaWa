import { updateGroupSettings, getAutoCloseGroups } from "../../src/database.js";
import { res } from "../../src/response.js";

const autoclosePlugin = {
  cmd: ["autoclose", "ac"],
  category: "admin",
  desc: "Pengaturan grup untuk fitur Auto Close / Open",
  exec: async (m, { args, command, handler }) => {
    if (!m.isOwner && !m.isAdmin) return m.reply(res.admin);
    const opt = args[0]?.toLowerCase();

    if (opt === "add" && m.isGroup) {
      updateGroupSettings(m.from, "autoclose", 1);
      return m.reply("_Sukses memasukkan grup ini ke dalam daftar jadwal Autoclose._");
    }

    if ((opt === "del" || opt === "off") && m.isGroup) {
      updateGroupSettings(m.from, "autoclose", 0);
      return m.reply("_Sukses menghapus grup ini dari daftar jadwal Autoclose._");
    }

    if (opt === "list") {
      if (!m.isOwner) return m.reply(res.owner);
      const list = getAutoCloseGroups();
      if (!list.length) return m.reply("_Tidak ada grup yang terdaftar dalam jam malam saat ini._");
      return m.reply(`⌗ *DAFTAR GRUP AUTO CLOSE*\n\n${list.map((v, i) => `${i + 1}. ${v.name || v.jid}`).join("\n")}`);
    }

    if (opt === "start" || opt === "stop") {
      if (!m.isOwner) return m.reply(res.owner);
      await handler.changeFeature("autoclose", opt === "start");
      return m.reply(`_Sistem jam malam berhasil ${opt === "start" ? "diaktifkan" : "dinonaktifkan"} secara global._`);
    }

    if (opt === "setclose" || opt === "setopen") {
      if (!m.isOwner) return m.reply(res.owner);
      const time = args[1];
      const days = args[2] || "*";
      if (!/^\d{2}:\d{2}$/.test(time || "")) {
        return m.reply(res.format(m.prefix, `${command} ${opt}`, "22:30 1-5", "Format waktu HH:MM [hari 1-5 / 1-7]"));
      }
      const [hhRaw, mmRaw] = time.split(":");
      const hh = parseInt(hhRaw, 10);
      const mm = parseInt(mmRaw, 10);
      if (hh < 0 || hh > 23 || mm < 0 || mm > 59) {
        return m.reply(res.warn("Jam harus antara 00-23 dan menit antara 00-59."));
      }
      if (!/^(?:\*|[0-7](?:-[0-7])?(?:,[0-7](?:-[0-7])?)*)$/.test(days)) {
        return m.reply(res.warn("Format hari tidak valid. Contoh yang valid: `*`, `1-5`, `1-6`, atau `1,3,5`."));
      }
      const cronStr = `${mm} ${hh} * * ${days}`;

      if (opt === "setclose") {
        await handler.changeAcTime("close", cronStr);
        return m.reply(`_Jadwal TUTUP grup berhasil diubah menjadi: ${time} WIB (Hari: ${days})._`);
      }
      await handler.changeAcTime("open", cronStr);
      let msg = `_Jadwal BUKA grup berhasil diubah menjadi: ${time} WIB (Hari: ${days})._`;
      if (days === "1-5") {
        msg += `\n\n*Catatan :* _Jika mengatur buka 1-5 (Senin-Jumat), grup tidak akan dibuka Sabtu pagi setelah tutup Jumat malam. Gunakan 1-6 jika ingin buka Sabtu pagi._`;
      }
      return m.reply(msg);
    }

    return m.reply(
      res.format(
        m.prefix,
        `${command} <opsi>`,
        ["add", "del", "list", "start", "stop", "setclose 22:30 1-5", "setopen 05:00 1-5"],
        `Status: ${handler.autoclose ? "Aktif" : "Nonaktif"} | Tutup: ${handler.ac_closeCron} | Buka: ${handler.ac_openCron}`,
        "Manajemen jadwal buka dan tutup grup otomatis"
      )
    );
  },
};

export default autoclosePlugin;

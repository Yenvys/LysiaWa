import { config } from "../../src/config.js";
import { getLidMapping } from "../../src/database.js";
import { getOwnerNumbersSet } from "../../src/defender.js";
import { sendMultiContact } from "../../src/helper.js";
import { res } from "../../src/response.js";

const ownPlugin = {
  cmd: ["owner", "own"],
  category: "owner",
  desc: "Kelola nomor telepon akses Owner bot.",
  exec: async (m, { sock, handler, args = [], command }) => {
    const action = args[0]?.toLowerCase();
    if (action !== "list" && !m.isOwner) return m.reply(res.owner);

    if (action === "list") {
      const list = [...getOwnerNumbersSet()];
      if (!list.length) return m.reply("_Tidak ada list nomor Owner yang tercatat._");
      const mappedOwners = list.map((num, i) => ({ name: num === config.ownerNumbers[0] ? "Yenvy" : `Owner ${i + 1}`, number: num }));
      return await sendMultiContact(sock, m.from, mappedOwners, m);
    }

    if (action === "add" || action === "remove" || action === "del") {
      const rawJid = m.quoted ? m.quoted.sender : m.mentionedJid?.[0] || (args[1] ? `${args[1].replace(/\D/g, "")}@s.whatsapp.net` : null);
      if (!rawJid) {
        return m.reply(res.format(m.prefix, `${command} ${action}`, "@user", "Tag target, reply pesan, atau ketik nomor telepon", "Kelola nomor telepon akses Owner bot"));
      }

      const finalJid = rawJid.endsWith("@lid") ? (await getLidMapping(rawJid)) || rawJid : rawJid;
      const targetNum = finalJid.split("@")[0];

      if (!/^\d{10,15}$/.test(targetNum)) return m.reply(res.warn("Format nomor tidak valid (harus 10-15 digit angka)."));

      if (action === "add") {
        if (getOwnerNumbersSet().has(targetNum)) return m.reply("_Nomor telepon tersebut sudah terdaftar sebagai Owner._");
        await handler.changeConfig({ ownerNumbers: [...config.ownerNumbers, targetNum] });
        return m.reply(`_Sukses! @${targetNum} resmi ditambahkan sebagai Owner bot._`, { mentions: [`${targetNum}@s.whatsapp.net`] });
      }

      if (targetNum === config.ownerNumbers[0]) return m.reply("_Tidak bisa menghapus super-owner dari daftar._");
      if (!getOwnerNumbersSet().has(targetNum)) return m.reply("_Nomor tersebut tidak tercantum dalam list Owner._");

      if (config.ownerNumbers.includes(targetNum)) {
        await handler.changeConfig({ ownerNumbers: config.ownerNumbers.filter((n) => n !== targetNum) });
      }
      if (getOwnerNumbersSet().has(targetNum)) {
        return m.reply(res.warn(`Nomor ${targetNum} masih Owner karena tertulis di OWNER_NUMBERS dalam file .env. Hapus di sana, lalu mulai ulang bot.`));
      }
      return m.reply(`_Sukses! Hak Owner untuk @${targetNum} telah dicabut._`, { mentions: [`${targetNum}@s.whatsapp.net`] });
    }

    return m.reply(
      res.format(m.prefix, `${command} <aksi>`, ["add @tag/nomor", "del @tag/nomor", "list"], "Hanya Owner yang dapat menambah atau menghapus akses Owner", "Kelola nomor telepon akses Owner bot")
    );
  },
};

export default ownPlugin;

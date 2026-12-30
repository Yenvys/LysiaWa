import UserRPG, { getContactDisplayName } from "../../src/rpg/schema.js";
import { refreshUser, formatYen } from "../../src/rpg/core.js";
import { BUSINESSES, getPortfolioSummary, getStockMarket } from "../../src/rpg/marketData.js";
import { getFamilyBuffs, getFamilyContext } from "../../src/rpg/family.js";
import { res } from "../../src/response.js";

const profile = {
  cmd: ["me", "stat", "profile"],
  category: "rpg",
  desc: "Cek profil dan status statistik RPG kamu",
  exec: async (m) => {
    try {
      let user = await UserRPG.findOne({ noWa: m.sender });
      if (!user) return m.reply(`_Kamu belum terdaftar! Silakan ketik ${m.prefix ?? "."}daftar terlebih dahulu._`);

      user = await refreshUser(user);
      const currentExp = Number(user.exp || 0);
      const xpNeeded = user.level * 100;
      const progress = Math.min((currentExp / xpNeeded) * 100, 100);

      let displayStatus = "BEBAS";
      try {
        const parsed = JSON.parse(user.statusBermain);
        if (parsed?.mode) displayStatus = parsed.mode.toUpperCase();
      } catch {
        if (user.statusBermain) displayStatus = user.statusBermain.split("|")[0].toUpperCase();
      }

      const bizDef = user.business?.id ? BUSINESSES[user.business.id] : null;
      const bizLabel = bizDef ? `${bizDef.emoji} ${bizDef.name} (Lv.${user.business.level || 1})` : "Belum ada";
      const porto = getPortfolioSummary(user.stocks, getStockMarket().stocks);
      const totalWealth = (Number(user.yen) || 0) + (Number(user.bank) || 0) + porto.totalValue;
      const famCtx = getFamilyContext(m.sender);
      const famBuffs = getFamilyBuffs(m.sender);
      const relLabel = famCtx.spouseJid
        ? `💑 Menikah dgn ${getContactDisplayName(famCtx.spouseJid)} (Lv.${famBuffs.affection?.level || 1})`
        : famCtx.parentFamily
          ? `👶 Anak Keluarga ${getContactDisplayName(famCtx.parentFamily.partnerA)}`
          : "Lajang";

      const teks =
        `『 👤 *USER STATUS* 』\n\n` +
        `> 👤 *Nama* : ${m.pushName || "Anonim"}\n` +
        `> 🏷️ *Profesi* : ${user.pekerjaan}\n` +
        `> 🆙 *Level* : ${user.level}\n` +
        `> ✨ *XP* : ${currentExp} / ${xpNeeded} (${progress.toFixed(1)}%)\n` +
        `> ⚡ *Stamina* : ${user.stamina} / 100\n` +
        `> 💵 *Dompet* : ${formatYen(user.yen)}\n` +
        `> 🏦 *Bank* : ${formatYen(user.bank)}\n` +
        `> 📈 *Saham* : ${formatYen(porto.totalValue)}\n` +
        `> 🏢 *Bisnis* : ${bizLabel}\n` +
        `> 💰 *Total Aset* : *${formatYen(totalWealth)}*\n` +
        `> 👪 *Keluarga* : ${relLabel}\n` +
        `> 🏡 *Rumah* : ${famBuffs.house.emoji} ${famBuffs.house.name}\n` +
        `───────────────────\n` +
        `> 🎮 *Status* : ${displayStatus}\n`;

      return m.reply(teks);
    } catch (e) {
      console.error(e);
      m.reply(res.error);
    }
  },
};

export default profile;

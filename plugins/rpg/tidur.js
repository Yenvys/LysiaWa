import UserRPG from "../../src/rpg/schema.js";
import { getCooldown } from "../../src/rpg/core.js";
import { getFamilyBuffs } from "../../src/rpg/family.js";
import { res } from "../../src/response.js";

const tidur = {
  cmd: ["tidur", "rest"],
  category: "rpg",
  desc: "Istirahat tidur untuk memulihkan seluruh stamina",
  exec: async (m) => {
    try {
      const user = await UserRPG.findOne({ noWa: m.sender });
      if (!user) return m.reply(`_Anda belum terdaftar. Silakan ketik ${m.prefix ?? "."}daftar terlebih dahulu._`);
      if (user.stamina >= 100) return m.reply("_Stamina Anda masih penuh, tidak perlu beristirahat._");

      const famBuffs = getFamilyBuffs(m.sender);
      const cd = getCooldown(user.lastTidur, famBuffs.sleepCooldownMs);
      if (!cd.isReady) return m.reply(`Anda baru saja tidur di *${famBuffs.house.emoji} ${famBuffs.house.name}*. Silakan tunggu selama ${Math.ceil(cd.sisaWaktu / 60)} menit lagi.`);

      user.stamina = 100;
      user.lastTidur = Date.now();
      await user.save();

      return m.reply(`_Sesi istirahat di *${famBuffs.house.emoji} ${famBuffs.house.name}* selesai. Stamina Anda pulih penuh (Cooldown berikutnya: ${famBuffs.house.sleepCooldownMin} menit)._`);
    } catch (e) {
      console.error(e);
      return m.reply(res.error);
    }
  },
};

export default tidur;

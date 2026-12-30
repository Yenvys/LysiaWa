import UserRPG, { getContactDisplayName } from "../../src/rpg/schema.js";
import { applyLevelUps, formatYen, getCooldown, getRandom, refreshUser } from "../../src/rpg/core.js";
import {
  DATE_COOLDOWN_MS,
  DATE_COST,
  DATE_STAMINA_COST,
  getAffectionInfo,
  getMarriageByJid,
  pickDateScenario,
  saveFamily,
} from "../../src/rpg/family.js";
import { sendButton } from "../../src/button.js";
import { res } from "../../src/response.js";
import { normJid } from "../../src/utils.js";

function formatWait(seconds) {
  const s = Math.max(1, Math.ceil(Number(seconds) || 0));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return m > 0 ? `${m} menit ${rem} detik` : `${rem} detik`;
}

// ==========================================
// 2. KENCAN INTERAKTIF (NAIKKAN KEMESRAAN + XP)
// ==========================================
const kencan = {
  cmd: ["kencan", "date", "qualitytime"],
  category: "rpg",
  desc: "Quality time interaktif bersama pasangan untuk menaikkan Level Kemesraan & buff gaji",
  exec: async (m, { sock }) => {
    try {
      const pfx = m.prefix ?? ".";
      let user = await UserRPG.findOne({ noWa: m.sender });
      if (!user) return m.reply(`_Kamu belum terdaftar! Ketik *${pfx}daftar* terlebih dahulu._`);
      user = await refreshUser(user);

      const marriage = getMarriageByJid(m.sender);
      if (!marriage) {
        return m.reply(`_Kamu belum punya pasangan! Lamar seseorang dulu dengan *${pfx}nikah @user*._`);
      }

      const cd = getCooldown(marriage.lastDate, DATE_COOLDOWN_MS);
      if (!cd.isReady) {
        return m.reply(`💕 Kalian baru saja quality time! Tunggu *${formatWait(cd.sisaWaktu)}* lagi untuk kencan berikutnya.`);
      }

      if (user.stamina < DATE_STAMINA_COST) {
        return m.reply(`_Staminamu tidak cukup (butuh ${DATE_STAMINA_COST}). Istirahat dulu pakai *${pfx}tidur*._`);
      }
      if (user.yen < DATE_COST) {
        return m.reply(res.warn(`Butuh modal jajan kencan sebesar *${formatYen(DATE_COST)}* di dompet.`));
      }

      const spouseJid = normJid(marriage.partnerA) === normJid(m.sender) ? marriage.partnerB : marriage.partnerA;
      const scenario = pickDateScenario();

      if (!sock.dateSession) sock.dateSession = {};
      const sessionId = Date.now();
      sock.dateSession[m.sender] = {
        sessionId,
        familyId: marriage.id,
        spouseJid,
        scenario,
        expired: Date.now() + 60000,
        isDone: false,
      };

      const body =
        `> 💑 *Pasangan:* ${getContactDisplayName(spouseJid)}\n` +
        `> 💵 *Biaya Kencan:* ${formatYen(DATE_COST)} • ⚡ ${DATE_STAMINA_COST} Stamina\n\n` +
        `*Situasi Kencan:*\n> ${scenario.prompt}\n\n` +
        scenario.options.map((o) => `> *${o.key.toUpperCase()}.* ${o.label}`).join("\n") +
        `\n\n_Pilih sikap terbaik dalam 60 detik!_`;

      const buttons = scenario.options.map((o) => ({
        name: "quick_reply",
        displayText: `Pilih Opsi ${o.key.toUpperCase()}`,
        id: `date_${o.key}`,
      }));

      await sendButton(
        sock,
        m.from,
        "💕 *WAKTUNYA KENCAN!*",
        body,
        "Klik tombol Opsi A / B / C atau ketik A / B / C",
        buttons,
        { quoted: m }
      );

      setTimeout(() => {
        const s = sock.dateSession?.[m.sender];
        if (s && s.sessionId === sessionId && !s.isDone) delete sock.dateSession[m.sender];
      }, 61000);
    } catch (err) {
      console.error("[RPG_KENCAN_ERR]", err);
      return m.reply(res.error("Gagal memulai sesi kencan."));
    }
  },

  async after(m, { sock }) {
    const session = sock.dateSession?.[m.sender];
    if (!session || session.isDone) return;

    if (Date.now() > session.expired) {
      delete sock.dateSession[m.sender];
      return;
    }

    const raw = (m.text || m.body || "").toLowerCase().trim();
    const match =
      raw.match(/^(?:date_)?([abc])$/) ||
      raw.match(/^pilih\s+opsi\s+([abc])$/) ||
      raw.match(/^([abc])\s*[.:\-•]/);
    if (!match) return;

    session.isDone = true;
    delete sock.dateSession[m.sender];

    try {
      const user = await UserRPG.findOne({ noWa: m.sender });
      const marriage = getMarriageByJid(m.sender);
      if (!user || !marriage || marriage.id !== session.familyId) return;

      const chosen = session.scenario.options.find((o) => o.key === match[1]);
      if (!chosen) return;

      const oldAff = getAffectionInfo(marriage.affection);
      const affGain = getRandom(chosen.affMin, chosen.affMax);

      user.yen = Math.max(0, user.yen - DATE_COST);
      user.stamina = Math.max(0, user.stamina - DATE_STAMINA_COST);
      user.exp += chosen.exp;

      marriage.affection += affGain;
      marriage.lastDate = Date.now();
      saveFamily(marriage);

      const newAff = getAffectionInfo(marriage.affection);
      const levelUpMsg = applyLevelUps(user);
      await user.save();

      const affUpMsg =
        newAff.level > oldAff.level
          ? `\n\n💖 *KEMESRAAN NAIK LEVEL!* 💖\n> Lv.${oldAff.level} ➔ *Lv.${newAff.level} (${newAff.title})*\n> 💼 Bonus Gaji .kerja sekarang: *+${newAff.workBonusPct}%*!`
          : "";

      return m.reply(
        `『 💕 *KENCAN SELESAI* 』\n\n` +
        `> 💑 *Bersama:* @${normJid(session.spouseJid)}\n` +
        `> 💬 _${chosen.feedback}_\n\n` +
        `> 💖 *Kemesraan:* +${affGain} (Total: ${marriage.affection} • Lv.${newAff.level} ${newAff.title})\n` +
        `> ✨ *Exp:* +${chosen.exp}\n` +
        `> 💸 *Biaya:* -${formatYen(DATE_COST)} • ⚡ -${DATE_STAMINA_COST} Stamina` +
        `${affUpMsg}${levelUpMsg}`,
        { mentions: [session.spouseJid] }
      );
    } catch (err) {
      console.error("[RPG_KENCAN_AFTER_ERR]", err);
    }
  },
};

export default kencan;

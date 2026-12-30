import UserRPG from "../../src/rpg/schema.js";
import { refreshUser, applyLevelUps, getCooldown, getRandom } from "../../src/rpg/core.js";
import { pickNgulikQuiz } from "../../src/rpg/marketData.js";
import { sendButton } from "../../src/button.js";
import { res } from "../../src/response.js";
import { formatWait } from "../../src/rpg/core.js";

// ==========================================
// NGULIK INTERAKTIF (KUIS CEPAT VIA BUTTON)
// ==========================================
const ngulik = {
  cmd: ["ngulik", "belajar"],
  category: "rpg",
  desc: "Sesi kuis belajar tech interaktif untuk menaikkan XP & Level",
  exec: async (m, { sock }) => {
    try {
      const pfx = m.prefix ?? ".";
      let user = await UserRPG.findOne({ noWa: m.sender });
      if (!user) return m.reply(`_Anda belum terdaftar. Silakan ketik ${pfx}daftar terlebih dahulu._`);
      user = await refreshUser(user);

      if (user.stamina < 20) return m.reply(`_Stamina Anda habis (butuh 20). Istirahat pakai *${pfx}tidur* atau *${pfx}use* item._`);

      const cd = getCooldown(user.lastNgulik, 5 * 60 * 1000);
      if (!cd.isReady) return m.reply(`🧠 Otak lagi panas! Tunggu *${formatWait(cd.sisaWaktu)}* lagi sebelum ngulik berikutnya.`);

      const quiz = pickNgulikQuiz();
      if (!sock.ngulikSession) sock.ngulikSession = {};
      const sessionId = Date.now();
      sock.ngulikSession[m.sender] = {
        sessionId,
        quiz,
        expired: Date.now() + 60000,
        isDone: false,
      };

      const body =
        `*Kuis Tech:*\n> ${quiz.q}\n\n` +
        `> *A.* ${quiz.options[0].text}\n` +
        `> *B.* ${quiz.options[1].text}\n` +
        `> *C.* ${quiz.options[2].text}\n\n` +
        `_Jawab benar = XP penuh (90–150 XP) • Waktu: 60 detik!_`;

      const buttons = quiz.options.map((opt) => ({
        name: "quick_reply",
        displayText: `Pilih Opsi ${opt.key.toUpperCase()}`,
        id: `ng_${opt.key}`,
      }));

      await sendButton(sock, m.from, "💻 *SESI NGULIK INTERAKTIF*", body, "Klik tombol Opsi A / B / C atau ketik A / B / C", buttons, {
        quoted: m,
      });

      setTimeout(() => {
        const s = sock.ngulikSession?.[m.sender];
        if (s && s.sessionId === sessionId && !s.isDone) {
          delete sock.ngulikSession[m.sender];
        }
      }, 61000);
    } catch (e) {
      console.error("[NGULIK_ERR]", e);
      return m.reply(res.error("Gagal memulai sesi ngulik."));
    }
  },

  async after(m, { sock }) {
    const session = sock.ngulikSession?.[m.sender];
    if (!session || session.isDone) return;

    if (Date.now() > session.expired) {
      delete sock.ngulikSession[m.sender];
      return;
    }

    const raw = (m.text || m.body || "").toLowerCase().trim();
    const match =
      raw.match(/^(?:ng_)?([abc])$/) ||
      raw.match(/^pilih\s+opsi\s+([abc])$/) ||
      raw.match(/^([abc])\s*[.:\-•]/);
    if (!match) return;

    session.isDone = true;
    delete sock.ngulikSession[m.sender];

    try {
      const user = await UserRPG.findOne({ noWa: m.sender });
      if (!user) return;

      const picked = session.quiz.options.find((o) => o.key === match[1]);
      const correctOpt = session.quiz.options.find((o) => o.isCorrect);
      const isRight = Boolean(picked?.isCorrect);

      const xpGain = isRight ? getRandom(90, 150) : getRandom(25, 40);
      user.exp = (user.exp || 0) + xpGain;
      user.stamina = Math.max(0, (user.stamina || 0) - 20);
      user.lastNgulik = Date.now();

      const levelUpMsg = applyLevelUps(user);
      await user.save();

      const header = isRight ? "✅ *JAWABAN BENAR! PAHAM BANGET!*" : "❌ *KURANG TEPAT, TAPI TETAP DAPAT ILMU!*";
      const answerInfo = isRight
        ? `> 🎯 Pilihanmu tepat: *${correctOpt.text}*`
        : `> 💡 Jawaban yang benar: *${correctOpt.key.toUpperCase()}. ${correctOpt.text}*`;

      return m.reply(
        `『 💻 *HASIL NGULIK* 』\n\n${header}\n${answerInfo}\n\n` +
        `> ✨ *XP Didapat:* +${xpGain}\n` +
        `> ⚡ *Stamina:* -20 (Sisa: ${user.stamina}/100)${levelUpMsg}`
      );
    } catch (err) {
      console.error("[NGULIK_AFTER_ERR]", err);
    }
  },
};

export default ngulik;

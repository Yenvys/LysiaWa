import UserRPG from "../../src/rpg/schema.js";
import { refreshUser, formatYen, applyLevelUps, getCooldown, getRandom } from "../../src/rpg/core.js";
import {
  SIDEJOB_COOLDOWN_MS,
  SIDEJOB_STAMINA_COST,
  pickSidejobOffers,
  prepareSidejobChallenge,
} from "../../src/rpg/marketData.js";
import { sendButton } from "../../src/button.js";
import { res } from "../../src/response.js";
import { formatWait } from "../../src/rpg/core.js";

// ==========================================
// SIDEJOB INTERAKTIF (PILIH PROYEK -> TANTANGAN)
// ==========================================
const sidejob = {
  cmd: ["sidejob", "freelance", "sampingan"],
  category: "rpg",
  desc: "Pilih tawaran proyek sampingan & selesaikan tantangan klien secara interaktif",
  exec: async (m, { sock }) => {
    try {
      const pfx = m.prefix ?? ".";
      let user = await UserRPG.findOne({ noWa: m.sender });
      if (!user) return m.reply(`_Kamu belum terdaftar! Ketik *${pfx}daftar* terlebih dahulu._`);

      user = await refreshUser(user);
      const cd = getCooldown(user.lastSidejob, SIDEJOB_COOLDOWN_MS);
      if (!cd.isReady) {
        return m.reply(`⏳ Belum ada proyek baru yang masuk. Tunggu *${formatWait(cd.sisaWaktu)}* lagi untuk ambil sidejob berikutnya.`);
      }

      if (user.stamina < SIDEJOB_STAMINA_COST) {
        return m.reply(`_Stamina tidak mencukupi (butuh ${SIDEJOB_STAMINA_COST}). Istirahat pakai *${pfx}tidur* atau makan item dari *${pfx}inv*._`);
      }

      const offers = pickSidejobOffers(user.level);
      if (!sock.sidejobSession) sock.sidejobSession = {};
      const sessionId = Date.now();
      sock.sidejobSession[m.sender] = {
        sessionId,
        stage: "pick",
        offers,
        expired: Date.now() + 60000,
        isDone: false,
      };

      let body = `Pilih 1 tawaran proyek yang ingin kamu kerjakan (biaya ${SIDEJOB_STAMINA_COST} Stamina):\n\n`;
      offers.forEach((gig, idx) => {
        const estPay = gig.basePay + user.level * 180;
        body += `> *${idx + 1}.* ${gig.emoji} *${gig.title}* _[${gig.tier}]_\n`;
        body += `> Estimasi bayaran: ~${formatYen(estPay)} • Mode: ${gig.challenge.type === "type" ? "Ketik Cepat" : "Keputusan Klien"}\n\n`;
      });
      body += `_Batas pilih: 60 detik • Ketik *cancel* untuk batal._`;

      const buttons = [
        ...offers.map((gig, idx) => ({
          name: "quick_reply",
          displayText: `Ambil Proyek ${idx + 1}`,
          id: `sj_pick_${idx + 1}`,
        })),
        { name: "quick_reply", displayText: "❌ Batal", id: "sj_cancel" },
      ];

      await sendButton(
        sock,
        m.from,
        "🧑‍💻 *PAPAN PROYEK SIDEJOB*",
        body.trim(),
        "Klik tombol proyek di bawah atau ketik 1 / 2 / 3",
        buttons,
        { quoted: m }
      );

      setTimeout(() => {
        const s = sock.sidejobSession?.[m.sender];
        if (s && s.sessionId === sessionId && !s.isDone && s.stage === "pick") {
          delete sock.sidejobSession[m.sender];
        }
      }, 61000);
    } catch (err) {
      console.error("[RPG_SIDEJOB_ERR]", err);
      return m.reply(res.error("Gagal memuat papan proyek sidejob."));
    }
  },

  async after(m, { sock }) {
    const session = sock.sidejobSession?.[m.sender];
    if (!session || session.isDone) return;

    if (Date.now() > session.expired) {
      delete sock.sidejobSession[m.sender];
      return;
    }

    const raw = (m.text || m.body || "").toLowerCase().trim();
    if (!raw) return;

    if (raw === "sj_cancel" || raw === "cancel" || raw === "batal" || raw.includes("batal")) {
      session.isDone = true;
      delete sock.sidejobSession[m.sender];
      return m.reply("🚪 Sesi sidejob dibatalkan. Staminamu tidak terpotong.");
    }

    // TAHAP 1: PILIH PROYEK
    if (session.stage === "pick") {
      const pickMatch =
        raw.match(/^(?:sj_pick_)?([123])$/) ||
        raw.match(/^ambil\s+proyek\s+([123])$/) ||
        raw.match(/^([123])\s*[.:\-•]/);
      if (!pickMatch) return;

      const idx = parseInt(pickMatch[1], 10) - 1;
      const gig = session.offers[idx];
      if (!gig) return;

      const challenge = prepareSidejobChallenge(gig);
      const challengeSessionId = Date.now();
      const durationMs = challenge.type === "type" ? 30000 : 60000;
      session.stage = "challenge";
      session.gig = gig;
      session.challenge = challenge;
      session.challengeSessionId = challengeSessionId;
      session.expired = Date.now() + durationMs;

      if (challenge.type === "type") {
        await m.reply(
          `『 ${gig.emoji} *PROYEK: ${gig.title.toUpperCase()}* 』\n\n` +
          `*Tantangan Klien (Ketik Cepat):*\n> ${challenge.prompt}\n\n` +
          `_Langsung ketik jawabanmu di chat dalam 30 detik!_`
        );
      } else {
        const body =
          `*Situasi Klien:*\n> ${challenge.prompt}\n\n` +
          challenge.options.map((o) => `> *${o.key.toUpperCase()}.* ${o.label}`).join("\n") +
          `\n\n_Pilih tindakan terbaik dalam 60 detik!_`;

        const buttons = challenge.options.map((o) => ({
          name: "quick_reply",
          displayText: `Pilih Opsi ${o.key.toUpperCase()}`,
          id: `sj_ans_${o.key}`,
        }));

        await sendButton(
          sock,
          m.from,
          `${gig.emoji} *PROYEK: ${gig.title.toUpperCase()}*`,
          body,
          "Klik tombol Opsi A / B / C atau ketik A / B / C",
          buttons,
          { quoted: m }
        );
      }

      setTimeout(async () => {
        const s = sock.sidejobSession?.[m.sender];
        if (s && s.challengeSessionId === challengeSessionId && !s.isDone) {
          delete sock.sidejobSession[m.sender];
          await sock
            .sendMessage(
              m.from,
              { text: `🐌 *DEADLINE TERLEWAT!*\nProyek *${gig.title}* dibatalkan klien karena kamu tidak merespons tepat waktu.` },
              { quoted: m }
            )
            .catch(() => {});
        }
      }, durationMs + 500);
      return;
    }

    // TAHAP 2: SELESAIKAN TANTANGAN PROYEK
    if (session.stage === "challenge") {
      const { gig, challenge } = session;
      let mult = 1.0;
      let expBonus = 0;
      let feedback = "";
      let verdict = "";

      if (challenge.type === "choice") {
        const ansMatch =
          raw.match(/^(?:sj_ans_)?([abc])$/) ||
          raw.match(/^pilih\s+opsi\s+([abc])$/) ||
          raw.match(/^([abc])\s*[.:\-•]/);
        if (!ansMatch) return;
        const chosen = challenge.options.find((o) => o.key === ansMatch[1]);
        if (!chosen) return;
        mult = chosen.mult;
        expBonus = chosen.expBonus;
        feedback = chosen.feedback;
        verdict = mult >= 1.2 ? "🌟 *HASIL SEMPURNA!*" : mult >= 0.8 ? "✅ *PROYEK SELESAI*" : "⚠️ *KLIEN KURANG PUAS*";
      } else {
        // Ignore unrelated bot commands while typing answer
        if (/^[./!#]/.test(raw)) return;
        const expected = challenge.answer.toLowerCase();
        const isNumericExpected = /^\d+$/.test(expected);
        const normalizedInput = isNumericExpected
          ? raw.replace(/[¥.,\s]|yen/gi, "")
          : raw.replace(/\s+/g, " ").trim();
        const isCorrect = normalizedInput === expected;
        mult = isCorrect ? 1.25 : 0.4;
        expBonus = isCorrect ? 25 : 0;
        feedback = isCorrect ? challenge.successFeedback : `${challenge.failFeedback} (Jawaban tepat: *${challenge.answer}*)`;
        verdict = isCorrect ? "🌟 *EKSEKUSI SEMPURNA!*" : "⚠️ *KURANG TEPAT*";
      }

      session.isDone = true;
      delete sock.sidejobSession[m.sender];

      try {
        const user = await UserRPG.findOne({ noWa: m.sender });
        if (!user) return;

        const basePay = gig.basePay + user.level * 180;
        const pay = Math.max(150, Math.round(basePay * mult));
        const expGain = Math.max(15, Math.round(getRandom(gig.expMin, gig.expMax) * Math.min(1.1, mult)) + expBonus);

        user.yen += pay;
        user.exp += expGain;
        user.stamina = Math.max(0, user.stamina - SIDEJOB_STAMINA_COST);
        user.lastSidejob = Date.now();

        const levelUpMsg = applyLevelUps(user);
        await user.save();

        return m.reply(
          `『 ${gig.emoji} *LAPORAN SIDEJOB* 』\n\n` +
          `${verdict}\n` +
          `> 📌 *Proyek:* ${gig.title}\n` +
          `> 💬 _${feedback}_\n\n` +
          `> 💰 *Bayaran:* +${formatYen(pay)}\n` +
          `> ✨ *Exp:* +${expGain}\n` +
          `> ⚡ *Stamina:* -${SIDEJOB_STAMINA_COST} (Sisa: ${user.stamina}/100)${levelUpMsg}\n\n` +
          `_Total Dompet : ${formatYen(user.yen)}_`
        );
      } catch (err) {
        console.error("[RPG_SIDEJOB_AFTER_ERR]", err);
      }
    }
  },
};

export default sidejob;

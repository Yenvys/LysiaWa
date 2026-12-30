import UserRPG from "../../src/rpg/schema.js";
import { jobs } from "../../src/rpg/jobs.js";
import { refreshUser, formatYen, applyLevelUps } from "../../src/rpg/core.js";
import { rollWorkEvent } from "../../src/rpg/marketData.js";
import { getFamilyBuffs } from "../../src/rpg/family.js";

const kerja = {
  cmd: ["kerja", "work"],
  category: "rpg",
  desc: "Selesaikan tugas kerja interaktif untuk mendapatkan gaji, XP, dan random event",
  exec: async (m, { sock }) => {
    try {
      let user = await UserRPG.findOne({ noWa: m.sender });
      if (!user) return m.reply(`_Anda belum terdaftar. Silakan ketik ${m.prefix ?? "."}daftar terlebih dahulu._`);
      if (user.pekerjaan === "Pengangguran") return m.reply(`_Anda belum memiliki pekerjaan. Silakan gunakan perintah ${m.prefix ?? "."}apply untuk melamar kerja._`);

      user = await refreshUser(user);
      const timeout = 120000;
      const lastWorkTs = Number(user.lastKerja) || 0;
      const diff = Date.now() - lastWorkTs;
      if (diff < timeout) {
        const sisa = Math.ceil((timeout - diff) / 1000);
        return m.reply(`Mohon tunggu selama *${sisa} detik* lagi untuk menghindari kelelahan.`);
      }

      if (user.stamina < 20) return m.reply(`_Stamina Anda tidak mencukupi. Silakan gunakan perintah ${m.prefix ?? "."}tidur terlebih dahulu._`);

      const jobKey = Object.keys(jobs).find((key) => jobs[key].nama === user.pekerjaan);
      const jobData = jobs[jobKey];
      if (!jobData?.tasks?.length) return m.reply("_Data pekerjaan tidak ditemukan. Silakan lamar pekerjaan kembali._");
      const task = jobData.tasks[Math.floor(Math.random() * jobData.tasks.length)];

      if (!sock.workSession) sock.workSession = {};
      const sessionId = Date.now();
      sock.workSession[m.sender] = {
        sessionId,
        jawaban: task.jawab,
        expired: Date.now() + 12000,
        jobKey,
        isDone: false,
      };

      await m.reply(`*💼 ${user.pekerjaan.toUpperCase()}*\n\n*Ketik Cepat:*\n> ${task.soal}\n\n_Waktu pengerjaan: 12 detik!_`);

      setTimeout(async () => {
        const session = sock.workSession?.[m.sender];
        if (session?.sessionId === sessionId && !session.isDone) {
          delete sock.workSession[m.sender];
          await sock
            .sendMessage(
              m.from,
              {
                text: `🐌 *WAKTU HABIS!*\nAnda terlalu lama merespons. Manajemen menganggap Anda lalai dalam menjalankan tugas.`,
              },
              { quoted: m }
            )
            .catch(() => {});
        }
      }, 12500);
    } catch (err) {
      console.error(err);
      m.reply("Terjadi kesalahan pada server.");
    }
  },

  async after(m, { sock }) {
    const session = sock.workSession?.[m.sender];
    if (!session || session.isDone) return;

    const input = (m.text || m.body || "").toLowerCase().trim();
    if (!input || Date.now() > session.expired) {
      if (Date.now() > session.expired) delete sock.workSession[m.sender];
      return;
    }

    if (input === session.jawaban) {
      session.isDone = true;
      delete sock.workSession[m.sender];

      try {
        const user = await UserRPG.findOne({ noWa: m.sender });
        const jobData = jobs[session.jobKey];
        if (!user || !jobData) return;
        const level = user.level || 1;
        const baseGaji = Number(jobData.gaji || 0) + Number(level) * 20;
        const baseExp = Math.floor(Math.random() * 25) + 15;
        const event = rollWorkEvent(baseGaji, baseExp);
        const famBuffs = getFamilyBuffs(m.sender);
        const famBonus = famBuffs.workBonusPct > 0 ? Math.round(baseGaji * (famBuffs.workBonusPct / 100)) : 0;

        const totalGaji = Math.max(50, baseGaji + famBonus + (event?.yenDelta || 0));
        const dapetExp = Math.max(5, baseExp + (event?.expDelta || 0));
        const staminaCost = Math.max(5, 15 - (event?.staminaDelta || 0));

        user.yen = Number(user.yen || 0) + totalGaji;
        user.exp = Number(user.exp || 0) + dapetExp;
        user.stamina = Math.max(0, Number(user.stamina || 0) - staminaCost);
        user.lastKerja = Date.now();

        const levelUpMsg = applyLevelUps(user);
        const famMsg = famBonus > 0 ? `\n💕 *Bonus Keluarga (+${famBuffs.workBonusPct}%):* +${formatYen(famBonus)}` : "";
        const eventMsg = event
          ? `\n\n${event.emoji} *EVENT: ${event.title.toUpperCase()}*\n> ${event.text}`
          : "";

        await user.save();
        return m.reply(
          `*TUGAS SELESAI!*\n\n💰 *Pendapatan:* +${formatYen(totalGaji)}${famMsg}\n✨ *Exp:* +${dapetExp}\n💪 *Stamina:* -${staminaCost} (Sisa: ${user.stamina}/100)${eventMsg}${levelUpMsg}\n\n_Total Dompet : ${formatYen(user.yen)}_`
        );
      } catch (err) {
        console.error(err);
      }
    }
  },
};

export default kerja;

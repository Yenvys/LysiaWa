import UserRPG from "../../src/rpg/schema.js";
import { jobs } from "../../src/rpg/jobs.js";
import { refreshUser, formatYen, checkLevelUp, getCooldown, getRandom } from "../../src/rpg/core.js";
import {
  SIDEJOB_COOLDOWN_MS,
  SIDEJOB_STAMINA_COST,
  pickNgulikQuiz,
  pickSidejobOffers,
  prepareSidejobChallenge,
  rollWorkEvent,
} from "../../src/rpg/marketData.js";
import { getFamilyBuffs } from "../../src/rpg/family.js";
import { sendButton } from "../../src/button.js";
import { res } from "../../src/response.js";

const parseState = (raw) => {
  try { return JSON.parse(raw); } catch { return null; }
};

function applyLevelUps(user) {
  const startLevel = user.level;
  let totalBonus = 0;
  while (true) {
    const up = checkLevelUp(user.exp, user.level);
    if (!up.isNaik) break;
    user.level = up.levelBaru;
    user.exp = up.sisaXp;
    user.yen += up.hadiah;
    totalBonus += up.hadiah;
  }
  if (user.level > startLevel) {
    return `\n\n🎊 *LEVEL UP!* 🎊\n📈 Level: *${startLevel}* ➔ *${user.level}*\n🎁 Bonus Kenaikan: *${formatYen(totalBonus)}*`;
  }
  return "";
}

function formatWait(seconds) {
  const s = Math.max(1, Math.ceil(Number(seconds) || 0));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return m > 0 ? `${m} menit ${rem} detik` : `${rem} detik`;
}

const loker = {
  cmd: ["bursakerja", "loker", "joblist"],
  category: "rpg",
  desc: "Lihat daftar lowongan pekerjaan yang tersedia",
  exec: async (m) => {
    const pfx = m.prefix ?? ".";
    let teks = `『 🏢 *BURSA KERJA / LOWONGAN PEKERJAAN* 』\n\nCari loker yang sesuai kapasitas level karakter kamu.\n\n`;
    for (const [key, job] of Object.entries(jobs)) {
      teks += `> 🔑 *ID Lamaran* : \`${key}\`\n> 💼 *Profesi* : ${job.nama}\n> 📈 *Syarat* : Minimal Level ${job.reqLevel}\n> 💵 *Gaji/Task* : ${formatYen(job.gaji)}\n───────────────────\n`;
    }
    teks += `\n⚙️ *Cara Melamar*:\nKetik: \`${pfx}apply <ID Lamaran>\`\nContoh: \`${pfx}apply kuli\``;
    return m.reply(teks);
  },
};

const buildOptionButtons = (soal) => [
  { name: "quick_reply", displayText: `A. ${soal.opsi[0]}`, id: "a" },
  { name: "quick_reply", displayText: `B. ${soal.opsi[1]}`, id: "b" },
  { name: "quick_reply", displayText: `C. ${soal.opsi[2]}`, id: "c" },
];

const apply = {
  cmd: ["apply", "lamar"],
  category: "rpg",
  desc: "Lamar pekerjaan yang tersedia",
  exec: async (m, { args, sock, command }) => {
    try {
      const user = await UserRPG.findOne({ noWa: m.sender });
      if (!user) return m.reply(`_Kamu belum daftar, ketik *${m.prefix ?? "."}daftar*_`);

      const jobId = args[0]?.toLowerCase();
      if (!jobId) {
        return m.reply(
          res.format(
            m.prefix,
            `${command} <id_pekerjaan>`,
            ["barista", "kurir", "cancel (batalkan interview)"],
            `Lihat daftar ID pekerjaan yang tersedia di \`${m.prefix ?? "."}bursakerja\`.`,
            "Melamar Pekerjaan RPG"
          )
        );
      }
      if (user.pekerjaan && user.pekerjaan.toLowerCase() !== "pengangguran") {
        return m.reply(`_Kamu sudah memiliki pekerjaan sebagai *${user.pekerjaan}*!_\n\n_Ketik *${m.prefix ?? "."}resign* jika ingin keluar sebelum melamar baru._`);
      }

      if (jobId === "cancel") {
        const state = parseState(user.statusBermain);
        if (!state || state.mode !== "interview") return m.reply(res.error);
        user.statusBermain = "bebas";
        await user.save();
        return m.reply("*Interview digagalkan!* 🚪\n\nStatus kamu balik bebas. Stamina kamu yang kepotong hangus!");
      }

      const jobData = jobs[jobId];
      if (!jobData) return m.reply(`_Loker fiktif itu! Cek *${m.prefix ?? "."}bursakerja* untuk loker yang benar!_`);
      if (user.statusBermain !== "bebas") return m.reply("_Selesaikan dulu urusan/job/interview kamu yang sebelumnya!_");
      if (user.level < jobData.reqLevel) return m.reply(`Skill/Level mu kurang memadai (Lv.${user.level})! Minimal butuh Lv.${jobData.reqLevel}`);
      if (user.stamina < 30) return m.reply(`_Kamu terlalu lelah. Pergi *${m.prefix ?? "."}tidur* dulu untuk mengisi stamina!_`);

      const pool = [...jobData.interview];
      const soalTerpilih = [];
      for (let i = 0; i < 2; i++) {
        soalTerpilih.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]);
      }

      user.statusBermain = JSON.stringify({
        mode: "interview",
        jobId,
        index: 0,
        nyawa: 2,
        soalIndex0: jobData.interview.indexOf(soalTerpilih[0]),
        soalIndex1: jobData.interview.indexOf(soalTerpilih[1]),
      });
      user.stamina -= 10;
      await user.save();

      const soal1 = soalTerpilih[0];
      await sendButton(
        sock,
        m.from,
        `📋 *DIVISI INTERVIEW: ${jobData.nama.toUpperCase()}*`,
        `*Pertanyaan 1:* ${soal1.soal}\n\n❤️ Sisa kesempatan: 2\n_(Ketik *cancel* jika ingin membatalkan)_`,
        "Pilih satu opsi jawaban yang benar dari tombol di bawah ini!",
        buildOptionButtons(soal1),
        { quoted: m }
      );
    } catch (err) {
      console.error(err);
      m.reply(res.error);
    }
  },

  async after(m, { sock }) {
    try {
      const rawChoice = (m.text || m.body || "").toLowerCase().trim();
      const choiceMatch = rawChoice === "cancel" ? ["cancel", "cancel"] : rawChoice.match(/^([abc])(?:\s*[.:\-•]|$)/);
      if (!choiceMatch) return;
      const choice = choiceMatch[1];

      const user = await UserRPG.findOne({ noWa: m.sender });
      if (!user || !user.statusBermain) return;

      const state = parseState(user.statusBermain);
      if (!state || state.mode !== "interview") return;

      if (choice === "cancel") {
        user.statusBermain = "bebas";
        await user.save();
        return m.reply("*Interview digagalkan!* 🚪\n\nStatus kamu balik bebas. Stamina kamu yang kepotong hangus!");
      }

      const { jobId, index, nyawa, soalIndex0, soalIndex1 } = state;
      const jobData = jobs[jobId];
      if (!jobData) {
        user.statusBermain = "bebas";
        await user.save();
        return m.reply("Data hangus. Sesi interview ditutup.");
      }

      const currentSoal = jobData.interview[index === 0 ? soalIndex0 : soalIndex1];
      if (!currentSoal) {
        user.statusBermain = "bebas";
        await user.save();
        return m.reply(res.error);
      }

      if (choice === currentSoal.jawaban) {
        if (index === 0) {
          user.statusBermain = JSON.stringify({ ...state, index: 1 });
          await user.save();

          const soal2 = jobData.interview[soalIndex1];
          await sendButton(
            sock,
            m.from,
            "✅ *JAWABAN BENAR!*",
            `*Pertanyaan 2 (Terakhir):* ${soal2.soal}\n\nSisa Kesempatan: ❤️ ${nyawa}\n_(Ketik *cancel* jika ingin membatalkan)_`,
            "Pilih jawaban yang benar!",
            buildOptionButtons(soal2),
            { quoted: m }
          );
        } else {
          user.pekerjaan = jobData.nama;
          user.statusBermain = "bebas";
          await user.save();
          return m.reply(
            `🎉 *CONGRATS! KAMU DITERIMA!*\n` +
            `> Mulai sekarang kamu sah kerja sebagai *${user.pekerjaan}*.\n` +
            `> Kontrak upah per task: *${formatYen(jobData.gaji)}*.\n` +
            `_💡 Ketik *${m.prefix ?? "."}kerja* untuk langsung menyelesaikan tugas mu!_`
          );
        }
      } else {
        const nyawaSisa = nyawa - 1;
        if (nyawaSisa <= 0) {
          user.statusBermain = "bebas";
          await user.save();
          return m.reply(`💀 *GAGAL TOTAL / REJECTED!*\n> _IQ/Skill kamu tidak memadai untuk menjadi ${jobData.nama}!_`);
        }
        user.statusBermain = JSON.stringify({ ...state, nyawa: nyawaSisa });
        await user.save();
        return m.reply(`❌ *SALAH!* \nKesempatan interview lu sisa: ❤️ ${nyawaSisa}\n> _Pilih ulang tombol jawaban yang benar di atas!_`);
      }
    } catch (err) {
      console.error(err);
      m.reply(res.error);
    }
  },
};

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
      sock.workSession[m.sender] = {
        jawaban: task.jawab,
        expired: Date.now() + 12000,
        jobKey,
        isDone: false,
      };

      await m.reply(`*💼 ${user.pekerjaan.toUpperCase()}*\n\n*Ketik Cepat:*\n> ${task.soal}\n\n_Waktu pengerjaan: 12 detik!_`);

      setTimeout(async () => {
        const session = sock.workSession?.[m.sender];
        if (session && !session.isDone) {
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

const resign = {
  cmd: ["resign", "berhenti"],
  category: "rpg",
  desc: "Berhenti dari pekerjaanmu saat ini",
  exec: async (m) => {
    try {
      const user = await UserRPG.findOne({ noWa: m.sender });
      if (!user) return m.reply(`_Kamu belum terdaftar! Silakan ketik ${m.prefix ?? "."}daftar terlebih dahulu._`);

      const currentJob = user.pekerjaan;
      if (!currentJob || currentJob.toLowerCase() === "pengangguran") {
        return m.reply(`_Kamu saat ini tidak memiliki pekerjaan! Gunakan *${m.prefix ?? "."}bursakerja* untuk mencari lowongan._`);
      }

      user.pekerjaan = "Pengangguran";
      await user.save();

      return m.reply(
        `📝 *RESIGN BERHASIL*\n\nKamu telah resmi berhenti dari pekerjaanmu sebagai *${currentJob}*.\nSekarang kamu adalah seorang *Pengangguran*.\n\n_Gunakan *${m.prefix ?? "."}bursakerja* jika ingin mencari pekerjaan baru._`
      );
    } catch (err) {
      console.error("[RESIGN ERROR]", err);
      m.reply(res.error);
    }
  },
};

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

export default [loker, apply, kerja, resign, ngulik, sidejob];

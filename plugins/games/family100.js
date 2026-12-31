import fs from "node:fs";
import { fileURLToPath } from "node:url";
import UserRPG from "../../src/rpg/schema.js";
import { applyLevelUps } from "../../src/rpg/core.js";
import { normalizeAnswer } from "../../src/lib/quizGame.js";
import { res } from "../../src/response.js";

const DATA_PATH = fileURLToPath(new URL("../../src/lib/games/family100.json", import.meta.url));
const TIMEOUT_MS = 120000;
const STOP_WORDS = new Set(["nyerah", "stop", "menyerah", "berhenti"]);
const REPLAY_WORDS = new Set(["lagi", "lanjut", "again", "next"]);

let cachedBank = null;
const sessions = new Map();

function getBank() {
  if (cachedBank) return cachedBank;
  cachedBank = JSON.parse(fs.readFileSync(DATA_PATH, "utf8"));
  return cachedBank;
}

function formatBoard(session) {
  const rows = session.answers.map((ans, idx) => {
    const finder = session.found[idx];
    return finder ? `${idx + 1}. ✅ *${ans}* — @${finder.split("@")[0]}` : `${idx + 1}. ❓ ???`;
  });
  const sisa = Math.max(0, Math.ceil((session.endAt - Date.now()) / 1000));
  return (
    `🎉 *FAMILY 100*\n\n` +
    `*Pertanyaan:* ${session.soal}\n` +
    `Terjawab: *${session.found.filter(Boolean).length}/${session.answers.length}*\n\n` +
    `${rows.join("\n")}\n\n` +
    `⏱️ *Sisa waktu:* ${sisa} detik\n` +
    `> Reply pesan ini dengan jawaban atau \`nyerah\` untuk berhenti.`
  );
}

async function startFamily100(m, sock) {
  const existing = sessions.get(m.from);
  if (existing && !existing.done) {
    const mentions = existing.found.filter(Boolean);
    return sock.sendMessage(m.from, { text: formatBoard(existing), mentions }, { quoted: m });
  }

  let bank;
  try {
    bank = getBank();
  } catch {
    return m.reply(res.error("Data soal Family 100 tidak ditemukan."));
  }
  if (!Array.isArray(bank) || !bank.length) {
    return m.reply(res.empty("Bank soal Family 100 kosong."));
  }

  const picked = bank[Math.floor(Math.random() * bank.length)];
  const answers = (picked.jawaban || []).map((x) => String(x).trim()).filter(Boolean);
  if (!answers.length) return m.reply(res.error("Soal Family 100 tidak valid."));

  const session = {
    soal: String(picked.soal || "").trim(),
    answers,
    normAnswers: answers.map(normalizeAnswer),
    found: Array(answers.length).fill(null),
    endAt: Date.now() + TIMEOUT_MS,
    msgIds: new Set(),
    resultId: "",
    done: false,
    timeout: null,
  };

  const sent = await sock.sendMessage(m.from, { text: formatBoard(session) }, { quoted: m });
  if (!sent) return;
  session.msgIds.add(sent.key.id);

  session.timeout = setTimeout(async () => {
    const s = sessions.get(m.from);
    if (!s || s.done) return;
    s.done = true;
    const missed = s.answers
      .map((a, i) => (s.found[i] ? `${i + 1}. ✅ ${a}` : `${i + 1}. ❌ ${a}`))
      .join("\n");
    const r = await sock
      .sendMessage(
        m.from,
        { text: `⌛ *Waktu Family 100 Habis!*\n\n${missed}\n\n_Reply \`lagi\` untuk main lagi._` },
        { quoted: sent }
      )
      .catch(() => null);
    if (r?.key?.id) s.resultId = r.key.id;
  }, TIMEOUT_MS);

  sessions.set(m.from, session);
}

const family100 = {
  cmd: ["family100", "f100"],
  category: "games",
  desc: "Game Family 100 - tebak semua jawaban survei teratas",
  exec: async (m, { sock }) => {
    await startFamily100(m, sock);
  },
  after: async (m, { sock }) => {
    const session = sessions.get(m.from);
    if (!session || !m.quoted || !m.body) return;

    const text = m.body.trim();
    const lower = text.toLowerCase();

    if (session.done) {
      if (m.quoted.id === session.resultId && REPLAY_WORDS.has(lower)) {
        sessions.delete(m.from);
        await startFamily100(m, sock);
      }
      return;
    }

    if (!session.msgIds.has(m.quoted.id)) return;

    if (STOP_WORDS.has(lower)) {
      clearTimeout(session.timeout);
      session.done = true;
      const reveal = session.answers
        .map((a, i) => (session.found[i] ? `${i + 1}. ✅ ${a}` : `${i + 1}. 🏳️ ${a}`))
        .join("\n");
      const r = await sock.sendMessage(
        m.from,
        { text: `🏳️ *Menyerah!*\n\n${reveal}\n\n_Reply \`lagi\` untuk main lagi._` },
        { quoted: m }
      );
      if (r?.key?.id) session.resultId = r.key.id;
      return;
    }

    const guess = normalizeAnswer(text);
    if (!guess) return;

    const idx = session.normAnswers.findIndex((a) => a === guess);
    if (idx === -1) {
      await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } }).catch(() => {});
      return;
    }

    if (session.found[idx]) {
      return m.reply(`⚠️ Jawaban *${session.answers[idx]}* sudah ditebak!`);
    }

    session.found[idx] = m.sender;
    const xp = 60 + Math.floor(Math.random() * 41);
    const uang = xp * 10;

    let levelUpMsg = "";
    const user = await UserRPG.findOne({ noWa: m.sender });
    if (user) {
      user.exp += xp;
      user.yen += uang;
      levelUpMsg = applyLevelUps(user);
      await user.save();
    }

    const allDone = session.found.every(Boolean);
    if (allDone) {
      clearTimeout(session.timeout);
      session.done = true;
      const mentions = [...new Set(session.found.filter(Boolean))];
      const r = await sock.sendMessage(
        m.from,
        {
          text:
            `🎊 *SEMUA JAWABAN TERTEBAK!*\n` +
            `@${m.sender.split("@")[0]} (+${xp} XP | +¥${uang})${levelUpMsg}\n\n` +
            `${formatBoard(session)}\n\n_Reply \`lagi\` untuk ronde baru._`,
          mentions,
        },
        { quoted: m }
      );
      if (r?.key?.id) session.resultId = r.key.id;
      return;
    }

    const mentions = [...new Set(session.found.filter(Boolean))];
    const sent = await sock.sendMessage(
      m.from,
      {
        text: `✅ *Benar!* @${m.sender.split("@")[0]} (+${xp} XP | +¥${uang})${levelUpMsg}\n\n${formatBoard(session)}`,
        mentions,
      },
      { quoted: m }
    );
    if (sent?.key?.id) session.msgIds.add(sent.key.id);
  },
};

export default family100;

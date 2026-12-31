import axios from "axios";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import UserRPG from "../rpg/schema.js";
import { applyLevelUps } from "../rpg/core.js";
import { res } from "../response.js";

const GAMES_DATA_DIR = fileURLToPath(new URL("./games/", import.meta.url));
const REPLAY_WORDS = new Set(["lagi", "lanjut", "again", "next"]);
const STOP_WORDS = new Set(["stop", "nyerah", "menyerah", "berhenti"]);
const CLUE_WORDS = new Set(["clue", "bantuan", "hint", "petunjuk"]);

const bankCache = new Map();

function loadBank(dataFile) {
  if (bankCache.has(dataFile)) return bankCache.get(dataFile);
  const fullPath = path.join(GAMES_DATA_DIR, dataFile);
  const rows = JSON.parse(fs.readFileSync(fullPath, "utf8"));
  bankCache.set(dataFile, rows);
  return rows;
}

export function normalizeAnswer(str) {
  return String(str || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function similarity(a, b) {
  if (a === b) return 1;
  const maxLen = Math.max(a.length, b.length);
  if (!maxLen) return 1;
  const dp = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 0; i < a.length; i++) {
    let prev = dp[0];
    dp[0] = i + 1;
    for (let j = 0; j < b.length; j++) {
      const tmp = dp[j + 1];
      dp[j + 1] = a[i] === b[j] ? prev : 1 + Math.min(prev, dp[j], dp[j + 1]);
      prev = tmp;
    }
  }
  return 1 - dp[b.length] / maxLen;
}

function makeClue(answer, level = 1) {
  return String(answer || "")
    .split(/\s+/)
    .map((word) => {
      if (word.length <= 2) return word.toUpperCase();
      return word
        .split("")
        .map((c, i) => (i === 0 || (level > 1 && i === word.length - 1) ? c.toUpperCase() : "_"))
        .join(" ");
    })
    .join("   ");
}

async function fetchImageBuffer(url) {
  if (!url) return null;
  const resp = await axios.get(url, {
    responseType: "arraybuffer",
    timeout: 15000,
    headers: { "User-Agent": "Mozilla/5.0" },
  });
  const buf = Buffer.from(resp.data);
  return buf.length > 100 ? buf : null;
}

export function createQuizPlugin(cfg) {
  const sessions = new Map();
  const timeoutMs = cfg.timeoutMs || 60000;

  async function startRound(m, sock) {
    const active = sessions.get(m.from);
    if (active && !active.done) {
      return m.reply(
        `⚠️ *Sesi ${cfg.title} masih berjalan!*\n> Selesaikan soal sebelumnya atau reply \`nyerah\` untuk berhenti.`
      );
    }

    let bank;
    try {
      bank = loadBank(cfg.dataFile);
    } catch {
      return m.reply(res.error(`Data soal ${cfg.title} tidak ditemukan.`));
    }
    if (!Array.isArray(bank) || !bank.length) {
      return m.reply(res.empty(`Bank soal ${cfg.title} kosong.`));
    }

    let picked = null;
    let imageBuf = null;
    const tries = cfg.hasImage ? 3 : 1;

    for (let i = 0; i < tries; i++) {
      const candidate = bank[Math.floor(Math.random() * bank.length)];
      const ans = String(candidate?.[cfg.answerField] || "").trim();
      if (!ans) continue;
      if (!cfg.hasImage) {
        picked = candidate;
        break;
      }
      const imgUrl = candidate?.[cfg.imageField || "img"];
      imageBuf = await fetchImageBuffer(imgUrl).catch(() => null);
      if (imageBuf) {
        picked = candidate;
        break;
      }
    }

    if (!picked) {
      return m.reply(res.error(`Gagal memuat soal ${cfg.title}. Coba lagi beberapa saat.`));
    }

    const answer = String(picked[cfg.answerField]).trim();
    const qText = cfg.questionField ? String(picked[cfg.questionField] || "").trim() : "";
    const extraInfo = cfg.extraField && picked[cfg.extraField] ? `\n📌 *Info:* ${picked[cfg.extraField]}` : "";
    const xpReward = 100 + Math.min(answer.length * 10, 150);
    const uangReward = xpReward * 10;

    const caption =
      `${cfg.emoji} *${cfg.title}*\n\n` +
      (qText ? `*Soal:* ${qText}${extraInfo}\n\n` : "") +
      `💡 *Hint:* \`${makeClue(answer, 1)}\`\n` +
      `⏱️ *Waktu:* ${Math.round(timeoutMs / 1000)} detik\n` +
      `🎁 *Hadiah:* ${xpReward} XP | ¥${uangReward.toLocaleString("id-ID")}\n\n` +
      `> • Reply pesan ini untuk menjawab\n` +
      `> • Ketik \`clue\` untuk petunjuk tambahan atau \`nyerah\` untuk berhenti`;

    const payload = imageBuf ? { image: imageBuf, caption } : { text: caption };
    const sent = await sock.sendMessage(m.from, payload, { quoted: m });
    if (!sent) return;

    const timeout = setTimeout(async () => {
      const s = sessions.get(m.from);
      if (!s || s.done) return;
      s.done = true;
      const note = s.desc ? `\n📝 *Penjelasan:* ${s.desc}` : "";
      const r = await sock
        .sendMessage(
          m.from,
          {
            text: `⌛ *Waktu Habis!*\nJawaban: *${s.answer.toUpperCase()}*${note}\n\n_Reply \`lagi\` untuk soal berikutnya._`,
          },
          { quoted: sent }
        )
        .catch(() => null);
      if (r?.key?.id) s.resultId = r.key.id;
    }, timeoutMs);

    sessions.set(m.from, {
      answer,
      norm: normalizeAnswer(answer),
      desc: String(picked.deskripsi || "").trim(),
      xp: xpReward,
      uang: uangReward,
      questionId: sent.key.id,
      resultId: "",
      clueUsed: 1,
      done: false,
      timeout,
    });
  }

  return {
    cmd: cfg.cmd,
    category: "games",
    desc: cfg.desc,
    exec: async (m, { sock }) => {
      await startRound(m, sock);
    },
    after: async (m, { sock }) => {
      const session = sessions.get(m.from);
      if (!session || !m.quoted || !m.body) return;

      const body = m.body.trim();
      const lower = body.toLowerCase();

      if (session.done) {
        if (m.quoted.id === session.resultId && REPLAY_WORDS.has(lower)) {
          sessions.delete(m.from);
          await startRound(m, sock);
        }
        return;
      }

      if (m.quoted.id !== session.questionId) return;

      if (CLUE_WORDS.has(lower)) {
        session.clueUsed += 1;
        return m.reply(`💡 *Petunjuk:* \`${makeClue(session.answer, session.clueUsed)}\``);
      }

      if (STOP_WORDS.has(lower)) {
        clearTimeout(session.timeout);
        session.done = true;
        const note = session.desc ? `\n📝 *Penjelasan:* ${session.desc}` : "";
        const r = await sock.sendMessage(
          m.from,
          {
            text: `🏳️ *Menyerah!*\nJawaban: *${session.answer.toUpperCase()}*${note}\n\n_Reply \`lagi\` untuk main lagi._`,
          },
          { quoted: m }
        );
        if (r?.key?.id) session.resultId = r.key.id;
        return;
      }

      const guess = normalizeAnswer(body);
      if (!guess) return;

      if (guess === session.norm) {
        clearTimeout(session.timeout);
        session.done = true;

        let levelUpMsg = "";
        const user = await UserRPG.findOne({ noWa: m.sender });
        if (user) {
          user.exp += session.xp;
          user.yen += session.uang;
          levelUpMsg = applyLevelUps(user);
          await user.save();
        }

        const note = session.desc ? `\n📝 *Penjelasan:* ${session.desc}` : "";
        const r = await sock.sendMessage(
          m.from,
          {
            text:
              `🎉 *Benar!* @${m.sender.split("@")[0]}\n` +
              `Jawaban: *${session.answer.toUpperCase()}*${note}\n\n` +
              `🌟 *+${session.xp} XP*\n💵 *+¥${session.uang.toLocaleString("id-ID")}*${levelUpMsg}\n\n` +
              `_Reply \`lagi\` untuk soal berikutnya._`,
            mentions: [m.sender],
          },
          { quoted: m }
        );
        if (r?.key?.id) session.resultId = r.key.id;
        return;
      }

      if (similarity(guess, session.norm) >= 0.75) {
        return m.reply("🤏 *Hampir benar!* Coba periksa lagi ejaannya.");
      }
      await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } }).catch(() => {});
    },
  };
}

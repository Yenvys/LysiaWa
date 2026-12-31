import UserRPG from "../../src/rpg/schema.js";
import { applyLevelUps } from "../../src/rpg/core.js";
import { res } from "../../src/response.js";
import { normJid } from "../../src/utils.js";

const TIMEOUT_MS = 90000;
const rooms = new Map();

const ACCEPT_WORDS = new Set(["terima", "gas", "ok", "oke", "yoi", "ayo"]);
const REJECT_WORDS = new Set(["tolak", "gabisa", "gak", "nggak", "no", "batal"]);
const CHOICE_MAP = {
  batu: "batu",
  rock: "batu",
  gunting: "gunting",
  scissors: "gunting",
  kertas: "kertas",
  paper: "kertas",
};
const EMOJI = { batu: "🪨 Batu", gunting: "✂️ Gunting", kertas: "📄 Kertas" };

function samePlayer(a, b) {
  return normJid(a) && normJid(a) === normJid(b);
}

function activeRoomOf(jid) {
  const now = Date.now();
  for (const [id, r] of rooms.entries()) {
    if (now - r.createdAt > TIMEOUT_MS) {
      clearTimeout(r.timer);
      rooms.delete(id);
      continue;
    }
    if (samePlayer(r.p1, jid) || samePlayer(r.p2, jid)) return r;
  }
  return null;
}

function judge(c1, c2) {
  if (c1 === c2) return 0;
  if (
    (c1 === "batu" && c2 === "gunting") ||
    (c1 === "gunting" && c2 === "kertas") ||
    (c1 === "kertas" && c2 === "batu")
  ) {
    return 1;
  }
  return 2;
}

async function rewardWinner(jid) {
  const user = await UserRPG.findByAnyJid(jid);
  if (!user) return "";
  user.exp += 150;
  user.yen += 1500;
  const lvl = applyLevelUps(user);
  await user.save();
  return `\n🎁 *Hadiah:* +150 XP | +¥1.500${lvl}`;
}

const suitpvp = {
  cmd: ["suitpvp", "suit", "rps", "janken"],
  category: "games",
  desc: "Main suit (batu gunting kertas) PvP dengan pemain lain di grup",
  exec: async (m, { sock, command }) => {
    if (!m.isGroup) return m.reply(res.group);

    if (activeRoomOf(m.sender)) {
      return m.reply("❌ Kamu masih punya duel suit yang belum selesai!");
    }

    const target = m.quoted?.sender || m.mentionedJid?.[0];
    if (!target) {
      return m.reply(
        res.format(m.prefix, `${command} @tag`, "@628xxx", "Tag atau reply pesan orang yang ingin kamu tantang!", "Suit PvP (Batu Gunting Kertas)")
      );
    }

    if (samePlayer(target, m.sender)) {
      return m.reply("❌ Tidak bisa menantang diri sendiri!");
    }
    if (activeRoomOf(target)) {
      return m.reply("❌ Pemain tersebut sedang bermain suit dengan orang lain!");
    }

    const id = `suit_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const room = {
      id,
      chat: m.from,
      p1: m.sender,
      p2: target,
      status: "waiting",
      c1: null,
      c2: null,
      createdAt: Date.now(),
      timer: setTimeout(async () => {
        if (!rooms.has(id)) return;
        rooms.delete(id);
        await sock.sendMessage(m.from, {
          text: `⌛ *Suit dibatalkan!* @${normJid(target)} tidak merespons tepat waktu.`,
          mentions: [target],
        }).catch(() => {});
      }, TIMEOUT_MS),
    };
    rooms.set(id, room);

    await sock.sendMessage(m.from, { react: { text: "✊", key: m.key } }).catch(() => {});
    return sock.sendMessage(
      m.from,
      {
        text:
          `✊✌️✋ *TANTANGAN SUIT PVP*\n\n` +
          `@${normJid(m.sender)} menantang @${normJid(target)} adu suit!\n\n` +
          `> ✅ Ketik *terima* / *gas* untuk menerima\n` +
          `> ❌ Ketik *tolak* untuk menolak\n` +
          `⏱️ Waktu: 90 detik`,
        mentions: [m.sender, target],
      },
      { quoted: m }
    );
  },

  before: async (m, { sock }) => {
    const body = m.body?.trim().toLowerCase();
    if (!body) return false;

    const room = activeRoomOf(m.sender);
    if (!room) return false;

    if (room.status === "waiting" && m.isGroup && m.from === room.chat && samePlayer(m.sender, room.p2)) {
      if (REJECT_WORDS.has(body)) {
        clearTimeout(room.timer);
        rooms.delete(room.id);
        await sock.sendMessage(room.chat, {
          text: `❌ @${normJid(room.p2)} menolak tantangan suit dari @${normJid(room.p1)}.`,
          mentions: [room.p1, room.p2],
        }, { quoted: m });
        return true;
      }

      if (ACCEPT_WORDS.has(body)) {
        clearTimeout(room.timer);
        room.status = "playing";
        room.createdAt = Date.now();
        room.timer = setTimeout(async () => {
          if (!rooms.has(room.id)) return;
          rooms.delete(room.id);
          await sock.sendMessage(room.chat, {
            text: "⌛ *Waktu memilih suit habis!* Duel dibatalkan.",
          }).catch(() => {});
        }, TIMEOUT_MS);

        const dmText = "✊✌️✋ *PILIH SUIT KAMU*\nBalas pesan ini di chat pribadi dengan: *batu*, *gunting*, atau *kertas*.";
        await Promise.allSettled([
          sock.sendMessage(room.p1, { text: dmText }),
          sock.sendMessage(room.p2, { text: dmText }),
        ]);

        await sock.sendMessage(room.chat, {
          text:
            `✅ *Suit dimulai!*\n` +
            `Silakan @${normJid(room.p1)} & @${normJid(room.p2)} cek chat pribadi bot untuk memilih (*batu* / *gunting* / *kertas*)!`,
          mentions: [room.p1, room.p2],
        }, { quoted: m });
        return true;
      }
      return false;
    }

    if (room.status === "playing" && !m.isGroup) {
      const choice = CHOICE_MAP[body];
      if (!choice) return false;

      if (samePlayer(m.sender, room.p1)) {
        if (room.c1) {
          await m.reply(`Kamu sudah memilih ${EMOJI[room.c1]}!`);
          return true;
        }
        room.c1 = choice;
        await m.reply(`✅ Pilihan *${EMOJI[choice]}* tercatat! Menunggu lawan...`);
      } else if (samePlayer(m.sender, room.p2)) {
        if (room.c2) {
          await m.reply(`Kamu sudah memilih ${EMOJI[room.c2]}!`);
          return true;
        }
        room.c2 = choice;
        await m.reply(`✅ Pilihan *${EMOJI[choice]}* tercatat! Menunggu lawan...`);
      } else {
        return false;
      }

      if (room.c1 && room.c2) {
        clearTimeout(room.timer);
        rooms.delete(room.id);

        const result = judge(room.c1, room.c2);
        let outcome = "🤝 *HASIL SERI!*";
        if (result === 1) {
          const bonus = await rewardWinner(room.p1);
          outcome = `🏆 *Pemenang:* @${normJid(room.p1)}${bonus}`;
        } else if (result === 2) {
          const bonus = await rewardWinner(room.p2);
          outcome = `🏆 *Pemenang:* @${normJid(room.p2)}${bonus}`;
        }

        await sock.sendMessage(room.chat, {
          text:
            `✊✌️✋ *HASIL SUIT PVP*\n\n` +
            `• @${normJid(room.p1)}: ${EMOJI[room.c1]}\n` +
            `• @${normJid(room.p2)}: ${EMOJI[room.c2]}\n\n` +
            outcome,
          mentions: [room.p1, room.p2],
        });
      }
      return true;
    }

    return false;
  },
};

export default suitpvp;

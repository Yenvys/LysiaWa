import UserRPG, { getContactDisplayName, resolveSingleTarget } from "../../src/rpg/schema.js";
import { formatYen, getCooldown, getRandom, refreshUser } from "../../src/rpg/core.js";
import { ROB_TACTICS } from "../../src/rpg/marketData.js";
import { sendButton } from "../../src/button.js";
import { res } from "../../src/response.js";
import { normJid } from "../../src/utils.js";

const ROB_COOLDOWN_MS = 15 * 60 * 1000; // 15 menit cooldown pelaku
const ROB_SHIELD_MS = 30 * 60 * 1000; // 30 menit proteksi korban
const ROB_STAMINA_COST = 15;
const ROB_MIN_TARGET_WALLET = 500;

function formatMinutes(seconds) {
  const s = Math.max(1, Math.ceil(Number(seconds) || 0));
  if (s < 60) return `${s} detik`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return rem ? `${m} menit ${rem} detik` : `${m} menit`;
}

const rob = {
  cmd: ["rob", "copet", "rampok"],
  category: "rpg",
  desc: "Pilih taktik untuk mengambil Yen dari dompet pemain lain (uang Bank aman)",
  exec: async (m, { sock, args, command }) => {
    try {
      const pfx = m.prefix ?? ".";
      if (!m.isGroup) return m.reply(res.group);

      let robber = await UserRPG.findOne({ noWa: m.sender });
      if (!robber) return m.reply(`_Kamu belum terdaftar! Ketik *${pfx}daftar* terlebih dahulu._`);
      robber = await refreshUser(robber);

      const targetJid = resolveSingleTarget(m, args);
      if (!targetJid) {
        return m.reply(
          res.format(
            pfx,
            `${command} <@user>`,
            "@user",
            `Bisa juga reply pesan target. Hanya uang di *dompet* yang bisa diambil — simpan uangmu di Bank (\`${pfx}deposit\`) biar aman!`,
            "Pilih taktik rob ke dompet pemain lain"
          )
        );
      }

      if (normJid(targetJid) === normJid(m.sender)) {
        return m.reply(res.warn("Masa iya ngerampok dompet sendiri?"));
      }

      const cd = getCooldown(robber.lastRob, ROB_COOLDOWN_MS);
      if (!cd.isReady) {
        return m.reply(`🚔 Polisi lagi patroli! Tunggu *${formatMinutes(cd.sisaWaktu)}* lagi sebelum beraksi.`);
      }

      if (robber.stamina < ROB_STAMINA_COST) {
        return m.reply(`_Staminamu tidak cukup (butuh ${ROB_STAMINA_COST}). Pakai *${pfx}tidur* atau *${pfx}use* item dulu._`);
      }

      const victim = await UserRPG.findByAnyJid(targetJid);
      if (!victim) {
        return m.reply(res.warn(`@${normJid(targetJid)} belum terdaftar di RPG.`), { mentions: [targetJid] });
      }

      const shield = getCooldown(victim.lastRobbed, ROB_SHIELD_MS);
      if (!shield.isReady) {
        return m.reply(
          `🛡️ @${normJid(victim.noWa)} masih dalam perlindungan pasca-kejadian (*${formatMinutes(shield.sisaWaktu)}* lagi). Cari target lain!`,
          { mentions: [victim.noWa] }
        );
      }

      if (victim.yen < ROB_MIN_TARGET_WALLET) {
        return m.reply(
          `💨 Dompet @${normJid(victim.noWa)} hampir kosong (di bawah ${formatYen(ROB_MIN_TARGET_WALLET)}). Kayaknya uangnya udah aman di Bank!`,
          { mentions: [victim.noWa] }
        );
      }

      if (!sock.robSession) sock.robSession = {};
      const sessionId = Date.now();
      sock.robSession[m.sender] = {
        sessionId,
        targetNoWa: victim.noWa,
        expired: Date.now() + 60000,
        isDone: false,
      };

      const tactics = Object.values(ROB_TACTICS);
      const body =
        `Target terkunci: *${getContactDisplayName(victim.noWa)}*\n` +
        `Pilih taktik aksimu (biaya ${ROB_STAMINA_COST} Stamina):\n\n` +
        tactics.map((t) => `> *${t.key}.* ${t.emoji} *${t.name}*\n> ${t.desc}`).join("\n\n") +
        `\n\n_Batas pilih: 60 detik • Klik tombol atau ketik 1 / 2 / 3._`;

      const buttons = [
        ...tactics.map((t) => ({
          name: "quick_reply",
          displayText: `${t.emoji} ${t.name}`,
          id: `rob_${t.id}`,
        })),
        { name: "quick_reply", displayText: "❌ Batal", id: "rob_cancel" },
      ];

      await sendButton(
        sock,
        m.from,
        "🥷 *PILIH TAKTIK ROB*",
        body,
        "Klik taktik atau ketik 1 / 2 / 3 / batal",
        buttons,
        { quoted: m }
      );

      setTimeout(() => {
        const s = sock.robSession?.[m.sender];
        if (s && s.sessionId === sessionId && !s.isDone) {
          delete sock.robSession[m.sender];
        }
      }, 61000);
    } catch (err) {
      console.error("[RPG_ROB_ERR]", err);
      return m.reply(res.error("Terjadi kesalahan saat memulai aksi rob."));
    }
  },

  async after(m, { sock }) {
    const session = sock.robSession?.[m.sender];
    if (!session || session.isDone) return;

    if (Date.now() > session.expired) {
      delete sock.robSession[m.sender];
      return;
    }

    const raw = (m.text || m.body || "").toLowerCase().trim();
    if (!raw) return;

    if (raw === "rob_cancel" || raw === "cancel" || raw === "batal" || raw.includes("batal")) {
      session.isDone = true;
      delete sock.robSession[m.sender];
      return m.reply("🚪 Aksi dibatalkan. Kamu mundur pelan-pelan sebelum dicurigai warga.");
    }

    let tactic = null;
    if (["1", "sneak", "rob_sneak"].includes(raw) || raw.includes("menyelinap")) tactic = ROB_TACTICS.sneak;
    else if (["2", "dash", "rob_dash"].includes(raw) || raw.includes("sambar")) tactic = ROB_TACTICS.dash;
    else if (["3", "bluff", "rob_bluff"].includes(raw) || raw.includes("tipu daya")) tactic = ROB_TACTICS.bluff;
    if (!tactic) return;

    session.isDone = true;
    delete sock.robSession[m.sender];

    try {
      const pfx = m.prefix ?? ".";
      const robber = await UserRPG.findOne({ noWa: m.sender });
      const victim = await UserRPG.findOne({ noWa: session.targetNoWa });
      if (!robber || !victim) return;

      if (victim.yen < ROB_MIN_TARGET_WALLET) {
        return m.reply(`💨 Dompet @${normJid(victim.noWa)} keburu dipindah ke Bank! Aksi gagal tanpa penalti.`, {
          mentions: [victim.noWa],
        });
      }

      robber.stamina = Math.max(0, robber.stamina - ROB_STAMINA_COST);
      robber.lastRob = Date.now();

      const success = Math.random() < tactic.chance;
      if (success) {
        const pct = getRandom(tactic.lootMin, tactic.lootMax) / 100;
        const loot = Math.min(tactic.maxLoot, Math.max(100, Math.floor(victim.yen * pct)));

        victim.yen = Math.max(0, victim.yen - loot);
        victim.lastRobbed = Date.now();
        robber.yen += loot;

        await robber.save();
        await victim.save();

        return m.reply(
          `『 🥷 *AKSI ROB BERHASIL!* 』\n\n` +
          `Taktik *${tactic.emoji} ${tactic.name}* sukses menggasak dompet @${normJid(victim.noWa)}!\n\n` +
          `> 💰 *Hasil Jarahan:* +${formatYen(loot)}\n` +
          `> ⚡ *Stamina:* -${ROB_STAMINA_COST} (Sisa: ${robber.stamina}/100)\n` +
          `> 👛 *Dompetmu:* ${formatYen(robber.yen)}\n\n` +
          `_Tip untuk korban: Simpan uang di Bank pakai *${pfx}deposit all* biar 100% aman!_`,
          { mentions: [victim.noWa] }
        );
      }

      const rawFine = Math.floor(Math.max(robber.yen, 1000) * (getRandom(tactic.fineMin, tactic.fineMax) / 100));
      const fine = Math.min(robber.yen, Math.min(tactic.maxFine, Math.max(200, rawFine)));
      const compensation = Math.floor(fine * 0.5);

      robber.yen = Math.max(0, robber.yen - fine);
      if (compensation > 0) victim.yen += compensation;

      await robber.save();
      if (compensation > 0) await victim.save();

      return m.reply(
        `『 🚨 *TERTANGKAP SATPAM KOMPLEK!* 』\n\n` +
        `Taktik *${tactic.emoji} ${tactic.name}* ke @${normJid(victim.noWa)} ketahuan warga! Kamu diseret ke pos ronda.\n\n` +
        `> 💸 *Denda:* -${formatYen(fine)}\n` +
        (compensation > 0 ? `> 🤝 *Ganti Rugi ke Korban:* +${formatYen(compensation)}\n` : "") +
        `> ⚡ *Stamina:* -${ROB_STAMINA_COST} (Sisa: ${robber.stamina}/100)\n` +
        `> 👛 *Sisa Dompetmu:* ${formatYen(robber.yen)}`,
        { mentions: [victim.noWa] }
      );
    } catch (err) {
      console.error("[RPG_ROB_AFTER_ERR]", err);
    }
  },
};

export default rob;

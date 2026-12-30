import UserRPG, { getContactDisplayName, resolveSingleTarget } from "../../src/rpg/schema.js";
import { formatYen } from "../../src/rpg/core.js";
import {
  MARRIAGE_COST,
  areSameFamily,
  createMarriage,
  dissolveMarriage,
  getMarriageByJid,
} from "../../src/rpg/family.js";
import { sendButton } from "../../src/button.js";
import { res } from "../../src/response.js";
import { normJid } from "../../src/utils.js";

// ==========================================
// 1. NIKAH & CERAI (INTERAKTIF DENGAN KONFIRMASI BUTTON)
// ==========================================
const nikah = {
  cmd: ["nikah", "marry", "cerai", "divorce"],
  category: "rpg",
  desc: "Lamar & nikahi pemain lain (buff gaji + transfer 0%) atau akhiri pernikahan",
  exec: async (m, { sock, args, command }) => {
    try {
      const pfx = m.prefix ?? ".";
      const invoked = (command || "").toLowerCase();
      const sub = (args[0] || "").toLowerCase();

      const sender = await UserRPG.findOne({ noWa: m.sender });
      if (!sender) return m.reply(`_Kamu belum terdaftar! Ketik *${pfx}daftar* terlebih dahulu._`);

      // CERAI (.cerai / .divorce / .nikah cerai)
      if (["cerai", "divorce"].includes(invoked) || ["cerai", "divorce", "pisah"].includes(sub)) {
        const marriage = getMarriageByJid(m.sender);
        if (!marriage) return m.reply(`_Kamu saat ini berstatus Lajang. Belum ada pernikahan untuk diakhiri._`);

        const spouseJid = normJid(marriage.partnerA) === normJid(m.sender) ? marriage.partnerB : marriage.partnerA;
        if (!sock.divorceSession) sock.divorceSession = {};
        const sessionId = Date.now();
        sock.divorceSession[m.sender] = {
          sessionId,
          familyId: marriage.id,
          spouseJid,
          expired: Date.now() + 60000,
          isDone: false,
        };

        const splitShare = Math.floor(marriage.treasury / 2);
        const body =
          `Yakin ingin berpisah dari *${getContactDisplayName(spouseJid)}*?\n\n` +
          `> 🏦 *Kas Keluarga:* ${formatYen(marriage.treasury)} (dibagi 50/50 = ${formatYen(splitShare)} per orang)\n` +
          `> 🏡 *Rumah & Kemesraan:* Akan direset\n` +
          `> 👶 *Anak Adopsi:* ${marriage.children.length} anak akan dilepas otomatis\n\n` +
          `_Konfirmasi dalam 60 detik._`;

        await sendButton(
          sock,
          m.from,
          "💔 *KONFIRMASI PERCERAIAN*",
          body,
          "Klik tombol di bawah atau ketik ya / batal",
          [
            { name: "quick_reply", displayText: "⚠️ Ya, Konfirmasi Cerai", id: "fam_divorce_yes" },
            { name: "quick_reply", displayText: "❤️ Batal", id: "fam_divorce_no" },
          ],
          { quoted: m }
        );

        setTimeout(() => {
          const s = sock.divorceSession?.[m.sender];
          if (s && s.sessionId === sessionId && !s.isDone) delete sock.divorceSession[m.sender];
        }, 61000);
        return;
      }

      // NIKAH (.nikah @user)
      if (!m.isGroup) return m.reply(res.group);
      const targetJid = resolveSingleTarget(m, args);
      if (!targetJid) {
        return m.reply(
          res.format(
            pfx,
            `${invoked} <@user>`,
            "@user",
            `Bisa juga reply pesan target. Biaya cincin & resepsi *${formatYen(MARRIAGE_COST)}* (dibayar pelamar jika diterima).`,
            "Melamar pemain RPG lain untuk menikah"
          )
        );
      }

      if (normJid(targetJid) === normJid(m.sender)) {
        return m.reply(res.warn("Kamu tidak bisa menikahi dirimu sendiri."));
      }

      if (getMarriageByJid(m.sender)) {
        return m.reply(res.warn(`Kamu sudah menikah! Cek status rumah tanggamu di *${pfx}keluarga*.`));
      }

      const targetUser = await UserRPG.findByAnyJid(targetJid);
      if (!targetUser) {
        return m.reply(res.warn(`@${normJid(targetJid)} belum terdaftar di RPG. Minta mereka ketik *${pfx}daftar* dulu.`), {
          mentions: [targetJid],
        });
      }

      if (getMarriageByJid(targetUser.noWa)) {
        return m.reply(res.warn(`@${normJid(targetUser.noWa)} sudah menikah dengan orang lain!`), {
          mentions: [targetUser.noWa],
        });
      }

      if (areSameFamily(sender.noWa, targetUser.noWa)) {
        return m.reply(res.warn("Tidak bisa menikahi anggota keluarga sendiri!"));
      }

      if (sender.yen < MARRIAGE_COST) {
        return m.reply(
          res.warn(
            `Dompetmu belum cukup untuk biaya cincin & resepsi!\nDibutuhkan: *${formatYen(MARRIAGE_COST)}*\nDompet: *${formatYen(sender.yen)}*\n_(Tarik dari bank pakai \`${pfx}wd\` jika perlu)_`
          )
        );
      }

      if (!sock.marrySession) sock.marrySession = {};
      const sessionId = Date.now();
      sock.marrySession[targetUser.noWa] = {
        sessionId,
        proposerNoWa: sender.noWa,
        targetNoWa: targetUser.noWa,
        expired: Date.now() + 60000,
        isDone: false,
      };

      const proposerName = m.pushName && m.pushName !== "Unknown" ? m.pushName : getContactDisplayName(sender.noWa);
      const targetName = getContactDisplayName(targetUser.noWa);

      const body =
        `*${proposerName}* berlutut membawa cincin dan melamar *${targetName}*!\n\n` +
        `> 💍 *Biaya Resepsi:* ${formatYen(MARRIAGE_COST)} (ditanggung pelamar)\n` +
        `> ✨ *Benefit:* Bonus gaji .kerja (+5% s.d. +22%), Transfer 0% pajak, Rumah & Kas Bersama\n\n` +
        `_Hanya *${targetName}* yang bisa menjawab dalam 60 detik!_`;

      await sendButton(
        sock,
        m.from,
        "💍 *LAMARAN PERNIKAHAN*",
        body,
        "Target: Klik tombol di bawah atau ketik terima / tolak",
        [
          { name: "quick_reply", displayText: "💍 Terima Lamaran", id: "fam_marry_yes" },
          { name: "quick_reply", displayText: "💔 Tolak Halus", id: "fam_marry_no" },
        ],
        { quoted: m }
      );

      setTimeout(() => {
        const s = sock.marrySession?.[targetUser.noWa];
        if (s && s.sessionId === sessionId && !s.isDone) delete sock.marrySession[targetUser.noWa];
      }, 61000);
    } catch (err) {
      console.error("[RPG_NIKAH_ERR]", err);
      return m.reply(res.error("Gagal memproses lamaran pernikahan."));
    }
  },

  async after(m, { sock }) {
    const raw = (m.text || m.body || "").toLowerCase().trim();
    if (!raw) return;

    // 1. Konfirmasi Perceraian
    const divSession = sock.divorceSession?.[m.sender];
    if (divSession && !divSession.isDone) {
      if (Date.now() > divSession.expired) {
        delete sock.divorceSession[m.sender];
      } else if (["fam_divorce_yes", "ya", "yes", "cerai"].includes(raw) || raw.includes("konfirmasi cerai")) {
        divSession.isDone = true;
        delete sock.divorceSession[m.sender];

        const marriage = getMarriageByJid(m.sender);
        if (!marriage || marriage.id !== divSession.familyId) return;

        const half = Math.floor(marriage.treasury / 2);
        const remainder = marriage.treasury - half * 2;
        const userA = await UserRPG.findOne({ noWa: marriage.partnerA });
        const userB = await UserRPG.findOne({ noWa: marriage.partnerB });

        if (userA && half + remainder > 0) {
          userA.yen += half + remainder;
          await userA.save();
        }
        if (userB && half > 0) {
          userB.yen += half;
          await userB.save();
        }

        dissolveMarriage(marriage.id);
        return m.reply(
          `『 💔 *PERNIKAHAN BERAKHIR* 』\n\n` +
          `@${normJid(marriage.partnerA)} dan @${normJid(marriage.partnerB)} resmi berpisah.\n` +
          `> 🏦 *Kas Dibagi:* masing-masing menerima ${formatYen(half)}\n` +
          `> 🎫 *Status:* Kembali Lajang`,
          { mentions: [marriage.partnerA, marriage.partnerB] }
        );
      } else if (["fam_divorce_no", "batal", "cancel", "tidak", "no"].includes(raw) || raw.includes("batal")) {
        divSession.isDone = true;
        delete sock.divorceSession[m.sender];
        return m.reply("❤️ Perceraian dibatalkan. Semoga rumah tangga tetap harmonis!");
      }
    }

    // 2. Jawaban Lamaran Pernikahan (Hanya target yang bisa menjawab!)
    const marrySession = sock.marrySession?.[m.sender];
    if (marrySession && !marrySession.isDone) {
      if (Date.now() > marrySession.expired) {
        delete sock.marrySession[m.sender];
        return;
      }

      if (["fam_marry_no", "tolak", "no", "tidak"].includes(raw) || raw.includes("tolak")) {
        marrySession.isDone = true;
        delete sock.marrySession[m.sender];
        return m.reply(
          `『 💔 *LAMARAN DITOLAK* 』\n\n` +
          `@${normJid(marrySession.targetNoWa)} menolak lamaran @${normJid(marrySession.proposerNoWa)} secara halus.\n` +
          `_Sabar ya bro, yang penting uang cincin ${formatYen(MARRIAGE_COST)} masih aman di dompet!_`,
          { mentions: [marrySession.targetNoWa, marrySession.proposerNoWa] }
        );
      }

      if (["fam_marry_yes", "terima", "yes", "ya", "mau"].includes(raw) || raw.includes("terima lamaran")) {
        marrySession.isDone = true;
        delete sock.marrySession[m.sender];

        const pfx = m.prefix ?? ".";
        const proposer = await UserRPG.findOne({ noWa: marrySession.proposerNoWa });
        const target = await UserRPG.findOne({ noWa: marrySession.targetNoWa });
        if (!proposer || !target) return;

        if (getMarriageByJid(proposer.noWa) || getMarriageByJid(target.noWa)) {
          return m.reply(res.warn("Salah satu dari kalian sudah keburu menikah!"));
        }
        if (proposer.yen < MARRIAGE_COST) {
          return m.reply(res.warn(`Saldo dompet @${normJid(proposer.noWa)} kurang dari ${formatYen(MARRIAGE_COST)}! Lamaran batal.`), {
            mentions: [proposer.noWa],
          });
        }

        proposer.yen -= MARRIAGE_COST;
        await proposer.save();
        createMarriage(proposer.noWa, target.noWa);

        return m.reply(
          `『 💍 *SAH! SELAMAT MENEMPUH HIDUP BARU!* 』\n\n` +
          `🎉 @${normJid(proposer.noWa)} & @${normJid(target.noWa)} resmi menjadi pasangan suami-istri!\n\n` +
          `> 🏠 *Rumah Awal:* Kamar Kos\n` +
          `> 💕 *Kemesraan:* Lv.1 (Pengantin Baru — Bonus Gaji .kerja +5%)\n` +
          `> 💸 *Transfer Keluarga:* 0% Pajak Admin\n\n` +
          `_Cek kartu keluarga di *${pfx}keluarga* dan tingkatkan kemesraan lewat *${pfx}kencan*!_`,
          { mentions: [proposer.noWa, target.noWa] }
        );
      }
    }
  },
};

export default nikah;

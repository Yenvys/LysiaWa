import UserRPG, { getContactDisplayName, resolveRpgJid } from "../../src/rpg/schema.js";
import { checkLevelUp, formatYen, getCooldown, getRandom, refreshUser } from "../../src/rpg/core.js";
import {
  ADOPTION_COST,
  DATE_COOLDOWN_MS,
  DATE_COST,
  DATE_STAMINA_COST,
  HOUSE_TIERS,
  MARRIAGE_COST,
  MAX_CHILDREN,
  adoptChild,
  areSameFamily,
  createMarriage,
  dissolveMarriage,
  getAffectionInfo,
  getChildFamilyByJid,
  getFamilyContext,
  getHouseInfo,
  getMarriageByJid,
  pickDateScenario,
  removeChild,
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

function resolveSingleTarget(m, args = []) {
  if (m.quoted?.sender) return resolveRpgJid(m.quoted.sender);
  if (m.mentionedJid?.length) return resolveRpgJid(m.mentionedJid[0]);
  const numArg = args.find((a) => /^@?\d{7,}$/.test(String(a || "").replace(/[^0-9@]/g, "")));
  if (numArg) {
    const digits = numArg.replace(/[^0-9]/g, "");
    if (digits.length >= 7) return `${digits}@s.whatsapp.net`;
  }
  return "";
}

function parseAmountArg(args = [], targetJid = "") {
  const targetNum = normJid(targetJid);
  for (const raw of args) {
    const clean = String(raw || "").trim().toLowerCase();
    if (!clean) continue;
    if (clean === "all") return "all";
    if (clean.startsWith("@")) continue;
    const digits = clean.replace(/[^0-9]/g, "");
    if (!digits) continue;
    if (targetNum && digits === targetNum) continue;
    const n = parseInt(digits, 10);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return null;
}

function formatDateId(ts) {
  if (!ts) return "-";
  return new Date(ts).toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" });
}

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

// ==========================================
// 3. KELUARGA (KARTU KELUARGA, KAS, RUMAH, ADOPSI, JAJAN)
// ==========================================
const keluarga = {
  cmd: ["keluarga", "family", "fam", "adopsi", "adopt", "rumah", "jajan"],
  category: "rpg",
  desc: "Kelola kartu keluarga, kas bersama, upgrade rumah, adopsi anak, dan uang jajan",
  exec: async (m, { sock, args, command }) => {
    try {
      const pfx = m.prefix ?? ".";
      const user = await UserRPG.findOne({ noWa: m.sender });
      if (!user) return m.reply(`_Kamu belum terdaftar! Ketik *${pfx}daftar* terlebih dahulu._`);

      const invoked = (command || "").toLowerCase();
      let sub = (args[0] || "").toLowerCase();
      let subArgs = args.slice(1);

      if (["adopsi", "adopt"].includes(invoked)) {
        sub = "adopsi";
        subArgs = args;
      } else if (invoked === "rumah") {
        sub = "rumah";
        subArgs = args;
      } else if (invoked === "jajan") {
        sub = "jajan";
        subArgs = args;
      }

      const ctx = getFamilyContext(m.sender);

      // A. SETOR KAS KELUARGA (.keluarga kas <nominal|all>)
      if (["kas", "setor", "nabung", "donasi"].includes(sub)) {
        const fam = ctx.primaryFamily;
        if (!fam) {
          return m.reply(`_Kamu belum tergabung dalam keluarga. Nikah dulu pakai *${pfx}nikah @user*!_`);
        }

        const rawAmt = (subArgs[0] || "").toLowerCase();
        if (!rawAmt) {
          return m.reply(
            res.format(pfx, "keluarga kas <nominal>", ["5000", "all"], "Setor Yen dari dompetmu ke Kas Keluarga bersama untuk upgrade rumah.")
          );
        }

        const amount = rawAmt === "all" ? user.yen : parseInt(rawAmt.replace(/[^0-9]/g, ""), 10);
        if (!Number.isFinite(amount) || amount < 100) {
          return m.reply(res.warn("Minimal setoran ke Kas Keluarga adalah *¥100*."));
        }
        if (user.yen < amount) {
          return m.reply(res.warn(`Dompetmu tidak cukup! Dompet: *${formatYen(user.yen)}*`));
        }

        user.yen -= amount;
        fam.treasury += amount;
        await user.save();
        saveFamily(fam);

        const house = getHouseInfo(fam.houseLevel);
        const nextLine = house.next
          ? `\n> 🎯 *Target ${house.next.emoji} ${house.next.name}:* ${formatYen(fam.treasury)} / ${formatYen(house.next.cost)}`
          : `\n> 🏆 *Rumah sudah level maksimal!*`;

        return m.reply(
          `『 🏦 *SETOR KAS KELUARGA BERHASIL* 』\n\n` +
          `> 💵 *Disetor:* +${formatYen(amount)}\n` +
          `> 🏦 *Total Kas Keluarga:* *${formatYen(fam.treasury)}*\n` +
          `> 👛 *Sisa Dompetmu:* ${formatYen(user.yen)}${nextLine}`
        );
      }

      // B. UPGRADE RUMAH (.keluarga upgrade / .rumah upgrade)
      if (["upgrade", "up"].includes(sub) || (sub === "rumah" && ["upgrade", "up", "beli"].includes((subArgs[0] || "").toLowerCase()))) {
        const fam = ctx.marriage;
        if (!fam) {
          return m.reply(`_Hanya pasangan menikah yang dapat meng-upgrade rumah keluarga._`);
        }

        const house = getHouseInfo(fam.houseLevel);
        if (!house.next) {
          return m.reply(`🏆 Rumahmu sudah di level maksimal: *${house.emoji} ${house.name}* (Cooldown tidur hanya ${house.sleepCooldownMin} menit)!`);
        }

        if (fam.treasury < house.next.cost) {
          return m.reply(
            res.warn(
              `Kas Keluarga belum cukup untuk upgrade ke *${house.next.emoji} ${house.next.name}*!\nKas saat ini: *${formatYen(fam.treasury)}*\nDibutuhkan: *${formatYen(house.next.cost)}*\n\n_Patungan setor dulu pakai \`${pfx}keluarga kas <nominal>\`!_`
            )
          );
        }

        fam.treasury -= house.next.cost;
        fam.houseLevel = house.next.level;
        saveFamily(fam);

        return m.reply(
          `『 🏡 *UPGRADE RUMAH BERHASIL!* 』\n\n` +
          `> 🏠 *Sebelumnya:* ${house.emoji} ${house.name}\n` +
          `> ✨ *Sekarang:* *${house.next.emoji} ${house.next.name}*\n` +
          `> ⚡ *Efek Keluarga:* Cooldown \`.tidur\` turun jadi *${house.next.sleepCooldownMin} menit* untuk seluruh anggota keluarga!\n` +
          `> 🏦 *Sisa Kas Keluarga:* ${formatYen(fam.treasury)}`
        );
      }

      // C. INFO DAFTAR TIER RUMAH (.rumah)
      if (sub === "rumah") {
        const curLv = ctx.primaryFamily?.houseLevel ?? 0;
        const curTreasury = ctx.primaryFamily?.treasury ?? 0;
        let body = `> 🏦 *Kas Keluarga:* ${formatYen(curTreasury)}\n\n*♯ Daftar Tingkatan Rumah*\n`;
        for (const h of HOUSE_TIERS) {
          const mark = curLv === h.level ? "📍" : curLv > h.level ? "✅" : "🔒";
          body += `> ${mark} ${h.emoji} *${h.name}* — ${h.cost ? formatYen(h.cost) : "Gratis"}\n`;
          body += `> Cooldown .tidur: *${h.sleepCooldownMin} menit* • _${h.desc}_\n`;
        }
        const buttons = [];
        if (ctx.marriage && getHouseInfo(curLv).next) {
          buttons.push({ name: "quick_reply", displayText: "🏡 Upgrade Rumah", id: `${pfx}keluarga upgrade` });
        }
        if (ctx.primaryFamily) {
          buttons.push({ name: "quick_reply", displayText: "🏦 Setor Kas ¥5.000", id: `${pfx}keluarga kas 5000` });
        }
        buttons.push({ name: "quick_reply", displayText: "👪 Kartu Keluarga", id: `${pfx}keluarga` });

        return await sendButton(
          sock,
          m.from,
          "🏡 *KATALOG RUMAH KELUARGA*",
          body.trim(),
          `Setor kas bersama pakai ${pfx}keluarga kas <nominal>`,
          buttons,
          { quoted: m }
        );
      }

      // D. ADOPSI ANAK (.adopsi @user / .keluarga adopsi @user)
      if (["adopsi", "adopt"].includes(sub)) {
        if (!m.isGroup) return m.reply(res.group);
        const marriage = ctx.marriage;
        if (!marriage) {
          return m.reply(`_Kamu harus menikah terlebih dahulu sebelum bisa mengadopsi anak! Ketik *${pfx}nikah @user*._`);
        }
        if (marriage.children.length >= MAX_CHILDREN) {
          return m.reply(res.warn(`Jumlah anak di keluargamu sudah maksimal (*${MAX_CHILDREN} anak*).`));
        }

        const targetJid = resolveSingleTarget(m, subArgs);
        if (!targetJid) {
          return m.reply(
            res.format(
              pfx,
              "adopsi <@user>",
              "@user",
              `Bisa juga reply pesan target. Biaya administrasi adopsi *${formatYen(ADOPTION_COST)}*.`,
              "Adopsi pemain RPG lain sebagai anak di keluargamu"
            )
          );
        }

        if (normJid(targetJid) === normJid(m.sender) || normJid(targetJid) === normJid(ctx.spouseJid)) {
          return m.reply(res.warn("Tidak bisa mengadopsi diri sendiri atau pasanganmu!"));
        }

        const targetUser = await UserRPG.findByAnyJid(targetJid);
        if (!targetUser) {
          return m.reply(res.warn(`@${normJid(targetJid)} belum terdaftar di RPG.`), { mentions: [targetJid] });
        }

        if (getChildFamilyByJid(targetUser.noWa)) {
          return m.reply(res.warn(`@${normJid(targetUser.noWa)} sudah menjadi anak di sebuah keluarga!`), {
            mentions: [targetUser.noWa],
          });
        }
        if (getMarriageByJid(targetUser.noWa)) {
          return m.reply(res.warn(`@${normJid(targetUser.noWa)} sudah berkeluarga sendiri!`), {
            mentions: [targetUser.noWa],
          });
        }
        if (user.yen < ADOPTION_COST) {
          return m.reply(res.warn(`Dompetmu kurang untuk biaya adopsi (*${formatYen(ADOPTION_COST)}*).`));
        }

        if (!sock.adoptSession) sock.adoptSession = {};
        const sessionId = Date.now();
        sock.adoptSession[targetUser.noWa] = {
          sessionId,
          familyId: marriage.id,
          parentNoWa: user.noWa,
          targetNoWa: targetUser.noWa,
          expired: Date.now() + 60000,
          isDone: false,
        };

        const parentName = m.pushName && m.pushName !== "Unknown" ? m.pushName : getContactDisplayName(user.noWa);
        const spouseName = getContactDisplayName(ctx.spouseJid);
        const targetName = getContactDisplayName(targetUser.noWa);
        const house = getHouseInfo(marriage.houseLevel);

        const body =
          `Keluarga *${parentName} & ${spouseName}* ingin mengadopsi *${targetName}* sebagai anak!\n\n` +
          `> 🏡 *Rumah Keluarga:* ${house.emoji} ${house.name} (Cooldown .tidur ${house.sleepCooldownMin} menit)\n` +
          `> 💸 *Benefit:* Bonus gaji .kerja +5%, transfer/jajan bebas pajak (0%)\n\n` +
          `_Hanya *${targetName}* yang bisa menjawab dalam 60 detik!_`;

        await sendButton(
          sock,
          m.from,
          "👶 *TAWARAN ADOPSI KELUARGA*",
          body,
          "Target: Klik tombol di bawah atau ketik terima / tolak",
          [
            { name: "quick_reply", displayText: "👶 Terima Adopsi", id: "fam_adopt_yes" },
            { name: "quick_reply", displayText: "🙅 Tolak", id: "fam_adopt_no" },
          ],
          { quoted: m }
        );

        setTimeout(() => {
          const s = sock.adoptSession?.[targetUser.noWa];
          if (s && s.sessionId === sessionId && !s.isDone) delete sock.adoptSession[targetUser.noWa];
        }, 61000);
        return;
      }

      // E. UANG JAJAN BEBAS PAJAK (.jajan @user <nominal>)
      if (sub === "jajan") {
        const targetJid = resolveSingleTarget(m, subArgs);
        const amountRaw = parseAmountArg(subArgs, targetJid);
        if (!targetJid || !amountRaw) {
          return m.reply(
            res.format(
              pfx,
              "jajan <@user> <nominal>",
              ["@user 2000", "@user 5000"],
              "Berikan uang jajan bebas pajak (0%) ke anak atau anggota keluargamu."
            )
          );
        }

        const receiver = await UserRPG.findByAnyJid(targetJid);
        if (!receiver) return m.reply(res.warn(`@${normJid(targetJid)} belum terdaftar di RPG.`), { mentions: [targetJid] });
        if (!areSameFamily(user.noWa, receiver.noWa)) {
          return m.reply(res.warn(`@${normJid(receiver.noWa)} bukan anggota keluargamu! Gunakan \`${pfx}tf\` untuk pemain luar keluarga.`), {
            mentions: [receiver.noWa],
          });
        }

        const amount = amountRaw === "all" ? user.yen : amountRaw;
        if (!Number.isFinite(amount) || amount < 100) return m.reply(res.warn("Minimal uang jajan adalah *¥100*."));
        if (user.yen < amount) return m.reply(res.warn(`Dompetmu tidak cukup! Dompet: *${formatYen(user.yen)}*`));

        user.yen -= amount;
        receiver.yen += amount;
        await user.save();
        await receiver.save();

        return m.reply(
          `『 🍬 *UANG JAJAN KELUARGA* 』\n\n` +
          `> 💝 *Dari:* @${normJid(user.noWa)}\n` +
          `> 🎒 *Untuk:* @${normJid(receiver.noWa)}\n` +
          `> 💵 *Nominal:* *${formatYen(amount)}* _(Bebas Pajak 0%!)_\n` +
          `> 👛 *Sisa Dompetmu:* ${formatYen(user.yen)}`,
          { mentions: [user.noWa, receiver.noWa] }
        );
      }

      // F. KELUAR / LEPAS ANAK (.keluarga keluar / .keluarga lepas @anak)
      if (["keluar", "mandiri", "leave"].includes(sub)) {
        if (!ctx.parentFamily) return m.reply("_Kamu bukan anak adopsi dari keluarga mana pun._");
        removeChild(m.sender);
        return m.reply(`🚪 Kamu resmi mandiri dan keluar dari keluarga orang tua angkatmu.`);
      }

      if (["lepas", "kickanak", "unadopt"].includes(sub)) {
        if (!ctx.marriage) return m.reply("_Kamu belum berkeluarga._");
        const targetJid = resolveSingleTarget(m, subArgs);
        if (!targetJid) {
          return m.reply(res.format(pfx, "keluarga lepas <@anak>", "@user", "Melepas anak adopsi agar mandiri."));
        }
        const matched = ctx.marriage.children.find((c) => normJid(c.childJid) === normJid(targetJid));
        if (!matched) return m.reply(res.warn("Target tersebut bukan anak di keluargamu."));
        removeChild(matched.childJid);
        return m.reply(`🚪 @${normJid(matched.childJid)} telah dilepas secara baik-baik dari Kartu Keluarga.`, {
          mentions: [matched.childJid],
        });
      }

      // G. OVERVIEW KARTU KELUARGA (.keluarga)
      if (!ctx.primaryFamily) {
        const body =
          `Kamu saat ini berstatus *Lajang / Mandiri*.\n\n` +
          `*Apa saja yang bisa dilakukan di Sistem Keluarga?*\n` +
          `> 💍 Menikah dengan pemain lain (\`${pfx}nikah @user\`)\n` +
          `> 💕 Kencan interaktif untuk buff gaji .kerja hingga +22%\n` +
          `> 🏡 Patungan Kas Keluarga & upgrade rumah (cooldown .tidur hingga 20 menit!)\n` +
          `> 👶 Adopsi anak di grup & kirim uang jajan 0% pajak`;

        return await sendButton(
          sock,
          m.from,
          "👪 *KARTU KELUARGA RPG*",
          body,
          `Mulai dengan ${pfx}nikah @user di grup!`,
          [{ name: "quick_reply", displayText: "🏡 Lihat Katalog Rumah", id: `${pfx}rumah` }],
          { quoted: m }
        );
      }

      const fam = ctx.primaryFamily;
      const isParent = Boolean(ctx.marriage && ctx.marriage.id === fam.id);
      const aff = getAffectionInfo(fam.affection);
      const house = getHouseInfo(fam.houseLevel);

      let body =
        `> 📅 *Resmi Menikah:* ${formatDateId(fam.marriedAt)}\n` +
        `> 💑 *Pasangan:* ${getContactDisplayName(fam.partnerA)} ❤️ ${getContactDisplayName(fam.partnerB)}\n` +
        `> 💕 *Kemesraan:* Lv.${aff.level} *${aff.title}* (${aff.xp}${aff.next ? `/${aff.next.minXp}` : " MAX"} XP)\n` +
        `> 💼 *Buff Gaji .kerja:* *+${isParent ? aff.workBonusPct : 5}%*\n` +
        `> 🏡 *Tempat Tinggal:* ${house.emoji} *${house.name}* (Cooldown .tidur ${house.sleepCooldownMin} menit)\n` +
        `> 🏦 *Kas Keluarga:* *${formatYen(fam.treasury)}*${house.next ? ` (Target ${house.next.name}: ${formatYen(house.next.cost)})` : " (Rumah Max!)"}\n`;

      body += `\n*♯ Silsilah Anak (${fam.children.length}/${MAX_CHILDREN})*\n`;
      if (fam.children.length) {
        fam.children.forEach((c, idx) => {
          body += `> ${idx + 1}. 👶 ${getContactDisplayName(c.childJid)}\n`;
        });
      } else {
        body += `> _Belum ada anak adopsi. Gunakan \`${pfx}adopsi @user\` di grup._\n`;
      }

      const buttons = [];
      if (isParent) {
        buttons.push({ name: "quick_reply", displayText: "💕 Kencan", id: `${pfx}kencan` });
      }
      buttons.push({
        name: "single_select",
        displayText: "🏦 Setor Kas Keluarga",
        sections: [
          {
            title: "Pilih Nominal Setoran",
            rows: [
              { title: "Setor ¥2.500", description: "Patungan ringan ke kas bersama", id: `${pfx}keluarga kas 2500` },
              { title: "Setor ¥10.000", description: "Patungan sedang ke kas bersama", id: `${pfx}keluarga kas 10000` },
              { title: "Setor ¥25.000", description: "Patungan besar ke kas bersama", id: `${pfx}keluarga kas 25000` },
              { title: "Setor Semua Dompet", description: `Setor seluruh saldo dompet (${formatYen(user.yen)})`, id: `${pfx}keluarga kas all` },
            ],
          },
        ],
      });
      if (isParent && house.next) {
        buttons.push({ name: "quick_reply", displayText: `🏡 Upgrade Rumah`, id: `${pfx}keluarga upgrade` });
      } else {
        buttons.push({ name: "quick_reply", displayText: "🏡 Katalog Rumah", id: `${pfx}rumah` });
      }
      if (!isParent) {
        buttons.push({ name: "quick_reply", displayText: "🚪 Mandiri / Keluar", id: `${pfx}keluarga keluar` });
      }

      return await sendButton(
        sock,
        m.from,
        "👪 *KARTU KELUARGA*",
        body.trim(),
        `Perintah lain: ${pfx}adopsi @user | ${pfx}jajan @user <nominal>`,
        buttons,
        { quoted: m }
      );
    } catch (err) {
      console.error("[RPG_KELUARGA_ERR]", err);
      return m.reply(res.error("Gagal memuat sistem keluarga."));
    }
  },

  async after(m, { sock }) {
    const adoptSession = sock.adoptSession?.[m.sender];
    if (!adoptSession || adoptSession.isDone) return;

    if (Date.now() > adoptSession.expired) {
      delete sock.adoptSession[m.sender];
      return;
    }

    const raw = (m.text || m.body || "").toLowerCase().trim();
    if (["fam_adopt_no", "tolak", "no", "tidak"].includes(raw) || raw.includes("tolak")) {
      adoptSession.isDone = true;
      delete sock.adoptSession[m.sender];
      return m.reply(`🙅 @${normJid(adoptSession.targetNoWa)} memilih tetap hidup mandiri dan menolak tawaran adopsi.`, {
        mentions: [adoptSession.targetNoWa],
      });
    }

    if (["fam_adopt_yes", "terima", "yes", "ya", "mau"].includes(raw) || raw.includes("terima adopsi")) {
      adoptSession.isDone = true;
      delete sock.adoptSession[m.sender];

      const parent = await UserRPG.findOne({ noWa: adoptSession.parentNoWa });
      const marriage = getMarriageByJid(adoptSession.parentNoWa);
      if (!parent || !marriage || marriage.id !== adoptSession.familyId) return;
      if (marriage.children.length >= MAX_CHILDREN) return m.reply(res.warn("Kuota anak di keluarga tersebut sudah penuh."));
      if (getChildFamilyByJid(adoptSession.targetNoWa) || getMarriageByJid(adoptSession.targetNoWa)) {
        return m.reply(res.warn("Kamu sudah tergabung di keluarga lain!"));
      }
      if (parent.yen < ADOPTION_COST) {
        return m.reply(res.warn(`Saldo orang tua kurang dari ${formatYen(ADOPTION_COST)}! Proses adopsi dibatalkan.`));
      }

      parent.yen -= ADOPTION_COST;
      await parent.save();
      adoptChild(marriage.id, adoptSession.targetNoWa);

      return m.reply(
        `『 👶 *ADOPSI RESMI!* 』\n\n` +
        `🎉 @${normJid(adoptSession.targetNoWa)} resmi menjadi anak dari keluarga @${normJid(marriage.partnerA)} & @${normJid(marriage.partnerB)}!\n\n` +
        `> ✨ *Benefit Aktif:* Bonus gaji .kerja +5%, cooldown .tidur ikut rumah keluarga, dan uang jajan bebas pajak (0%)!`,
        { mentions: [adoptSession.targetNoWa, marriage.partnerA, marriage.partnerB] }
      );
    }
  },
};

export default [nikah, kencan, keluarga];

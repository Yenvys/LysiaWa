import UserRPG, { getContactDisplayName, parseAmountArg, resolveSingleTarget } from "../../src/rpg/schema.js";
import { formatYen } from "../../src/rpg/core.js";
import {
  ADOPTION_COST,
  HOUSE_TIERS,
  MAX_CHILDREN,
  adoptChild,
  areSameFamily,
  getAffectionInfo,
  getChildFamilyByJid,
  getFamilyContext,
  getHouseInfo,
  getMarriageByJid,
  removeChild,
  saveFamily,
} from "../../src/rpg/family.js";
import { sendButton } from "../../src/button.js";
import { res } from "../../src/response.js";
import { normJid } from "../../src/utils.js";

function formatDateId(ts) {
  if (!ts) return "-";
  return new Date(ts).toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" });
}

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
        if (receiver.noWa === user.noWa) return m.reply(res.warn("Kamu tidak bisa memberi jajan ke dirimu sendiri."));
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

export default keluarga;

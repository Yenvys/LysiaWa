import UserRPG, { parseAmountArg, resolveSingleTarget } from "../../src/rpg/schema.js";
import { formatYen } from "../../src/rpg/core.js";
import { areSameFamily } from "../../src/rpg/family.js";
import { res } from "../../src/response.js";
import { normJid } from "../../src/utils.js";

const TRANSFER_MIN = 100;
const TRANSFER_FEE_RATE = 0.03; // 3% biaya admin

const transfer = {
  cmd: ["tf", "transfer", "pay"],
  category: "rpg",
  desc: "Transfer Yen ke pemain RPG lain (pajak admin 3%)",
  exec: async (m, { args, command }) => {
    try {
      const pfx = m.prefix ?? ".";
      const sender = await UserRPG.findOne({ noWa: m.sender });
      if (!sender) return m.reply(`_Kamu belum terdaftar! Ketik *${pfx}daftar* terlebih dahulu._`);

      const targetJid = resolveSingleTarget(m, args);
      const amountRaw = parseAmountArg(args, targetJid);

      if (!targetJid || !amountRaw) {
        return m.reply(
          res.format(
            pfx,
            `${command} <@user> <nominal>`,
            ["@user 5000", "@user all"],
            `Bisa juga reply pesan target lalu ketik \`${pfx}${command} 5000\`. Minimal ${formatYen(TRANSFER_MIN)}, biaya admin 3%.`,
            "Transfer Yen ke pemain RPG lain"
          )
        );
      }

      if (normJid(targetJid) === normJid(m.sender)) {
        return m.reply(res.warn("Kamu tidak bisa transfer ke dirimu sendiri."));
      }

      const receiver = await UserRPG.findByAnyJid(targetJid);
      if (!receiver) {
        return m.reply(res.warn(`Target @${normJid(targetJid)} belum terdaftar di RPG. Minta mereka ketik *${pfx}daftar* dulu.`), {
          mentions: [targetJid],
        });
      }

      const amount = amountRaw === "all" ? sender.yen : amountRaw;
      if (!Number.isFinite(amount) || amount < TRANSFER_MIN) {
        return m.reply(res.warn(`Minimal nominal transfer adalah *${formatYen(TRANSFER_MIN)}*.`));
      }
      if (sender.yen < amount) {
        return m.reply(res.warn(`Saldo dompetmu kurang!\nDompet: *${formatYen(sender.yen)}*\nDibutuhkan: *${formatYen(amount)}*`));
      }

      const sameFam = areSameFamily(sender.noWa, receiver.noWa);
      const fee = sameFam ? 0 : Math.max(10, Math.floor(amount * TRANSFER_FEE_RATE));
      const netReceived = amount - fee;
      if (netReceived <= 0) {
        return m.reply(res.warn(`Nominal terlalu kecil setelah potongan biaya admin.`));
      }

      sender.yen -= amount;
      receiver.yen += netReceived;
      await sender.save();
      await receiver.save();

      const feeLabel = sameFam ? `${formatYen(0)} _(Bebas Pajak Keluarga!)_` : formatYen(fee);
      const teks =
        `『 💸 *TRANSFER BERHASIL* 』\n\n` +
        `> 📤 *Pengirim:* @${normJid(sender.noWa)}\n` +
        `> 📥 *Penerima:* @${normJid(receiver.noWa)}\n` +
        `> 💵 *Nominal:* ${formatYen(amount)}\n` +
        `> 🧾 *Biaya Admin${sameFam ? "" : " (3%)"}:* ${feeLabel}\n` +
        `> ✅ *Diterima:* *${formatYen(netReceived)}*\n` +
        `───────────────────\n` +
        `> 👛 *Sisa Dompetmu:* ${formatYen(sender.yen)}`;

      return m.reply(teks, { mentions: [sender.noWa, receiver.noWa] });
    } catch (err) {
      console.error("[RPG_TF_ERR]", err);
      return m.reply(res.error("Gagal memproses transfer."));
    }
  },
};

export default transfer;

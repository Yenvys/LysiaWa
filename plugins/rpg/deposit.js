import UserRPG, { parseAmountArg } from "../../src/rpg/schema.js";
import { formatYen } from "../../src/rpg/core.js";
import { res } from "../../src/response.js";

const bank = {
  cmd: ["deposit", "dp", "withdraw", "wd", "tarik", "nabung"],
  category: "rpg",
  desc: "Kelola tabungan dan transaksi bank",
  exec: async (m, { command, args }) => {
    try {
      const user = await UserRPG.findOne({ noWa: m.sender });
      if (!user) return m.reply(`_Anda belum terdaftar. Silakan ketik ${m.prefix ?? "."}daftar terlebih dahulu._`);

      const action = command.toLowerCase();
      const amount = parseAmountArg(args);
      if (!args[0]) {
        const isWd = ["wd", "tarik", "withdraw"].includes(action);
        return m.reply(
          res.format(
            m.prefix,
            `${action} <nominal | all>`,
            ["1000", "all"],
            isWd
              ? "Tarik saldo tabungan Bank ke dompetmu."
              : "Simpan Yen dari dompet ke Bank agar aman dari rob.",
            isWd ? "Tarik Saldo Bank RPG" : "Simpan Yen ke Bank RPG"
          )
        );
      }

      if (action === "deposit" || action === "nabung" || action === "dp") {
        const totalDepo = amount === "all" ? user.yen : amount;
        if (!totalDepo) return m.reply("_Nominal yang Anda masukkan tidak valid._");
        if (user.yen < totalDepo) return m.reply("_Saldo dompet Anda tidak mencukupi untuk melakukan deposit._");

        user.yen -= totalDepo;
        user.bank += totalDepo;
        await user.save();
        return m.reply(`*DEPOSIT BERHASIL*\n\nJumlah simpanan: ${formatYen(totalDepo)}\nSisa di dompet: ${formatYen(user.yen)}`);
      }

      if (action === "wd" || action === "tarik" || action === "withdraw") {
        const totalWD = amount === "all" ? user.bank : amount;
        if (!totalWD) return m.reply("_Nominal yang Anda masukkan tidak valid._");
        if (user.bank < totalWD) return m.reply("_Saldo tabungan di bank Anda tidak mencukupi untuk melakukan penarikan._");

        user.bank -= totalWD;
        user.yen += totalWD;
        await user.save();
        return m.reply(`*PENARIKAN BERHASIL*\n\nJumlah penarikan: ${formatYen(totalWD)}\nTotal di dompet: ${formatYen(user.yen)}`);
      }
    } catch (err) {
      console.error(err);
      return m.reply("Terjadi kesalahan pada server transaksi.");
    }
  },
};

export default bank;

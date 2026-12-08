import UserRPG from "../../src/rpg/schema.js";
import { formatYen } from "../../src/rpg/core.js";
import {
  BUSINESSES,
  MAX_BUSINESS_LEVEL,
  MAX_COLLECT_HOURS,
  STOCK_DEFS,
  getBusinessRate,
  getBusinessTotalInvested,
  getBusinessUpgradeCost,
  getPendingBusinessIncome,
  getPortfolioSummary,
  getStockMarket,
} from "../../src/rpg/marketData.js";
import { res } from "../../src/response.js";

function formatDurationShort(ms) {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  if (h > 0) return `${h} jam ${m} menit`;
  if (m > 0) return `${m} menit`;
  return `${totalSec} detik`;
}

// ==========================================
// 1. BISNIS (PASSIVE INCOME)
// ==========================================
const bisnis = {
  cmd: ["bisnis", "usaha", "collect"],
  category: "rpg",
  desc: "Bangun usaha, upgrade level, dan klaim omzet pasif tiap jam",
  exec: async (m, { args, command }) => {
    try {
      const pfx = m.prefix ?? ".";
      const user = await UserRPG.findOne({ noWa: m.sender });
      if (!user) return m.reply(`_Kamu belum terdaftar! Ketik *${pfx}daftar* terlebih dahulu._`);

      const invoked = (command || "").toLowerCase();
      const sub = invoked === "collect" ? "klaim" : (args[0] || "").toLowerCase();
      const arg1 = invoked === "collect" ? "" : (args[1] || "").toLowerCase();

      const hasBiz = Boolean(user.business?.id && BUSINESSES[user.business.id]);

      // Klaim omzet (.bisnis klaim / .collect)
      if (["klaim", "claim", "collect", "panen", "omzet"].includes(sub)) {
        if (!hasBiz) {
          return m.reply(`_Kamu belum punya bisnis! Ketik *${pfx}bisnis* untuk lihat daftar usaha._`);
        }
        const def = BUSINESSES[user.business.id];
        const pending = getPendingBusinessIncome(user.business);
        if (pending.amount < 10) {
          return m.reply(
            `⏳ *${def.emoji} ${def.name} (Lv.${user.business.level})*\nOmzet belum cukup untuk dicairkan (baru berjalan ${formatDurationShort(pending.elapsedMs)}). Tunggu sebentar lagi!`
          );
        }

        user.yen += pending.amount;
        user.business.lastCollect = Date.now();
        await user.save();

        return m.reply(
          `『 💰 *OMZET BISNIS CAIR* 』\n\n` +
          `> ${def.emoji} *Usaha:* ${def.name} (Lv.${user.business.level})\n` +
          `> ⏱️ *Durasi:* ${formatDurationShort(pending.elapsedMs)}${pending.capped ? ` _(Maks ${MAX_COLLECT_HOURS} jam)_` : ""}\n` +
          `> 💵 *Omzet Masuk:* +${formatYen(pending.amount)}\n` +
          `> 👛 *Dompet Sekarang:* ${formatYen(user.yen)}`
        );
      }

      // Buka bisnis baru (.bisnis buka <id>)
      if (["buka", "beli", "buy", "open", "start"].includes(sub)) {
        if (hasBiz) {
          const cur = BUSINESSES[user.business.id];
          return m.reply(
            res.warn(`Kamu sudah memiliki *${cur.emoji} ${cur.name}*. Gunakan \`${pfx}bisnis upgrade\` atau \`${pfx}bisnis jual\` dulu jika ingin pindah usaha.`)
          );
        }
        const def = BUSINESSES[arg1];
        if (!def) {
          return m.reply(
            res.format(pfx, "bisnis buka <id>", Object.keys(BUSINESSES).map((id) => `buka ${id}`), "Pilih ID usaha dari daftar bisnis.")
          );
        }
        if (user.level < def.reqLevel) {
          return m.reply(res.warn(`Level kamu belum cukup (Lv.${user.level}). *${def.name}* butuh minimal *Lv.${def.reqLevel}*.`));
        }
        if (user.yen < def.cost) {
          return m.reply(
            res.warn(`Saldo dompet kurang untuk membuka *${def.name}*!\nModal: *${formatYen(def.cost)}*\nDompet: *${formatYen(user.yen)}*\n_(Jika uang di bank, tarik dulu pakai \`${pfx}wd\`)_`)
          );
        }

        user.yen -= def.cost;
        user.business = { id: def.id, level: 1, lastCollect: Date.now() };
        await user.save();

        return m.reply(
          `『 🎉 *GRAND OPENING BISNIS!* 』\n\n` +
          `> ${def.emoji} *Usaha:* ${def.name} (Lv.1)\n` +
          `> 💸 *Modal:* ${formatYen(def.cost)}\n` +
          `> 📈 *Omzet:* ${formatYen(def.incomePerHour)} / jam\n` +
          `> 👛 *Sisa Dompet:* ${formatYen(user.yen)}\n\n` +
          `_Omzet otomatis jalan tiap jam (maks tampung ${MAX_COLLECT_HOURS} jam). Cairkan kapan saja dengan *${pfx}collect*!_`
        );
      }

      // Upgrade bisnis (.bisnis upgrade)
      if (["upgrade", "up", "levelup"].includes(sub)) {
        if (!hasBiz) return m.reply(`_Kamu belum punya bisnis! Ketik *${pfx}bisnis* untuk mulai._`);
        const def = BUSINESSES[user.business.id];
        const curLv = Number(user.business.level) || 1;
        if (curLv >= MAX_BUSINESS_LEVEL) {
          return m.reply(`🏆 *${def.emoji} ${def.name}* sudah mencapai level maksimal (*Lv.${MAX_BUSINESS_LEVEL}*)!`);
        }

        const cost = getBusinessUpgradeCost(def.id, curLv);
        if (user.yen < cost) {
          return m.reply(
            res.warn(`Biaya upgrade ke *Lv.${curLv + 1}* adalah *${formatYen(cost)}*, sedangkan dompetmu *${formatYen(user.yen)}*.`)
          );
        }

        // Cairkan otomatis omzet lama sebelum naik level
        const pending = getPendingBusinessIncome(user.business);
        user.yen = user.yen - cost + pending.amount;
        user.business.level = curLv + 1;
        user.business.lastCollect = Date.now();
        await user.save();

        const newRate = getBusinessRate(def.id, user.business.level);
        return m.reply(
          `『 🚀 *UPGRADE BISNIS BERHASIL!* 』\n\n` +
          `> ${def.emoji} *Usaha:* ${def.name}\n` +
          `> 🆙 *Level:* Lv.${curLv} ➔ *Lv.${user.business.level}*\n` +
          `> 📈 *Omzet Baru:* *${formatYen(newRate)} / jam*\n` +
          `> 💸 *Biaya Upgrade:* -${formatYen(cost)}\n` +
          (pending.amount > 0 ? `> 💰 *Omzet Sebelumnya Cair:* +${formatYen(pending.amount)}\n` : "") +
          `> 👛 *Sisa Dompet:* ${formatYen(user.yen)}`
        );
      }

      // Jual bisnis (.bisnis jual)
      if (["jual", "sell", "tutup"].includes(sub)) {
        if (!hasBiz) return m.reply(`_Kamu tidak memiliki bisnis untuk dijual._`);
        const def = BUSINESSES[user.business.id];
        const curLv = Number(user.business.level) || 1;
        const pending = getPendingBusinessIncome(user.business);
        const refund = Math.round(getBusinessTotalInvested(def.id, curLv) * 0.6);

        user.yen += refund + pending.amount;
        user.business = {};
        await user.save();

        return m.reply(
          `『 🏷️ *BISNIS DIJUAL* 』\n\n` +
          `Kamu menjual *${def.emoji} ${def.name} (Lv.${curLv})*.\n` +
          `> 💵 *Refund Aset (60%):* +${formatYen(refund)}\n` +
          (pending.amount > 0 ? `> 💰 *Sisa Omzet Cair:* +${formatYen(pending.amount)}\n` : "") +
          `> 👛 *Dompet Sekarang:* ${formatYen(user.yen)}`
        );
      }

      // Overview status bisnis + daftar usaha
      let teks = `『 🏢 *PUSAT BISNIS & USAHA* 』\n\n`;
      if (hasBiz) {
        const def = BUSINESSES[user.business.id];
        const curLv = Number(user.business.level) || 1;
        const pending = getPendingBusinessIncome(user.business);
        const upCost = getBusinessUpgradeCost(def.id, curLv);

        teks += `*♯ Bisnismu Saat Ini*\n`;
        teks += `> ${def.emoji} *Nama:* ${def.name} (Lv.${curLv}/${MAX_BUSINESS_LEVEL})\n`;
        teks += `> 📈 *Omzet:* ${formatYen(pending.ratePerHour)} / jam\n`;
        teks += `> 💰 *Siap Klaim:* *${formatYen(pending.amount)}* (${formatDurationShort(pending.elapsedMs)}${pending.capped ? " — PENUH!" : ""})\n`;
        teks += upCost
          ? `> ⬆️ *Upgrade Lv.${curLv + 1}:* ${formatYen(upCost)}\n`
          : `> 🏆 *Status:* Level Maksimal\n`;
        teks += `\n*Perintah Cepat:*\n> • \`${pfx}collect\` — Cairkan omzet\n> • \`${pfx}bisnis upgrade\` — Naikkan level\n> • \`${pfx}bisnis jual\` — Jual usaha (refund 60%)\n\n`;
      } else {
        teks += `_Kamu belum memiliki bisnis aktif._\n\n`;
      }

      teks += `*♯ Daftar Peluang Usaha*\n`;
      for (const def of Object.values(BUSINESSES)) {
        const lock = user.level >= def.reqLevel ? "✅" : "🔒";
        teks += `> ${lock} ${def.emoji} *${def.name}* (\`${def.id}\`)\n`;
        teks += `>    Min Lv.${def.reqLevel} • Modal ${formatYen(def.cost)} • ${formatYen(def.incomePerHour)}/jam\n`;
      }
      if (!hasBiz) {
        teks += `\n_Mulai usaha: \`${pfx}bisnis buka <id>\` (contoh: \`${pfx}bisnis buka angkringan\`)_`;
      }

      return m.reply(teks.trim());
    } catch (err) {
      console.error("[RPG_BISNIS_ERR]", err);
      return m.reply(res.error("Gagal memproses sistem bisnis."));
    }
  },
};

// ==========================================
// 2. SAHAM (PASAR DINAMIS)
// ==========================================
const saham = {
  cmd: ["saham", "invest", "porto"],
  category: "rpg",
  desc: "Beli & jual saham emiten lokal dengan harga dinamis tiap 15 menit",
  exec: async (m, { args, command }) => {
    try {
      const pfx = m.prefix ?? ".";
      const user = await UserRPG.findOne({ noWa: m.sender });
      if (!user) return m.reply(`_Kamu belum terdaftar! Ketik *${pfx}daftar* terlebih dahulu._`);

      const { stocks: market, nextUpdateInMs } = getStockMarket();
      const invoked = (command || "").toLowerCase();
      const sub = invoked === "porto" ? "porto" : (args[0] || "").toLowerCase();

      // Beli saham (.saham beli <KODE> <jumlah|all>)
      if (["beli", "buy"].includes(sub)) {
        const symbol = (args[1] || "").toUpperCase();
        const qtyRaw = (args[2] || "").toLowerCase();
        const stock = market[symbol];

        if (!stock || !qtyRaw) {
          return m.reply(
            res.format(
              pfx,
              "saham beli <KODE> <jumlah>",
              ["beli KULI 5", "beli LYSA all"],
              `Kode tersedia: ${Object.keys(STOCK_DEFS).join(", ")}.`
            )
          );
        }

        const qty = qtyRaw === "all" ? Math.floor(user.yen / stock.price) : parseInt(qtyRaw, 10);
        if (!Number.isFinite(qty) || qty <= 0) {
          return m.reply(res.warn(qtyRaw === "all" ? `Dompetmu tidak cukup untuk membeli 1 lembar *${symbol}* (${formatYen(stock.price)}).` : "Jumlah pembelian tidak valid."));
        }

        const totalCost = qty * stock.price;
        if (user.yen < totalCost) {
          return m.reply(
            res.warn(`Saldo dompet tidak cukup!\nTotal beli ${qty}x *${symbol}*: *${formatYen(totalCost)}*\nDompetmu: *${formatYen(user.yen)}*`)
          );
        }

        const prev = user.stocks[symbol] || { qty: 0, avgPrice: 0 };
        const newQty = (Number(prev.qty) || 0) + qty;
        const newAvg = (((Number(prev.qty) || 0) * (Number(prev.avgPrice) || 0)) + totalCost) / newQty;

        user.yen -= totalCost;
        user.stocks[symbol] = { qty: newQty, avgPrice: Math.round(newAvg) };
        await user.save();

        return m.reply(
          `『 📈 *PEMBELIAN SAHAM BERHASIL* 』\n\n` +
          `> 🏷️ *Emiten:* ${stock.symbol} (${stock.name})\n` +
          `> 📦 *Dibeli:* ${qty} lembar @ ${formatYen(stock.price)}\n` +
          `> 💸 *Total Bayar:* -${formatYen(totalCost)}\n` +
          `> 📊 *Total Kepemilikan:* ${newQty} lembar (Avg ${formatYen(Math.round(newAvg))})\n` +
          `> 👛 *Sisa Dompet:* ${formatYen(user.yen)}`
        );
      }

      // Jual saham (.saham jual <KODE> <jumlah|all>)
      if (["jual", "sell"].includes(sub)) {
        const symbol = (args[1] || "").toUpperCase();
        const qtyRaw = (args[2] || "").toLowerCase();
        const stock = market[symbol];

        if (!stock || !qtyRaw) {
          return m.reply(
            res.format(pfx, "saham jual <KODE> <jumlah>", ["jual KULI 5", "jual KULI all"], "Jual saham dari portofoliomu.")
          );
        }

        const holding = user.stocks[symbol];
        const owned = Math.floor(Number(holding?.qty) || 0);
        if (owned <= 0) {
          return m.reply(res.warn(`Kamu tidak memiliki saham *${symbol}* di portofolio.`));
        }

        const qty = qtyRaw === "all" ? owned : parseInt(qtyRaw, 10);
        if (!Number.isFinite(qty) || qty <= 0 || qty > owned) {
          return m.reply(res.warn(`Jumlah jual tidak valid. Kamu hanya punya *${owned} lembar ${symbol}*.`));
        }

        const proceeds = qty * stock.price;
        const costBasis = Math.round(qty * (Number(holding.avgPrice) || stock.price));
        const pnl = proceeds - costBasis;
        const pnlSign = pnl >= 0 ? "+" : "-";

        user.yen += proceeds;
        if (qty === owned) {
          delete user.stocks[symbol];
        } else {
          user.stocks[symbol] = { qty: owned - qty, avgPrice: holding.avgPrice };
        }
        await user.save();

        return m.reply(
          `『 💵 *PENJUALAN SAHAM BERHASIL* 』\n\n` +
          `> 🏷️ *Emiten:* ${stock.symbol} (${stock.name})\n` +
          `> 📦 *Dijual:* ${qty} lembar @ ${formatYen(stock.price)}\n` +
          `> 💰 *Hasil Jual:* +${formatYen(proceeds)}\n` +
          `> ${pnl >= 0 ? "🟢" : "🔴"} *Profit/Loss:* ${pnlSign}${formatYen(Math.abs(pnl))}\n` +
          `> 👛 *Dompet Sekarang:* ${formatYen(user.yen)}`
        );
      }

      // Portofolio detail (.saham porto / .porto)
      const porto = getPortfolioSummary(user.stocks, market);
      if (["porto", "portofolio", "portfolio", "cek"].includes(sub)) {
        if (!porto.holdings.length) {
          return m.reply(`📊 *PORTOFOLIO SAHAM*\n\n_Belum ada saham yang kamu miliki. Cek bursa di *${pfx}saham*!_`);
        }

        let teks = `『 📊 *PORTOFOLIO SAHAM* 』\n\n`;
        for (const h of porto.holdings) {
          const sign = h.pnl >= 0 ? "+" : "-";
          const dot = h.pnl > 0 ? "🟢" : h.pnl < 0 ? "🔴" : "⚪";
          teks += `> *${h.symbol}* — ${h.qty} lembar\n`;
          teks += `>   Avg ${formatYen(h.avgPrice)} ➔ Kini *${formatYen(h.currentPrice)}*\n`;
          teks += `>   Nilai: ${formatYen(h.value)} (${dot} ${sign}${formatYen(Math.abs(h.pnl))} / ${sign}${Math.abs(h.pnlPct).toFixed(1)}%)\n`;
        }
        const totalSign = porto.totalPnl >= 0 ? "+" : "-";
        teks += `───────────────────\n`;
        teks += `> 💼 *Total Nilai Saham:* *${formatYen(porto.totalValue)}*\n`;
        teks += `> ${porto.totalPnl >= 0 ? "🟢" : "🔴"} *Total P/L:* ${totalSign}${formatYen(Math.abs(porto.totalPnl))} (${totalSign}${Math.abs(porto.totalPnlPct).toFixed(1)}%)\n`;
        teks += `\n_Jual saham: \`${pfx}saham jual <KODE> <jumlah|all>\`_`;
        return m.reply(teks.trim());
      }

      // Papan bursa saham (.saham)
      let teks = `『 📈 *BURSA SAHAM LYSIA* 』\n> ⏱️ *Update harga berikutnya:* ${formatDurationShort(nextUpdateInMs)}\n> 👛 *Dompet:* ${formatYen(user.yen)}\n\n`;
      for (const s of Object.values(market)) {
        const icon = s.diff > 0 ? "📈" : s.diff < 0 ? "📉" : "➖";
        const sign = s.diff > 0 ? "+" : "";
        const owned = Number(user.stocks?.[s.symbol]?.qty) || 0;
        teks += `> ${icon} *${s.symbol}* — *${formatYen(s.price)}* (${sign}${s.pct.toFixed(1)}%)\n`;
        teks += `>    _${s.name}_ • ${s.sector}${owned > 0 ? ` • Punya: *${owned}*` : ""}\n`;
      }

      if (porto.totalValue > 0) {
        const sign = porto.totalPnl >= 0 ? "+" : "-";
        teks += `\n───────────────────\n> 💼 *Portofoliomu:* ${formatYen(porto.totalValue)} (${sign}${formatYen(Math.abs(porto.totalPnl))})`;
      }

      teks += `\n\n*Perintah:*\n> • \`${pfx}saham beli <KODE> <jumlah|all>\`\n> • \`${pfx}saham jual <KODE> <jumlah|all>\`\n> • \`${pfx}porto\` — Detail portofolio`;
      return m.reply(teks.trim());
    } catch (err) {
      console.error("[RPG_SAHAM_ERR]", err);
      return m.reply(res.error("Gagal memuat data bursa saham."));
    }
  },
};

export default [bisnis, saham];

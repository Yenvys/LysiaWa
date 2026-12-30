import UserRPG, { parseAmountArg } from "../../src/rpg/schema.js";
import { formatYen } from "../../src/rpg/core.js";
import { STOCK_DEFS, getPortfolioSummary, getStockMarket } from "../../src/rpg/marketData.js";
import { sendButton } from "../../src/button.js";
import { res } from "../../src/response.js";
import { formatDurationShort } from "../../src/rpg/core.js";

// ==========================================
// 2. SAHAM (PASAR DINAMIS + BERITA + BUTTON TRADING)
// ==========================================
const saham = {
  cmd: ["saham", "invest", "porto"],
  category: "rpg",
  desc: "Trading saham emiten lokal dengan berita pasar & harga dinamis tiap 15 menit",
  exec: async (m, { sock, args, command }) => {
    try {
      const pfx = m.prefix ?? ".";
      const user = await UserRPG.findOne({ noWa: m.sender });
      if (!user) return m.reply(`_Kamu belum terdaftar! Ketik *${pfx}daftar* terlebih dahulu._`);

      const { stocks: market, news, nextUpdateInMs } = getStockMarket();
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
              ["KULI 5", "LYSA all"],
              `KODE = singkatan saham di papan bursa (${Object.keys(STOCK_DEFS).join(", ")}).`,
              "Beli saham di Bursa Saham Lysia"
            )
          );
        }

        const qty = qtyRaw === "all" ? Math.floor(user.yen / stock.price) : parseAmountArg([qtyRaw]);
        if (!Number.isFinite(qty) || qty <= 0) {
          return m.reply(
            res.warn(
              qtyRaw === "all"
                ? `Dompetmu tidak cukup untuk membeli 1 lembar *${symbol}* (${formatYen(stock.price)}).`
                : "Jumlah pembelian tidak valid."
            )
          );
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
          `> 🏷️ *Kode:* \`${stock.symbol}\` — ${stock.name}\n` +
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
            res.format(
              pfx,
              "saham jual <KODE> <jumlah>",
              ["KULI 5", "KULI all"],
              `KODE = singkatan saham yang kamu miliki (${Object.keys(STOCK_DEFS).join(", ")}).`,
              "Jual saham dari portofolio"
            )
          );
        }

        const holding = user.stocks[symbol];
        const owned = Math.floor(Number(holding?.qty) || 0);
        if (owned <= 0) {
          return m.reply(res.warn(`Kamu tidak memiliki saham *${symbol}* di portofolio.`));
        }

        const qty = qtyRaw === "all" ? owned : parseAmountArg([qtyRaw]);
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
          `> 🏷️ *Kode:* \`${stock.symbol}\` — ${stock.name}\n` +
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
          return m.reply(`📊 *PORTOFOLIO SAHAM*\n\n_Belum ada saham yang kamu miliki. Buka bursa di *${pfx}saham* untuk mulai trading!_`);
        }

        let body = "";
        const sellRows = [];
        for (const h of porto.holdings) {
          const sign = h.pnl >= 0 ? "+" : "-";
          const dot = h.pnl > 0 ? "🟢" : h.pnl < 0 ? "🔴" : "⚪";
          body += `> *${h.symbol}* — ${h.qty} lembar\n`;
          body += `> Avg ${formatYen(h.avgPrice)} ➔ Kini *${formatYen(h.currentPrice)}*\n`;
          body += `> Nilai: ${formatYen(h.value)} (${dot} ${sign}${formatYen(Math.abs(h.pnl))} / ${sign}${Math.abs(h.pnlPct).toFixed(1)}%)\n\n`;
          sellRows.push({
            title: `Jual Semua ${h.symbol} (${h.qty} lembar)`,
            description: `Estimasi cair ${formatYen(h.value)} (${sign}${formatYen(Math.abs(h.pnl))})`,
            id: `${pfx}saham jual ${h.symbol} all`,
          });
        }
        const totalSign = porto.totalPnl >= 0 ? "+" : "-";
        body += `───────────────────\n`;
        body += `> 💼 *Total Nilai Saham:* *${formatYen(porto.totalValue)}*\n`;
        body += `> ${porto.totalPnl >= 0 ? "🟢" : "🔴"} *Total P/L:* ${totalSign}${formatYen(Math.abs(porto.totalPnl))} (${totalSign}${Math.abs(porto.totalPnlPct).toFixed(1)}%)`;

        return await sendButton(
          sock,
          m.from,
          "📊 *PORTOFOLIO SAHAM*",
          body.trim(),
          "Pilih saham untuk jual cepat atau kembali ke bursa",
          [
            { name: "single_select", displayText: "💵 Jual Saham Cepat", sections: [{ title: "Portofoliomu", rows: sellRows }] },
            { name: "quick_reply", displayText: "📈 Buka Bursa Saham", id: `${pfx}saham` },
          ],
          { quoted: m }
        );
      }

      // Papan bursa saham interaktif (.saham)
      let body =
        `> ⏱️ *Update harga berikutnya:* ${formatDurationShort(nextUpdateInMs)}\n` +
        `> 👛 *Dompet:* ${formatYen(user.yen)}\n`;

      if (news) {
        const badge = news.sentiment === "bull" ? "🟢 SINYAL NAIK" : "🔴 SINYAL TURUN";
        body += `\n*📰 Berita Pasar (${badge} • \`${news.symbol}\`)*\n`;
        body += `> ${news.headline}\n`;
        body += `> _${news.hint}_\n`;
      }

      body += `\n*♯ Daftar Emiten (Gunakan Kode untuk Beli/Jual)*\n`;
      const buyRows = [];
      for (const s of Object.values(market)) {
        const icon = s.diff > 0 ? "📈" : s.diff < 0 ? "📉" : "➖";
        const sign = s.diff > 0 ? "+" : "";
        const owned = Number(user.stocks?.[s.symbol]?.qty) || 0;
        body += `> ${icon} Kode *\`${s.symbol}\`* — *${formatYen(s.price)}* (${sign}${s.pct.toFixed(1)}%)\n`;
        body += `> _${s.name}_ • ${s.sector} (${s.riskLabel})${owned > 0 ? ` • Punya: *${owned}*` : ""}\n`;

        buyRows.push({
          title: `Beli 1x ${s.symbol} (${formatYen(s.price)})`,
          description: `${s.name} • Risiko ${s.riskLabel}`,
          id: `${pfx}saham beli ${s.symbol} 1`,
        });
        buyRows.push({
          title: `Beli 5x ${s.symbol} (${formatYen(s.price * 5)})`,
          description: `Borong 5 lembar ${s.symbol}`,
          id: `${pfx}saham beli ${s.symbol} 5`,
        });
      }

      if (porto.totalValue > 0) {
        const sign = porto.totalPnl >= 0 ? "+" : "-";
        body += `\n───────────────────\n> 💼 *Portofoliomu:* ${formatYen(porto.totalValue)} (${sign}${formatYen(Math.abs(porto.totalPnl))})`;
      }

      const buttons = [
        {
          name: "single_select",
          displayText: "🛒 Beli Saham Cepat",
          sections: [{ title: "Pilih Emiten & Jumlah", rows: buyRows }],
        },
      ];

      if (porto.holdings.length) {
        buttons.push({
          name: "single_select",
          displayText: "💵 Jual Saham",
          sections: [
            {
              title: "Saham yang Kamu Miliki",
              rows: porto.holdings.map((h) => ({
                title: `Jual Semua ${h.symbol} (${h.qty}x)`,
                description: `Harga ${formatYen(h.currentPrice)} | Total ${formatYen(h.value)}`,
                id: `${pfx}saham jual ${h.symbol} all`,
              })),
            },
          ],
        });
      }

      buttons.push({ name: "quick_reply", displayText: "📊 Cek Portofolio", id: `${pfx}porto` });
      buttons.push({ name: "quick_reply", displayText: "🔄 Refresh Bursa", id: `${pfx}saham` });

      return await sendButton(
        sock,
        m.from,
        "📈 *BURSA SAHAM LYSIA*",
        body.trim(),
        `Contoh manual: ${pfx}saham beli KULI 5 | ${pfx}saham jual KULI all`,
        buttons,
        { quoted: m }
      );
    } catch (err) {
      console.error("[RPG_SAHAM_ERR]", err);
      return m.reply(res.error("Gagal memuat data bursa saham."));
    }
  },
};

export default saham;

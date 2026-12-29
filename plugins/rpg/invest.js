import UserRPG, { parseAmountArg } from "../../src/rpg/schema.js";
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
  pickBusinessScenario,
} from "../../src/rpg/marketData.js";
import { sendButton } from "../../src/button.js";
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
// 1. BISNIS (INTERAKTIF DENGAN BUTTON & KEPUTUSAN OPERASIONAL)
// ==========================================
const bisnis = {
  cmd: ["bisnis", "usaha", "collect"],
  category: "rpg",
  desc: "Bangun usaha, kelola keputusan operasional, upgrade level, dan klaim omzet",
  exec: async (m, { sock, args, command }) => {
    try {
      const pfx = m.prefix ?? ".";
      const user = await UserRPG.findOne({ noWa: m.sender });
      if (!user) return m.reply(`_Kamu belum terdaftar! Ketik *${pfx}daftar* terlebih dahulu._`);

      const invoked = (command || "").toLowerCase();
      const sub = invoked === "collect" ? "klaim" : (args[0] || "").toLowerCase();
      const arg1 = invoked === "collect" ? "" : (args[1] || "").toLowerCase();

      const hasBiz = Boolean(user.business?.id && BUSINESSES[user.business.id]);

      // Klaim omzet interaktif (.bisnis klaim / .collect) -> mini keputusan operasional
      if (["klaim", "claim", "collect", "panen", "omzet", "kelola"].includes(sub)) {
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

        const scenario = pickBusinessScenario();
        if (!sock.bizOpsSession) sock.bizOpsSession = {};
        const sessionId = Date.now();
        sock.bizOpsSession[m.sender] = {
          sessionId,
          bizId: def.id,
          scenario,
          expired: Date.now() + 60000,
          isDone: false,
        };

        const body =
          `> ${def.emoji} *Usaha:* ${def.name} (Lv.${user.business.level})\n` +
          `> 💰 *Omzet Terkumpul:* ${formatYen(pending.amount)} (${formatDurationShort(pending.elapsedMs)})\n\n` +
          `*Keputusan Operasional Sebelum Tutup Kas:*\n> ${scenario.prompt}\n\n` +
          scenario.options.map((o) => `> *${o.key.toUpperCase()}.* ${o.label}`).join("\n") +
          `\n\n_Keputusan tepat memberi bonus omzet hingga +30%! Waktu: 60 detik._`;

        const buttons = scenario.options.map((o) => ({
          name: "quick_reply",
          displayText: `Pilih Opsi ${o.key.toUpperCase()}`,
          id: `biz_${o.key}`,
        }));

        await sendButton(
          sock,
          m.from,
          `🏢 *KELOLA & CAIRKAN OMZET*`,
          body,
          "Klik tombol Opsi A / B / C atau ketik A / B / C",
          buttons,
          { quoted: m }
        );

        setTimeout(() => {
          const s = sock.bizOpsSession?.[m.sender];
          if (s && s.sessionId === sessionId && !s.isDone) {
            delete sock.bizOpsSession[m.sender];
          }
        }, 61000);
        return;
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
            res.format(pfx, "bisnis buka <id>", Object.keys(BUSINESSES), "Pilih ID usaha dari daftar bisnis.", "Buka usaha baru")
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
          `_Omzet berjalan otomatis (maks tampung ${MAX_COLLECT_HOURS} jam). Kelola & cairkan pakai *${pfx}collect*!_`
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

      // Overview status bisnis + tombol interaktif
      let body = `> 👛 *Dompet:* ${formatYen(user.yen)} • 🆙 *Level:* Lv.${user.level}\n\n`;
      const buttons = [];

      if (hasBiz) {
        const def = BUSINESSES[user.business.id];
        const curLv = Number(user.business.level) || 1;
        const pending = getPendingBusinessIncome(user.business);
        const upCost = getBusinessUpgradeCost(def.id, curLv);

        body += `*♯ Bisnismu Saat Ini*\n`;
        body += `> ${def.emoji} *Nama:* ${def.name} (Lv.${curLv}/${MAX_BUSINESS_LEVEL})\n`;
        body += `> 📈 *Omzet:* ${formatYen(pending.ratePerHour)} / jam\n`;
        body += `> 💰 *Siap Klaim:* *${formatYen(pending.amount)}* (${formatDurationShort(pending.elapsedMs)}${pending.capped ? " — PENUH!" : ""})\n`;
        body += upCost
          ? `> ⬆️ *Upgrade Lv.${curLv + 1}:* ${formatYen(upCost)}\n`
          : `> 🏆 *Status:* Level Maksimal\n`;

        buttons.push({ name: "quick_reply", displayText: "💰 Kelola & Klaim Omzet", id: `${pfx}collect` });
        if (upCost) {
          buttons.push({ name: "quick_reply", displayText: `⬆️ Upgrade (${formatYen(upCost)})`, id: `${pfx}bisnis upgrade` });
        }
        buttons.push({ name: "quick_reply", displayText: "🏷️ Jual Usaha", id: `${pfx}bisnis jual` });
      } else {
        body += `_Kamu belum memiliki bisnis aktif. Pilih usaha di bawah untuk mulai membangun passive income!_\n\n`;
        body += `*♯ Daftar Peluang Usaha*\n`;
        const rows = [];
        for (const def of Object.values(BUSINESSES)) {
          const unlocked = user.level >= def.reqLevel;
          body += `> ${unlocked ? "✅" : "🔒"} ${def.emoji} *${def.name}* (ID: \`${def.id}\`)\n`;
          body += `> Min Lv.${def.reqLevel} • Modal ${formatYen(def.cost)} • ${formatYen(def.incomePerHour)}/jam\n`;
          rows.push({
            title: `${def.emoji} ${def.name} ${unlocked ? "" : "(Terkunci)"}`.trim(),
            description: `Min Lv.${def.reqLevel} | Modal ${formatYen(def.cost)} | ${formatYen(def.incomePerHour)}/jam`,
            id: `${pfx}bisnis buka ${def.id}`,
          });
        }
        buttons.push({
          name: "single_select",
          displayText: "🏪 Pilih & Buka Usaha",
          sections: [{ title: "Daftar Usaha Tersedia", rows }],
        });
      }

      return await sendButton(
        sock,
        m.from,
        "🏢 *PUSAT BISNIS & USAHA*",
        body.trim(),
        hasBiz ? "Gunakan tombol di bawah untuk mengelola usahamu" : `Klik tombol atau ketik ${pfx}bisnis buka <id>`,
        buttons,
        { quoted: m }
      );
    } catch (err) {
      console.error("[RPG_BISNIS_ERR]", err);
      return m.reply(res.error("Gagal memproses sistem bisnis."));
    }
  },

  async after(m, { sock }) {
    const session = sock.bizOpsSession?.[m.sender];
    if (!session || session.isDone) return;

    if (Date.now() > session.expired) {
      delete sock.bizOpsSession[m.sender];
      return;
    }

    const raw = (m.text || m.body || "").toLowerCase().trim();
    const match =
      raw.match(/^(?:biz_)?([abc])$/) ||
      raw.match(/^pilih\s+opsi\s+([abc])$/) ||
      raw.match(/^([abc])\s*[.:\-•]/);
    if (!match) return;

    session.isDone = true;
    delete sock.bizOpsSession[m.sender];

    try {
      const user = await UserRPG.findOne({ noWa: m.sender });
      if (!user || user.business?.id !== session.bizId) return;

      const def = BUSINESSES[session.bizId];
      const chosen = session.scenario.options.find((o) => o.key === match[1]);
      if (!def || !chosen) return;

      const pending = getPendingBusinessIncome(user.business);
      const finalAmount = Math.max(10, Math.round(pending.amount * chosen.mult));

      user.yen += finalAmount;
      user.business.lastCollect = Date.now();
      await user.save();

      const bonusDiff = finalAmount - pending.amount;
      const bonusLine =
        bonusDiff > 0
          ? `> 🌟 *Bonus Keputusan:* +${formatYen(bonusDiff)}\n`
          : bonusDiff < 0
            ? `> ⚠️ *Penyesuaian:* -${formatYen(Math.abs(bonusDiff))}\n`
            : "";

      return m.reply(
        `『 💰 *OMZET BISNIS CAIR* 』\n\n` +
        `> ${def.emoji} *Usaha:* ${def.name} (Lv.${user.business.level})\n` +
        `> 💬 _${chosen.result}_\n\n` +
        `> 💵 *Omzet Dasar:* ${formatYen(pending.amount)}\n` +
        `${bonusLine}` +
        `> ✅ *Total Masuk:* *+${formatYen(finalAmount)}*\n` +
        `> 👛 *Dompet Sekarang:* ${formatYen(user.yen)}`
      );
    } catch (err) {
      console.error("[RPG_BISNIS_AFTER_ERR]", err);
    }
  },
};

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

export default [bisnis, saham];

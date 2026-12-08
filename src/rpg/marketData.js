import db from "../database.js";
import { getRandom } from "./core.js";

// ==========================================
// 1. SISTEM BISNIS (PASSIVE INCOME)
// ==========================================
export const MAX_BUSINESS_LEVEL = 5;
export const MAX_COLLECT_HOURS = 12;

export const BUSINESSES = {
  angkringan: {
    id: "angkringan",
    name: "Angkringan 24 Jam",
    emoji: "🍢",
    reqLevel: 2,
    cost: 15000,
    incomePerHour: 1200,
    desc: "Nasi kucing, sate usus, dan kopi jos yang selalu ramai tengah malam.",
  },
  laundry: {
    id: "laundry",
    name: "Laundry Kiloan Express",
    emoji: "🧺",
    reqLevel: 4,
    cost: 40000,
    incomePerHour: 3000,
    desc: "Andalan anak kos dan pekerja sibuk, omzet stabil tiap jam.",
  },
  warnet: {
    id: "warnet",
    name: "Warnet Gaming RGB",
    emoji: "🖥️",
    reqLevel: 6,
    cost: 95000,
    incomePerHour: 6800,
    desc: "PC spek tinggi, AC dingin, dan paket malam yang selalu penuh.",
  },
  agency: {
    id: "agency",
    name: "Creative Agency Digital",
    emoji: "🎬",
    reqLevel: 8,
    cost: 220000,
    incomePerHour: 14500,
    desc: "Jasa desain, video editing, dan manajemen konten brand besar.",
  },
  startup: {
    id: "startup",
    name: "Tech Startup Unicorn",
    emoji: "🚀",
    reqLevel: 10,
    cost: 500000,
    incomePerHour: 32000,
    desc: "Produk SaaS & AI berskala nasional dengan valuasi tinggi.",
  },
};

export function getBusinessRate(bizId, level = 1) {
  const def = BUSINESSES[bizId];
  if (!def) return 0;
  const lv = Math.max(1, Math.min(MAX_BUSINESS_LEVEL, Number(level) || 1));
  return Math.round(def.incomePerHour * (1 + (lv - 1) * 0.35));
}

export function getBusinessUpgradeCost(bizId, currentLevel = 1) {
  const def = BUSINESSES[bizId];
  if (!def || currentLevel >= MAX_BUSINESS_LEVEL) return null;
  const nextLevel = currentLevel + 1;
  return Math.round(def.cost * 0.75 * nextLevel);
}

export function getBusinessTotalInvested(bizId, level = 1) {
  const def = BUSINESSES[bizId];
  if (!def) return 0;
  let total = def.cost;
  for (let lv = 1; lv < level; lv++) {
    total += getBusinessUpgradeCost(bizId, lv) || 0;
  }
  return total;
}

export function getPendingBusinessIncome(businessObj, now = Date.now()) {
  if (!businessObj?.id || !BUSINESSES[businessObj.id]) {
    return { amount: 0, elapsedMs: 0, capped: false, ratePerHour: 0 };
  }
  const ratePerHour = getBusinessRate(businessObj.id, businessObj.level || 1);
  const lastCollect = Number(businessObj.lastCollect) || now;
  const maxMs = MAX_COLLECT_HOURS * 60 * 60 * 1000;
  const rawElapsed = Math.max(0, now - lastCollect);
  const capped = rawElapsed >= maxMs;
  const elapsedMs = Math.min(rawElapsed, maxMs);
  const amount = Math.floor((elapsedMs / (60 * 60 * 1000)) * ratePerHour);
  return { amount, elapsedMs, capped, ratePerHour };
}

// ==========================================
// 2. SISTEM SAHAM (PASAR DINAMIS)
// ==========================================
export const STOCK_TICK_MS = 15 * 60 * 1000; // Update harga tiap 15 menit

export const STOCK_DEFS = {
  KULI: {
    symbol: "KULI",
    name: "PT Kuli Konstruksi Tbk",
    sector: "Infrastruktur",
    basePrice: 500,
    minPrice: 220,
    maxPrice: 1200,
    volatility: 0.08,
  },
  OJOL: {
    symbol: "OJOL",
    name: "PT OjolGo Nusantara Tbk",
    sector: "Transportasi",
    basePrice: 1200,
    minPrice: 550,
    maxPrice: 2800,
    volatility: 0.12,
  },
  WRNT: {
    symbol: "WRNT",
    name: "PT WarnetNet Digital Tbk",
    sector: "Hiburan & Net",
    basePrice: 2500,
    minPrice: 1100,
    maxPrice: 6000,
    volatility: 0.15,
  },
  KREAT: {
    symbol: "KREAT",
    name: "PT Kreator Studio Tbk",
    sector: "Media Kreatif",
    basePrice: 4800,
    minPrice: 2000,
    maxPrice: 11500,
    volatility: 0.18,
  },
  LYSA: {
    symbol: "LYSA",
    name: "PT Lysia Tech Tbk",
    sector: "Teknologi & AI",
    basePrice: 9000,
    minPrice: 3800,
    maxPrice: 22000,
    volatility: 0.22,
  },
};

const stockStmts = {
  getAll: db.prepare("SELECT * FROM rpg_stocks"),
  upsert: db.prepare(`
    INSERT OR REPLACE INTO rpg_stocks (symbol, price, prevPrice, updatedAt)
    VALUES (?, ?, ?, ?)
  `),
};

function stepStockPrice(def, currentPrice) {
  // Mean-reverting random walk supaya harga fluktuatif tapi tetap sehat
  const ratioToBase = (def.basePrice - currentPrice) / def.basePrice;
  const pull = ratioToBase * 0.15;
  const shock = (Math.random() * 2 - 1) * def.volatility;
  const rawNext = Math.round(currentPrice * (1 + shock + pull));
  return Math.max(def.minPrice, Math.min(def.maxPrice, rawNext));
}

export function getStockMarket(now = Date.now()) {
  const rows = new Map(stockStmts.getAll.all().map((r) => [r.symbol, r]));
  const result = {};
  let nextUpdateInMs = STOCK_TICK_MS;

  const updateTx = db.transaction(() => {
    for (const [symbol, def] of Object.entries(STOCK_DEFS)) {
      let row = rows.get(symbol);
      if (!row) {
        row = { symbol, price: def.basePrice, prevPrice: def.basePrice, updatedAt: now };
        stockStmts.upsert.run(symbol, row.price, row.prevPrice, row.updatedAt);
      } else {
        const elapsed = now - Number(row.updatedAt || 0);
        if (elapsed >= STOCK_TICK_MS) {
          const steps = Math.min(8, Math.floor(elapsed / STOCK_TICK_MS));
          let prev = row.price;
          let curr = row.price;
          for (let i = 0; i < steps; i++) {
            prev = curr;
            curr = stepStockPrice(def, curr);
          }
          const newUpdatedAt = Number(row.updatedAt) + Math.floor(elapsed / STOCK_TICK_MS) * STOCK_TICK_MS;
          row = { symbol, price: curr, prevPrice: prev, updatedAt: newUpdatedAt };
          stockStmts.upsert.run(symbol, row.price, row.prevPrice, row.updatedAt);
        }
      }

      const diff = row.price - row.prevPrice;
      const pct = row.prevPrice > 0 ? (diff / row.prevPrice) * 100 : 0;
      const remain = Math.max(0, Number(row.updatedAt) + STOCK_TICK_MS - now);
      if (remain < nextUpdateInMs) nextUpdateInMs = remain;

      result[symbol] = {
        ...def,
        price: row.price,
        prevPrice: row.prevPrice,
        diff,
        pct,
        updatedAt: row.updatedAt,
      };
    }
  });

  updateTx();
  return { stocks: result, nextUpdateInMs };
}

export function getPortfolioSummary(userStocks = {}, marketStocks = null) {
  const market = marketStocks || getStockMarket().stocks;
  const holdings = [];
  let totalValue = 0;
  let totalCost = 0;

  for (const [symbol, entry] of Object.entries(userStocks || {})) {
    const qty = Math.floor(Number(entry?.qty) || 0);
    if (qty <= 0 || !market[symbol]) continue;
    const avgPrice = Number(entry?.avgPrice) || market[symbol].price;
    const currentPrice = market[symbol].price;
    const value = qty * currentPrice;
    const cost = Math.round(qty * avgPrice);
    const pnl = value - cost;
    const pnlPct = cost > 0 ? (pnl / cost) * 100 : 0;

    totalValue += value;
    totalCost += cost;
    holdings.push({
      symbol,
      name: market[symbol].name,
      qty,
      avgPrice: Math.round(avgPrice),
      currentPrice,
      value,
      cost,
      pnl,
      pnlPct,
    });
  }

  holdings.sort((a, b) => b.value - a.value);
  const totalPnl = totalValue - totalCost;
  const totalPnlPct = totalCost > 0 ? (totalPnl / totalCost) * 100 : 0;
  return { holdings, totalValue, totalCost, totalPnl, totalPnlPct };
}

// ==========================================
// 3. RANDOM EVENT SAAT .KERJA
// ==========================================
export function rollWorkEvent(baseGaji, baseExp) {
  const roll = Math.random();
  // ~62% normal tanpa event
  if (roll > 0.38) return null;

  const events = [
    {
      weight: 10,
      type: "positive",
      emoji: "💸",
      title: "Tip Pelanggan / Apresiasi Bos",
      build: () => {
        const bonus = Math.max(100, Math.round(baseGaji * (getRandom(25, 45) / 100)));
        return {
          yenDelta: bonus,
          expDelta: 0,
          staminaDelta: 0,
          text: `Kerjaanmu rapi banget! Kamu dapat tip tambahan *+¥${bonus.toLocaleString("id-ID")}*.`,
        };
      },
    },
    {
      weight: 9,
      type: "positive",
      emoji: "🔥",
      title: "Mode Fokus Maksimal",
      build: () => {
        const bonusExp = Math.max(10, Math.round(baseExp * 0.6));
        return {
          yenDelta: 0,
          expDelta: bonusExp,
          staminaDelta: 0,
          text: `Lagi masuk flow state! Pengalaman kerja meningkat *+${bonusExp} XP*.`,
        };
      },
    },
    {
      weight: 7,
      type: "positive",
      emoji: "☕",
      title: "Traktiran Kopi Rekan Kerja",
      build: () => ({
        yenDelta: 0,
        expDelta: 0,
        staminaDelta: 10, // Menghemat 10 stamina dari biaya 15 -> cuma kepotong 5
        text: "Ditraktir es kopi susu saat istirahat! Stamina lebih hemat (+10 Stamina).",
      }),
    },
    {
      weight: 6,
      type: "positive",
      emoji: "🎁",
      title: "Bonus Kinerja Harian",
      build: () => {
        const bonus = getRandom(250, 850);
        return {
          yenDelta: bonus,
          expDelta: 10,
          staminaDelta: 0,
          text: `Target harian tembus! Bonus kinerja *+¥${bonus.toLocaleString("id-ID")}* & *+10 XP*.`,
        };
      },
    },
    {
      weight: 6,
      type: "negative",
      emoji: "🛠️",
      title: "Kendala Tak Terduga",
      build: () => {
        const cut = Math.min(Math.round(baseGaji * 0.2), Math.max(50, Math.round(baseGaji * 0.15)));
        return {
          yenDelta: -cut,
          expDelta: 5,
          staminaDelta: 0,
          text: `Ada sedikit revisi / kendala di lapangan. Potongan operasional *-¥${cut.toLocaleString("id-ID")}*, tapi dapat pelajaran *+5 XP*.`,
        };
      },
    },
    {
      weight: 4,
      type: "negative",
      emoji: "🌧️",
      title: "Hujan Deras & Macet",
      build: () => ({
        yenDelta: 0,
        expDelta: 0,
        staminaDelta: -5,
        text: "Perjalanan pulang kehujanan dan macet parah. Tenaga terkuras ekstra (-5 Stamina).",
      }),
    },
  ];

  const totalWeight = events.reduce((s, e) => s + e.weight, 0);
  let pick = Math.random() * totalWeight;
  for (const ev of events) {
    pick -= ev.weight;
    if (pick <= 0) {
      return { emoji: ev.emoji, title: ev.title, type: ev.type, ...ev.build() };
    }
  }
  return null;
}

// ==========================================
// 4. SIDEJOB / FREELANCE
// ==========================================
export const SIDEJOB_COOLDOWN_MS = 20 * 60 * 1000; // 20 menit
export const SIDEJOB_STAMINA_COST = 25;

export const SIDEJOBS = [
  {
    title: "Joki Rapihin Slide Presentasi",
    minLevel: 1,
    basePay: 550,
    expMin: 35,
    expMax: 60,
    story: "Klien buru-buru mau presentasi besok pagi, kamu merapikan 25 slide dalam semalam.",
  },
  {
    title: "Bantu Pindahan Anak Kos",
    minLevel: 1,
    basePay: 650,
    expMin: 35,
    expMax: 65,
    story: "Angkat lemari, kardus buku, dan galon ke lantai 3 tanpa lift.",
  },
  {
    title: "Foto Produk Katalog UMKM",
    minLevel: 2,
    basePay: 900,
    expMin: 45,
    expMax: 75,
    story: "Memotret menu kuliner lokal dengan pencahayaan seadanya tapi hasil tetap estetik.",
  },
  {
    title: "Install Ulang & Servis Laptop",
    minLevel: 3,
    basePay: 1250,
    expMin: 50,
    expMax: 85,
    story: "Bersihin virus, ganti thermal paste, dan bikin laptop lemot balik ngebut.",
  },
  {
    title: "Edit Video Reels Promosi",
    minLevel: 4,
    basePay: 1650,
    expMin: 55,
    expMax: 95,
    story: "Potong footage, tambah subtitle dinamis, dan sound effect biar masuk FYP.",
  },
  {
    title: "Desain Poster & Feed Event",
    minLevel: 5,
    basePay: 2100,
    expMin: 60,
    expMax: 105,
    story: "Klien cuma minta 'yang penting elegan', tapi kamu berhasil lolos tanpa revisi.",
  },
  {
    title: "Bikin Landing Page Kilat",
    minLevel: 7,
    basePay: 3000,
    expMin: 75,
    expMax: 125,
    story: "Bangun website responsif lengkap dengan form order dalam satu akhir pekan.",
  },
  {
    title: "Audit & Fix Bug API Produksi",
    minLevel: 9,
    basePay: 4500,
    expMin: 90,
    expMax: 150,
    story: "Menemukan memory leak kritis di server klien tepat sebelum jam sibuk.",
  },
];

export function pickSidejob(level = 1) {
  const eligible = SIDEJOBS.filter((j) => level >= j.minLevel);
  const pool = eligible.length ? eligible : [SIDEJOBS[0]];
  // Sedikit bias ke sidejob yang dekat dengan level user agar reward terasa naik
  const topSlice = pool.slice(-Math.min(4, pool.length));
  return topSlice[Math.floor(Math.random() * topSlice.length)];
}

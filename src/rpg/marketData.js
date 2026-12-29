import db from "../database.js";
import { getRandom } from "./core.js";

// ==========================================
// 1. SISTEM BISNIS (PASSIVE + ACTIVE OPS)
// ==========================================
export const MAX_BUSINESS_LEVEL = 5;
export const MAX_COLLECT_HOURS = 12;

export const BUSINESSES = {
  __proto__: null, // supaya kata seperti "constructor" tidak dianggap usaha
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

export const BUSINESS_OPS_SCENARIOS = [
  {
    prompt: "Jam sibuk! Antrian pelanggan membludak sampai luar toko. Langkahmu?",
    options: [
      { key: "a", label: "Atur nomor antrian & sistem paket cepat", mult: 1.25, result: "Pelayanan super lancar! Pelanggan puas & kasih bonus omzet +25%." },
      { key: "b", label: "Layani normal satu per satu", mult: 1.0, result: "Semua terlayani dengan aman. Omzet cair 100% sesuai target." },
      { key: "c", label: "Naikkan harga mendadak 2x lipat", mult: 0.85, result: "Sebagian pelanggan kabur karena kemahalan. Omzet terpotong -15%." },
    ],
  },
  {
    prompt: "Seorang konten kreator lokal mampir dan minta izin review usahamu. Responmu?",
    options: [
      { key: "a", label: "Kasih sampel terbaik & diskon kecil buat penontonnya", mult: 1.3, result: "Videonya viral di grup sebelah! Omzet melonjak +30%!" },
      { key: "b", label: "Izinkan rekam biasa tanpa perlakuan khusus", mult: 1.05, result: "Review cukup bagus, omzet naik tipis +5%." },
      { key: "c", label: "Usir karena dianggap mengganggu pelanggan lain", mult: 0.88, result: "Kena ulasan kurang sedap, omzet sedikit turun -12%." },
    ],
  },
  {
    prompt: "Ada pelanggan komplain soal kualitas layanan hari ini. Bagaimana kamu menangani?",
    options: [
      { key: "a", label: "Minta maaf sopan & langsung ganti/perbaiki gratis", mult: 1.2, result: "Pelanggan malah jadi langganan tetap & ajak temannya! Omzet +20%." },
      { key: "b", label: "Beri potongan harga kecil", mult: 1.0, result: "Masalah selesai damai, omzet tetap aman 100%." },
      { key: "c", label: "Debat balik dan salahkan pelanggan", mult: 0.82, result: "Suasana jadi canggung, beberapa pelanggan batal transaksi (-18%)." },
    ],
  },
  {
    prompt: "Supplier langganan menawarkan diskon stok operasional bila bayar hari ini. Pilihanmu?",
    options: [
      { key: "a", label: "Cek kualitas dulu, lalu ambil secukupnya", mult: 1.22, result: "Biaya operasional hemat drastis! Margin omzet naik +22%." },
      { key: "b", label: "Tolak halus, pakai stok normal saja", mult: 1.0, result: "Operasional berjalan stabil, omzet cair 100%." },
      { key: "c", label: "Borong semua tanpa cek tanggal kedaluwarsa", mult: 0.85, result: "Sebagian stok rusak, harus potong biaya rugi -15%." },
    ],
  },
  {
    prompt: "Hujan deras mengguyur kota sejak sore, toko mulai sepi. Strategimu?",
    options: [
      { key: "a", label: "Buka promo pesanan online / delivery cepat", mult: 1.25, result: "Orderan online justru meledak saat hujan! Bonus omzet +25%." },
      { key: "b", label: "Tunggu reda sambil rapikan pembukuan", mult: 1.0, result: "Pembukuan rapi, omzet sebelumnya tetap cair 100%." },
      { key: "c", label: "Matikan lampu & tutup toko lebih awal", mult: 0.86, result: "Pelanggan langganan kecele toko tutup (-14% omzet)." },
    ],
  },
];

export function pickBusinessScenario() {
  const raw = BUSINESS_OPS_SCENARIOS[Math.floor(Math.random() * BUSINESS_OPS_SCENARIOS.length)];
  // Acak urutan opsi A/B/C agar pemain benar-benar membaca, tidak hafal selalu klik A
  const shuffled = [...raw.options].sort(() => Math.random() - 0.5);
  const keys = ["a", "b", "c"];
  return {
    prompt: raw.prompt,
    options: shuffled.map((opt, i) => ({ ...opt, key: keys[i] })),
  };
}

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
// 2. SISTEM SAHAM (PASAR DINAMIS + BERITA)
// ==========================================
export const STOCK_TICK_MS = 15 * 60 * 1000; // Update harga tiap 15 menit

export const STOCK_DEFS = {
  KULI: {
    symbol: "KULI",
    name: "PT Kuli Konstruksi Tbk",
    sector: "Infrastruktur",
    riskLabel: "Stabil",
    basePrice: 500,
    minPrice: 220,
    maxPrice: 1200,
    volatility: 0.08,
  },
  OJOL: {
    symbol: "OJOL",
    name: "PT OjolGo Nusantara Tbk",
    sector: "Transportasi",
    riskLabel: "Menengah",
    basePrice: 1200,
    minPrice: 550,
    maxPrice: 2800,
    volatility: 0.12,
  },
  WRNT: {
    symbol: "WRNT",
    name: "PT WarnetNet Digital Tbk",
    sector: "Hiburan & Net",
    riskLabel: "Menengah",
    basePrice: 2500,
    minPrice: 1100,
    maxPrice: 6000,
    volatility: 0.15,
  },
  KREAT: {
    symbol: "KREAT",
    name: "PT Kreator Studio Tbk",
    sector: "Media Kreatif",
    riskLabel: "Agresif",
    basePrice: 4800,
    minPrice: 2000,
    maxPrice: 11500,
    volatility: 0.18,
  },
  LYSA: {
    symbol: "LYSA",
    name: "PT Lysia Tech Tbk",
    sector: "Teknologi & AI",
    riskLabel: "Tinggi",
    basePrice: 9000,
    minPrice: 3800,
    maxPrice: 22000,
    volatility: 0.22,
  },
};

const MARKET_NEWS_POOL = [
  { symbol: "KULI", sentiment: "bull", headline: "Tender proyek tol & gedung baru resmi diteken!", hint: "Permintaan konstruksi meningkat, KULI berpotensi menguat." },
  { symbol: "KULI", sentiment: "bear", headline: "Harga semen & baja melambung tinggi bulan ini.", hint: "Margin KULI tertekan biaya bahan baku." },
  { symbol: "OJOL", sentiment: "bull", headline: "Promo ongkir gajian bikin orderan OjolGo tembus rekor!", hint: "Transaksi OJOL naik tajam." },
  { symbol: "OJOL", sentiment: "bear", headline: "Kenaikan BBM memicu protes tarif driver di beberapa kota.", hint: "Saham OJOL rawan koreksi sementara." },
  { symbol: "WRNT", sentiment: "bull", headline: "Turnamen e-sports antar kampus digelar di jaringan WarnetNet!", hint: "Pendapatan billing WRNT ikut terdongkrak." },
  { symbol: "WRNT", sentiment: "bear", headline: "Gangguan kabel fiber nasional membuat koneksi warnet melambat.", hint: "Sentimen WRNT sedang melemah." },
  { symbol: "KREAT", sentiment: "bull", headline: "Brand besar ramai-ramai kontrak kampanye di Kreator Studio!", hint: "Saham KREAT dilirik investor." },
  { symbol: "KREAT", sentiment: "bear", headline: "Beberapa klien besar menunda jadwal rilis iklan kuartal ini.", hint: "KREAT cenderung bergerak turun." },
  { symbol: "LYSA", sentiment: "bull", headline: "Lysia Tech meluncurkan pembaruan mesin AI generasi baru!", hint: "Antusiasme pasar mendorong LYSA naik." },
  { symbol: "LYSA", sentiment: "bear", headline: "Insiden outage server cloud Lysia bikin investor ambil untung.", hint: "LYSA berpotensi terkoreksi jangka pendek." },
];

const stockStmts = {
  getAll: db.prepare("SELECT * FROM rpg_stocks"),
  upsert: db.prepare(`
    INSERT OR REPLACE INTO rpg_stocks (symbol, price, prevPrice, updatedAt)
    VALUES (?, ?, ?, ?)
  `),
  getNews: db.prepare("SELECT * FROM rpg_market_news WHERE id = 1"),
  saveNews: db.prepare(`
    INSERT OR REPLACE INTO rpg_market_news (id, symbol, sentiment, headline, hint, updatedAt)
    VALUES (1, ?, ?, ?, ?, ?)
  `),
};

function stepStockPrice(def, currentPrice, newsBias = 0) {
  const ratioToBase = (def.basePrice - currentPrice) / def.basePrice;
  const pull = ratioToBase * 0.14;
  const shock = (Math.random() * 2 - 1) * def.volatility + newsBias;
  const rawNext = Math.round(currentPrice * (1 + shock + pull));
  return Math.max(def.minPrice, Math.min(def.maxPrice, rawNext));
}

function pickRandomNews() {
  return MARKET_NEWS_POOL[Math.floor(Math.random() * MARKET_NEWS_POOL.length)];
}

export function getStockMarket(now = Date.now()) {
  const rows = new Map(stockStmts.getAll.all().map((r) => [r.symbol, r]));
  let news = stockStmts.getNews.get();
  const result = {};
  let nextUpdateInMs = STOCK_TICK_MS;

  const updateTx = db.transaction(() => {
    let ticked = false;

    if (!news) {
      const picked = pickRandomNews();
      news = { ...picked, updatedAt: now };
      stockStmts.saveNews.run(news.symbol, news.sentiment, news.headline, news.hint, now);
    }

    for (const [symbol, def] of Object.entries(STOCK_DEFS)) {
      let row = rows.get(symbol);
      if (!row) {
        // Beri variasi kecil awal agar bursa langsung terasa hidup
        const initDelta = Math.round(def.basePrice * ((Math.random() * 0.08) - 0.04));
        const initPrice = Math.max(def.minPrice, Math.min(def.maxPrice, def.basePrice + initDelta));
        row = { symbol, price: initPrice, prevPrice: def.basePrice, updatedAt: now };
        stockStmts.upsert.run(symbol, row.price, row.prevPrice, row.updatedAt);
      } else {
        const elapsed = now - Number(row.updatedAt || 0);
        if (elapsed >= STOCK_TICK_MS) {
          ticked = true;
          const steps = Math.min(8, Math.floor(elapsed / STOCK_TICK_MS));
          let prev = row.price;
          let curr = row.price;
          for (let i = 0; i < steps; i++) {
            prev = curr;
            const isNewsTarget = i === steps - 1 && news?.symbol === symbol;
            const bias = isNewsTarget ? (news.sentiment === "bull" ? 0.09 : -0.08) : 0;
            curr = stepStockPrice(def, curr, bias);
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

    // Jika baru saja tick harga, terbitkan berita sinyal baru untuk periode berikutnya
    if (ticked) {
      const nextNews = pickRandomNews();
      news = { ...nextNews, updatedAt: now };
      stockStmts.saveNews.run(news.symbol, news.sentiment, news.headline, news.hint, now);
    }
  });

  updateTx();
  return { stocks: result, news, nextUpdateInMs };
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
        staminaDelta: 10,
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
// 4. SIDEJOB INTERAKTIF (PILIH PROYEK + TANTANGAN)
// ==========================================
export const SIDEJOB_COOLDOWN_MS = 15 * 60 * 1000; // 15 menit
export const SIDEJOB_STAMINA_COST = 25;

export const SIDEJOBS = [
  {
    id: "slide",
    tier: "Mudah",
    emoji: "📊",
    title: "Joki Rapihin Slide Presentasi",
    minLevel: 1,
    basePay: 650,
    expMin: 40,
    expMax: 65,
    challenge: {
      type: "choice",
      prompt: "Klien kirim 25 slide penuh teks mepet deadline besok pagi. Cara kerjamu?",
      options: [
        { label: "Ringkas poin inti + tambah ikon & layout rapi", mult: 1.25, expBonus: 20, feedback: "Klien kagum banget! Presentasinya dipuji dosen, kamu dapat tip tambahan." },
        { label: "Ganti tema template biar cepat selesai", mult: 0.95, expBonus: 5, feedback: "Cukup rapi dan selesai tepat waktu." },
        { label: "Copy-paste mentah tanpa cek typo", mult: 0.35, expBonus: 0, feedback: "Klien kecewa karena banyak typo, cuma bayar DP kecil." },
      ],
    },
  },
  {
    id: "pindahan",
    tier: "Mudah",
    emoji: "📦",
    title: "Bantu Pindahan Anak Kos",
    minLevel: 1,
    basePay: 750,
    expMin: 40,
    expMax: 70,
    challenge: {
      type: "type",
      prompt: "Monitor PC klien hampir jatuh di tangga!\n> Ketik persis: *TANGKAP MONITOR*",
      answer: "tangkap monitor",
      successFeedback: "Refleks dewa! Monitor selamat tanpa lecet, anak kos langsung kasih bonus.",
      failFeedback: "Telat nangkap, untung cuma kena sudut kardus. Tetap dibayar ongkos lelah kecil.",
    },
  },
  {
    id: "foto_umkm",
    tier: "Sedang",
    emoji: "📸",
    title: "Foto Produk Katalog UMKM",
    minLevel: 2,
    basePay: 1050,
    expMin: 50,
    expMax: 85,
    challenge: {
      type: "choice",
      prompt: "Ruangan toko agak gelap dan produknya minuman es yang cepat mencair. Teknikmu?",
      options: [
        { label: "Cari cahaya jendela alami + foto cepat sebelum es cair", mult: 1.28, expBonus: 25, feedback: "Hasil foto estetik banget! Owner UMKM langsung order sesi berikutnya." },
        { label: "Pakai flash kamera langsung dari depan", mult: 0.9, expBonus: 5, feedback: "Fotonya agak silau tapi masih layak masuk katalog." },
        { label: "Foto asal-asalan nanti diedit filter ekstrem", mult: 0.35, expBonus: 0, feedback: "Warna produk jadi aneh, klien minta potong bayaran." },
      ],
    },
  },
  {
    id: "servis_laptop",
    tier: "Sedang",
    emoji: "💻",
    title: "Install Ulang & Servis Laptop",
    minLevel: 3,
    basePay: 1400,
    expMin: 55,
    expMax: 95,
    challenge: {
      type: "type",
      prompt:
        "Hitung total tagihan nota klien:\n" +
        "> • Install OS : +¥600\n" +
        "> • Ganti Thermal Paste : +¥450\n" +
        "> • Potongan Diskon Kenalan : -¥150\n" +
        "> Ketik *total yang harus dibayar* (angka saja, misal: `1200`)!",
      answer: "900",
      successFeedback: "Nota pas & laptop balik adem ngebut! Klien kasih bonus terima kasih.",
      failFeedback: "Salah hitung nota, klien agak bingung tapi tetap bayar ongkos dasar.",
    },
  },
  {
    id: "reels",
    tier: "Sedang",
    emoji: "🎞️",
    title: "Edit Video Reels Promosi",
    minLevel: 4,
    basePay: 1850,
    expMin: 60,
    expMax: 105,
    challenge: {
      type: "choice",
      prompt: "Klien minta video 45 detik diubah jadi 15 detik yang bikin orang berhenti scroll. Fokusmu?",
      options: [
        { label: "Taruh hook visual kuat di 3 detik pertama + subtitle besar", mult: 1.3, expBonus: 25, feedback: "Reels langsung tembus ribuan views! Klien puas dan kasih bonus." },
        { label: "Percepat seluruh video jadi 3x speed", mult: 0.85, expBonus: 5, feedback: "Agak pusing nontonnya tapi masuk durasi 15 detik." },
        { label: "Potong 30 detik terakhir tanpa cek alur cerita", mult: 0.35, expBonus: 0, feedback: "Pesan produknya malah kepotong, klien cuma bayar DP." },
      ],
    },
  },
  {
    id: "poster",
    tier: "Pro",
    emoji: "🎨",
    title: "Desain Poster & Feed Event",
    minLevel: 5,
    basePay: 2350,
    expMin: 70,
    expMax: 115,
    challenge: {
      type: "choice",
      prompt: "Panitia minta file siap cetak baliho besar dan juga versi Instagram Story. Format ekspor terbaik?",
      options: [
        { label: "CMYK resolusi tinggi untuk cetak + RGB 9:16 untuk Story", mult: 1.3, expBonus: 30, feedback: "Warna cetakan akurat & versi digital tajam! Dapat bonus profesional." },
        { label: "Kirim satu file JPG sama untuk keduanya", mult: 0.85, expBonus: 10, feedback: "Percetakan agak komplain warna sedikit pudar, tapi tetap diterima." },
        { label: "Kirim screenshot kanvas desain saja", mult: 0.3, expBonus: 0, feedback: "Gambarnya pecah saat dicetak, bayaran dipotong besar." },
      ],
    },
  },
  {
    id: "landing_page",
    tier: "Pro",
    emoji: "🌐",
    title: "Bikin Landing Page Kilat",
    minLevel: 7,
    basePay: 3300,
    expMin: 85,
    expMax: 135,
    challenge: {
      type: "type",
      prompt: "Deploy halaman produksi gagal!\n> Ketik persis perintah perbaikan: *NPM RUN BUILD*",
      answer: "npm run build",
      successFeedback: "Build hijau mulus! Website live sebelum launching dan klien kasih bonus.",
      failFeedback: "Deploy telat beberapa menit, klien tetap bayar DP proyek.",
    },
  },
  {
    id: "audit_api",
    tier: "Pro",
    emoji: "🛡️",
    title: "Audit & Fix Bug API Produksi",
    minLevel: 9,
    basePay: 4800,
    expMin: 100,
    expMax: 160,
    challenge: {
      type: "choice",
      prompt: "Server klien kena spike trafik, query database lambat dan RAM terus naik. Prioritas tindakanmu?",
      options: [
        { label: "Tambah index query, tutup memory leak & pasang rate limit", mult: 1.35, expBonus: 35, feedback: "Latency turun 80% dan server stabil! Klien langsung transfer bonus besar." },
        { label: "Restart server tiap 1 jam pakai cron", mult: 0.85, expBonus: 10, feedback: "Cuma tambal sulam sementara, dibayar tarif standar." },
        { label: "Hapus log error biar dashboard terlihat hijau", mult: 0.3, expBonus: 0, feedback: "Server tetap tumbang saat jam sibuk, klien marah dan potong bayaran." },
      ],
    },
  },
];

export function pickSidejobOffers(level = 1) {
  const eligible = SIDEJOBS.filter((j) => level >= j.minLevel);
  const pool = eligible.length >= 3 ? eligible : SIDEJOBS.slice(0, Math.max(3, eligible.length));
  const shuffled = [...pool].sort(() => Math.random() - 0.5);
  return shuffled.slice(0, 3).sort((a, b) => a.basePay - b.basePay);
}

export function prepareSidejobChallenge(gig) {
  if (gig.challenge.type === "type") {
    return { ...gig.challenge };
  }
  const shuffled = [...gig.challenge.options].sort(() => Math.random() - 0.5);
  const keys = ["a", "b", "c"];
  return {
    type: "choice",
    prompt: gig.challenge.prompt,
    options: shuffled.map((opt, idx) => ({ ...opt, key: keys[idx] })),
  };
}

// ==========================================
// 5. TAKTIK ROB INTERAKTIF
// ==========================================
export const ROB_TACTICS = {
  sneak: {
    key: "1",
    id: "sneak",
    emoji: "🕶️",
    name: "Menyelinap Pelan",
    chance: 0.6,
    lootMin: 10,
    lootMax: 20,
    maxLoot: 8000,
    fineMin: 8,
    fineMax: 12,
    maxFine: 2500,
    desc: "Aman & tenang (60% sukses, jarahan kecil)",
  },
  dash: {
    key: "2",
    id: "dash",
    emoji: "⚡",
    name: "Sambar Cepat",
    chance: 0.45,
    lootMin: 15,
    lootMax: 30,
    maxLoot: 15000,
    fineMin: 12,
    fineMax: 18,
    maxFine: 5000,
    desc: "Seimbang (45% sukses, jarahan sedang)",
  },
  bluff: {
    key: "3",
    id: "bluff",
    emoji: "🎭",
    name: "Tipu Daya Berani",
    chance: 0.3,
    lootMin: 25,
    lootMax: 42,
    maxLoot: 25000,
    fineMin: 18,
    fineMax: 25,
    maxFine: 8000,
    desc: "Risiko tinggi (30% sukses, jarahan besar)",
  },
};

// ==========================================
// 6. KUIS INTERAKTIF .NGULIK
// ==========================================
export const NGULIK_QUIZZES = [
  {
    q: "Status kode HTTP *404* artinya apa?",
    options: ["Halaman tidak ditemukan", "Server kelebihan beban", "Berhasil login"],
    answer: 0,
  },
  {
    q: "Perintah Git untuk mengambil update terbaru dari remote repo adalah?",
    options: ["git pull", "git push", "git init"],
    answer: 0,
  },
  {
    q: "Di SQL, perintah untuk mengambil data dari tabel adalah?",
    options: ["SELECT", "DROP", "DELETE"],
    answer: 0,
  },
  {
    q: "Port default untuk koneksi HTTPS yang aman adalah?",
    options: ["443", "80", "21"],
    answer: 0,
  },
  {
    q: "Ekstensi file konfigurasi dependensi proyek Node.js adalah?",
    options: ["package.json", "index.html", "style.css"],
    answer: 0,
  },
  {
    q: "Format pertukaran data ringan berbasis key-value yang paling populer di REST API?",
    options: ["JSON", "MP3", "DOCX"],
    answer: 0,
  },
  {
    q: "Di Linux, perintah untuk melihat daftar isi direktori saat ini adalah?",
    options: ["ls", "rm", "shutdown"],
    answer: 0,
  },
  {
    q: "Apa fungsi utama *Index* pada tabel database?",
    options: ["Mempercepat pencarian query", "Menghapus duplikat RAM", "Mengganti password user"],
    answer: 0,
  },
  {
    q: "Komponen CSS untuk menyusun tata letak 1 dimensi secara fleksibel?",
    options: ["Flexbox", "SQLite", "Regex"],
    answer: 0,
  },
  {
    q: "Status kode HTTP *200* menandakan?",
    options: ["Permintaan berhasil (OK)", "Akses ditolak", "Server crash"],
    answer: 0,
  },
];

export function pickNgulikQuiz() {
  const raw = NGULIK_QUIZZES[Math.floor(Math.random() * NGULIK_QUIZZES.length)];
  const tagged = raw.options.map((text, idx) => ({ text, isCorrect: idx === raw.answer }));
  const shuffled = tagged.sort(() => Math.random() - 0.5);
  const keys = ["a", "b", "c"];
  return {
    q: raw.q,
    options: shuffled.map((o, i) => ({ key: keys[i], text: o.text, isCorrect: o.isCorrect })),
  };
}

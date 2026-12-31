import db from "../../src/database.js";
import UserRPG from "../../src/rpg/schema.js";
import { applyLevelUps } from "../../src/rpg/core.js";

db.exec(`
  CREATE TABLE IF NOT EXISTS fisht_profiles (
    jid TEXT PRIMARY KEY,
    data TEXT NOT NULL
  );
`);

const getStmt = db.prepare("SELECT data FROM fisht_profiles WHERE jid = ?");
const saveStmt = db.prepare("INSERT OR REPLACE INTO fisht_profiles (jid, data) VALUES (?, ?)");
const allStmt = db.prepare("SELECT jid, data FROM fisht_profiles");

const FISH_COOLDOWN_MS = 15000;
const RARITY_EMOJI = {
  common: "⚪",
  uncommon: "🟢",
  rare: "🔵",
  epic: "🟣",
  legendary: "🟡",
  mythic: "🔴",
  godly: "✨",
  exotic: "💠",
  secret: "🌌",
};

const RARITY_WEIGHT = {
  common: 48,
  uncommon: 26,
  rare: 14,
  epic: 7,
  legendary: 3,
  mythic: 1.2,
  exotic: 0.5,
  godly: 0.25,
  secret: 0.05,
};

const ISLANDS = {
  mousewood: {
    name: "Mousewood",
    fish: [
      ["Red Snapper", "common", 35, 1, 4],
      ["Largemouth Bass", "common", 44, 2.7, 5.6],
      ["Trout", "common", 52, 2.9, 7.1],
      ["Sockeye Salmon", "uncommon", 210, 4.5, 28.9],
      ["Goldfish", "uncommon", 310, 0.9, 8],
      ["Snook", "rare", 600, 5, 78.6],
      ["Pike", "epic", 2800, 2.3, 154.4],
      ["Whisker Bill", "mythic", 9500, 31, 67.5],
      ["Ancient Gudgeon", "legendary", 55000, 8, 120],
      ["Phantom Trout", "godly", 140000, 15, 200],
      ["Spirit Bass", "secret", 420000, 30, 800],
    ],
  },
  roslitbay: {
    name: "Roslit Bay",
    fish: [
      ["Minnow", "common", 200, 1, 26.3],
      ["Perch", "common", 225, 1, 40.8],
      ["Clownfish", "uncommon", 425, 0.35, 52.5],
      ["Blue Tang", "rare", 850, 1, 54],
      ["Ribbon Eel", "epic", 2100, 7.7, 77.5],
      ["Angelfish", "legendary", 6250, 1.25, 75],
      ["Alligator Gar", "mythic", 15000, 32.5, 158.9],
      ["Arapaima", "godly", 30000, 150, 187.5],
      ["Manta Ray", "secret", 125000, 887.5, 2662.5],
    ],
  },
  mushgroveswamp: {
    name: "Mushgrove Swamp",
    fish: [
      ["Swamp Bass", "common", 1680, 1, 4],
      ["Grey Carp", "uncommon", 2240, 1, 4.5],
      ["Bowfin", "rare", 4200, 1, 4.5],
      ["Marsh Gar", "epic", 12600, 1, 27.5],
      ["Mushgrove Crab", "legendary", 32200, 1, 1],
      ["Alligator", "mythic", 68600, 1, 225],
      ["Spore Dragon", "godly", 165000, 80, 600],
      ["Resin", "secret", 560000, 1, 7],
    ],
  },
  terrapinisland: {
    name: "Terrapin Island",
    fish: [
      ["Sea Bass", "uncommon", 3800, 4, 63.3],
      ["Smallmouth Bass", "rare", 7800, 1.1, 45.3],
      ["Walleye", "epic", 14500, 2.9, 65.3],
      ["White Bass", "legendary", 41200, 1.4, 61.6],
      ["Chinook Salmon", "mythic", 81200, 25, 143.8],
      ["Sea Turtle", "godly", 236000, 110, 1466.7],
      ["Manatee", "secret", 580000, 150, 2400],
    ],
  },
  theocean: {
    name: "The Ocean",
    fish: [
      ["Sardine", "uncommon", 7800, 0.2, 20],
      ["Cod", "rare", 12400, 4.2, 160],
      ["Great White Shark", "mythic", 148000, 200, 1500],
      ["Megalodon", "godly", 420000, 800, 5000],
      ["Kraken", "secret", 950000, 1200, 8000],
    ],
  },
  atlantis: {
    name: "Atlantis",
    fish: [
      ["Coral Snapper", "rare", 24000, 2, 18],
      ["Triton Eel", "epic", 54000, 10, 90],
      ["Golden Leviathan", "legendary", 130000, 150, 700],
      ["Poseidon Seraph", "mythic", 320000, 200, 900],
      ["Chrono Whale", "secret", 1400000, 1800, 6000],
    ],
  },
};

const RODS = {
  basicrod: { name: "Basic Fishing Rod", price: 0, luck: 0.05, combo: 1, sell: 1.0, mut: 0.02 },
  ironrod: { name: "Iron Rod", price: 1500, luck: 0.15, combo: 1, sell: 1.1, mut: 0.04 },
  goldrod: { name: "Gold Rod", price: 6500, luck: 0.30, combo: 1, sell: 1.25, mut: 0.06 },
  diamondrod: { name: "Diamond Rod", price: 25000, luck: 0.50, combo: 2, sell: 1.4, mut: 0.09 },
  ancientrod: { name: "Ancient Rod", price: 85000, luck: 0.75, combo: 2, sell: 1.7, mut: 0.15 },
  mythicrod: { name: "Mythic Rod", price: 250000, luck: 1.10, combo: 3, sell: 2.0, mut: 0.22 },
  legendaryrod: { name: "Legendary Rod", price: 750000, luck: 1.60, combo: 4, sell: 2.5, mut: 0.30 },
};

const ENCHANTS = {
  lucky: { name: "Lucky", cost: 1500, luck: 0.35, sell: 0, mut: 0, desc: "+35% Luck" },
  volcanic: { name: "Volcanic", cost: 4000, luck: 0.25, sell: 0.5, mut: 0, desc: "+25% Luck, +50% Sell" },
  glittered: { name: "Glittered", cost: 6000, luck: 0.15, sell: 0, mut: 0.08, desc: "+15% Luck, +8% Mutation" },
  royalcrest: { name: "Royal Crest", cost: 18000, luck: 0.65, sell: 1.0, mut: 0.05, desc: "+65% Luck, +100% Sell" },
  immortal: { name: "Immortal", cost: 60000, luck: 1.0, sell: 2.0, mut: 0.15, desc: "+100% Luck, +200% Sell, +15% Mut" },
};

const MUTATIONS = [
  ["Shiny", 1.8],
  ["Albino", 1.5],
  ["Darkened", 1.6],
  ["Electric", 2.2],
  ["Mythical", 3.5],
  ["Prism", 4.5],
  ["Abyssal", 5.0],
];

const fmtMoney = (n) => `¥${Math.round(Number(n) || 0).toLocaleString("id-ID")}`;

function defaultProfile() {
  return {
    money: 500,
    exp: 0,
    level: 1,
    island: "mousewood",
    rod: "basicrod",
    rods: { basicrod: { level: 1, enchant: null } },
    pending: [],
    bag: [],
    fishBook: [],
    mutBook: [],
    streak: 0,
    lastFish: 0,
    lastDaily: 0,
    totalCaught: 0,
    upgrades: { luck: 0, sell: 0 },
  };
}

function loadProfile(jid) {
  const row = getStmt.get(jid);
  if (!row) return defaultProfile();
  try {
    return { ...defaultProfile(), ...JSON.parse(row.data) };
  } catch {
    return defaultProfile();
  }
}

function saveProfile(jid, data) {
  saveStmt.run(jid, JSON.stringify(data));
}

function needExp(level) {
  return level * 150;
}

function pickFish(islandKey, luckMult, mutChance) {
  const list = ISLANDS[islandKey]?.fish || ISLANDS.mousewood.fish;
  const weighted = list.map((f) => {
    const base = RARITY_WEIGHT[f[1]] || 1;
    const boost = f[1] === "common" ? 1 : 1 + luckMult;
    return base * boost;
  });
  const total = weighted.reduce((a, b) => a + b, 0);
  let r = Math.random() * total;
  let picked = list[0];
  for (let i = 0; i < list.length; i++) {
    r -= weighted[i];
    if (r <= 0) {
      picked = list[i];
      break;
    }
  }
  const [name, rarity, avgVal, minKg, maxKg] = picked;
  const kg = Number((minKg + Math.random() * (maxKg - minKg)).toFixed(2));
  const sizeFactor = 0.75 + (kg / Math.max(maxKg, 0.1)) * 0.6;
  let mutation = null;
  let mutMult = 1;
  if (Math.random() < mutChance) {
    const m = MUTATIONS[Math.floor(Math.random() * MUTATIONS.length)];
    mutation = m[0];
    mutMult = m[1];
  }
  const price = Math.max(10, Math.round(avgVal * sizeFactor * mutMult));
  return { name, rarity, kg, price, mutation };
}

function helpText(prefix) {
  return (
    `🎣 *FISHIT GAME*\n\n` +
    `*Memancing*\n` +
    `> \`${prefix}fisht mancing\` — Lempar pancing\n` +
    `> \`${prefix}fisht view\` — Ambil hasil tangkapan\n` +
    `> \`${prefix}fisht sell\` — Jual semua ikan di tas\n\n` +
    `*Profil & Koleksi*\n` +
    `> \`${prefix}fisht me\` — Profil & statistik\n` +
    `> \`${prefix}fisht fishbook\` — Daftar ikan tertangkap\n` +
    `> \`${prefix}fisht mutbook\` — Daftar mutasi\n` +
    `> \`${prefix}fisht daily\` — Klaim hadiah harian\n` +
    `> \`${prefix}fisht top\` — Papan peringkat\n\n` +
    `*Pulau, Rod & Upgrade*\n` +
    `> \`${prefix}fisht travel [pulau]\` — Pindah pulau\n` +
    `> \`${prefix}fisht shop\` — Toko pancingan\n` +
    `> \`${prefix}fisht buy <rod>\` — Beli rod\n` +
    `> \`${prefix}fisht equip <rod>\` — Pasang rod\n` +
    `> \`${prefix}fisht rodup\` — Upgrade level rod aktif\n` +
    `> \`${prefix}fisht enchants\` / \`enchant <key>\` — Pasang enchant\n` +
    `> \`${prefix}fisht upgrade [luck|sell]\` — Upgrade pasif`
  );
}

const fisht = {
  cmd: ["fisht", "fishit"],
  category: "games",
  desc: "Game memancing Fishit dengan pulau, rod, mutasi, dan enchant",
  exec: async (m, { args }) => {
    const prefix = m.prefix || ".";
    const sub = (args[0] || "").toLowerCase();
    const arg1 = (args[1] || "").toLowerCase();

    if (!sub || sub === "help" || sub === "menu") {
      return m.reply(helpText(prefix));
    }

    const p = loadProfile(m.sender);
    const rodDef = RODS[p.rod] || RODS.basicrod;
    const rodState = p.rods[p.rod] || { level: 1, enchant: null };
    const ench = rodState.enchant ? ENCHANTS[rodState.enchant] : null;
    const luckMult = rodDef.luck + (rodState.level - 1) * 0.03 + (p.upgrades.luck || 0) * 0.05 + (ench?.luck || 0);
    const sellMult = rodDef.sell + (p.upgrades.sell || 0) * 0.08 + (ench?.sell || 0);
    const mutChance = rodDef.mut + (ench?.mut || 0);

    if (sub === "mancing" || sub === "fish") {
      if (p.pending.length) {
        return m.reply(`⚠️ Masih ada tangkapan tertunda! Ketik \`${prefix}fisht view\` dulu.`);
      }
      const wait = p.lastFish + FISH_COOLDOWN_MS - Date.now();
      if (wait > 0) {
        return m.reply(`⏳ Tunggu *${Math.ceil(wait / 1000)} detik* sebelum melempar pancing lagi.`);
      }

      const catches = [];
      for (let i = 0; i < rodDef.combo; i++) {
        catches.push(pickFish(p.island, luckMult, mutChance));
      }
      p.pending = catches;
      p.lastFish = Date.now();
      p.streak += 1;
      saveProfile(m.sender, p);

      const lines = catches.map((c) => {
        const mut = c.mutation ? ` _(Mutasi: ${c.mutation})_` : "";
        return `${RARITY_EMOJI[c.rarity] || "🐟"} *${c.name}*${mut}\n   _${fmtMoney(c.price)} | ${c.kg} kg_`;
      });
      return m.reply(
        `🎣 *Memancing di ${ISLANDS[p.island]?.name || "Mousewood"}*\n` +
          `_Rod: ${rodDef.name} (Lv.${rodState.level}) | Luck +${Math.round(luckMult * 100)}%_\n\n` +
          `*HASIL TANGKAPAN:*\n${lines.join("\n")}\n\n` +
          `> Ketik \`${prefix}fisht view\` untuk mengambil!`
      );
    }

    if (sub === "view") {
      if (!p.pending.length) {
        return m.reply(`_Belum ada tangkapan._ Ketik \`${prefix}fisht mancing\` dulu.`);
      }
      let gainedExp = 0;
      const newFish = [];
      const newMut = [];
      for (const c of p.pending) {
        p.bag.push(c);
        p.totalCaught += 1;
        gainedExp += Math.max(10, Math.floor(c.price / 50));
        if (!p.fishBook.includes(c.name)) {
          p.fishBook.push(c.name);
          newFish.push(c.name);
        }
        if (c.mutation && !p.mutBook.includes(c.mutation)) {
          p.mutBook.push(c.mutation);
          newMut.push(c.mutation);
        }
      }
      p.pending = [];
      p.exp += gainedExp;
      let lvlUp = 0;
      while (p.exp >= needExp(p.level)) {
        p.exp -= needExp(p.level);
        p.level += 1;
        lvlUp += 1;
      }
      saveProfile(m.sender, p);

      return m.reply(
        `🧺 *Tangkapan masuk ke tas!*\n` +
          `> ✨ +${gainedExp} EXP` +
          (lvlUp ? `\n> 🎊 *LEVEL UP!* Sekarang *Lv.${p.level}*` : "") +
          (newFish.length ? `\n> 📖 Ikan Baru: *${newFish.join(", ")}*` : "") +
          (newMut.length ? `\n> 🧬 Mutasi Baru: *${newMut.join(", ")}*` : "") +
          `\n\n> Ketik \`${prefix}fisht sell\` untuk menjual.`
      );
    }

    if (sub === "sell") {
      if (!p.bag.length) return m.reply("🎒 Tas ikan kosong!");
      const count = p.bag.length;
      const baseTotal = p.bag.reduce((s, c) => s + (c.price || 0), 0);
      const total = Math.round(baseTotal * sellMult);
      p.bag = [];
      p.money += total;
      saveProfile(m.sender, p);

      let rpgMsg = "";
      const user = await UserRPG.findByAnyJid(m.sender);
      if (user) {
        const bonusRpg = Math.min(total, 50000);
        user.yen += bonusRpg;
        user.exp += Math.min(count * 10, 150);
        rpgMsg = applyLevelUps(user);
        await user.save();
      }

      return m.reply(
        `💰 *Terjual ${count} ikan!*\n` +
          `> Pendapatan: *+${fmtMoney(total)}* _(x${sellMult.toFixed(2)})_\n` +
          `> Saldo Fishit: *${fmtMoney(p.money)}*${rpgMsg}`
      );
    }

    if (sub === "me" || sub === "stats") {
      return m.reply(
        `🎣 *PROFIL PEMANCING*\n\n` +
          `> *Level:* ${p.level} (${p.exp}/${needExp(p.level)} EXP)\n` +
          `> *Saldo:* ${fmtMoney(p.money)}\n` +
          `> *Tas Ikan:* ${p.bag.length} | *Total Tangkap:* ${p.totalCaught}\n` +
          `> *Pulau:* ${ISLANDS[p.island]?.name || p.island}\n` +
          `> *Rod:* ${rodDef.name} (Lv.${rodState.level})${ench ? ` [${ench.name}]` : ""}\n` +
          `> *FishBook:* ${p.fishBook.length} | *Mutasi:* ${p.mutBook.length}\n` +
          `> *Upgrades:* Luck Lv.${p.upgrades.luck || 0}, Sell Lv.${p.upgrades.sell || 0}`
      );
    }

    if (sub === "fishbook") {
      if (!p.fishBook.length) return m.reply(`📖 FishBook masih kosong. Ketik \`${prefix}fisht mancing\`.`);
      return m.reply(`📖 *FISH BOOK (${p.fishBook.length})*\n\n${p.fishBook.map((x) => `• ${x}`).join("\n")}`);
    }

    if (sub === "mutbook") {
      if (!p.mutBook.length) return m.reply("🧬 Mutation Book masih kosong.");
      return m.reply(`🧬 *MUTATION BOOK (${p.mutBook.length})*\n\n${p.mutBook.map((x) => `• ${x}`).join("\n")}`);
    }

    if (sub === "travel") {
      if (!arg1) {
        const list = Object.entries(ISLANDS)
          .map(([k, v]) => `• \`${k}\` — *${v.name}* (${v.fish.length} ikan)${k === p.island ? " ✅" : ""}`)
          .join("\n");
        return m.reply(`🏝️ *DAFTAR PULAU*\n\n${list}\n\n> Ketik \`${prefix}fisht travel <kode>\``);
      }
      if (!ISLANDS[arg1]) return m.reply(`❌ Pulau \`${arg1}\` tidak ditemukan.`);
      if (p.island === arg1) return m.reply(`_Kamu sudah berada di ${ISLANDS[arg1].name}!_`);
      p.island = arg1;
      saveProfile(m.sender, p);
      return m.reply(`⛵ Pindah ke *${ISLANDS[arg1].name}* (${ISLANDS[arg1].fish.length} jenis ikan)!`);
    }

    if (sub === "shop" || sub === "rods") {
      const list = Object.entries(RODS)
        .map(([k, r]) => {
          const owned = Boolean(p.rods[k]);
          const active = p.rod === k ? " ✅" : owned ? " _(Dimiliki)_" : "";
          return `• \`${k}\` — *${r.name}* (${r.price ? fmtMoney(r.price) : "Gratis"} | Combo ${r.combo}x)${active}`;
        })
        .join("\n");
      return m.reply(`🛒 *TOKO ROD FISHIT*\n\n${list}\n\n> Beli: \`${prefix}fisht buy <kode>\` | Pakai: \`${prefix}fisht equip <kode>\``);
    }

    if (sub === "buy") {
      const r = RODS[arg1];
      if (!r) return m.reply(`❌ Rod \`${arg1}\` tidak ditemukan. Cek \`${prefix}fisht shop\`.`);
      if (p.rods[arg1]) return m.reply(`_Kamu sudah memiliki ${r.name}!_`);
      if (p.money < r.price) return m.reply(`❌ Saldo kurang! Butuh *${fmtMoney(r.price)}*.`);
      p.money -= r.price;
      p.rods[arg1] = { level: 1, enchant: null };
      p.rod = arg1;
      saveProfile(m.sender, p);
      return m.reply(`✅ Berhasil membeli & memasang *${r.name}*!`);
    }

    if (sub === "equip") {
      if (!p.rods[arg1]) return m.reply(`❌ Kamu belum memiliki rod \`${arg1}\`.`);
      p.rod = arg1;
      saveProfile(m.sender, p);
      return m.reply(`🎣 Rod aktif diganti ke *${RODS[arg1]?.name || arg1}*!`);
    }

    if (sub === "rodup") {
      const cost = 500 * rodState.level;
      if (rodState.level >= 20) return m.reply("⚠️ Rod sudah mencapai level maksimal (Lv.20)!");
      if (p.money < cost) return m.reply(`❌ Butuh *${fmtMoney(cost)}* untuk upgrade rod.`);
      p.money -= cost;
      rodState.level += 1;
      p.rods[p.rod] = rodState;
      saveProfile(m.sender, p);
      return m.reply(`⬆️ *${rodDef.name}* naik ke *Lv.${rodState.level}*! (+3% Luck)`);
    }

    if (sub === "enchants") {
      const list = Object.entries(ENCHANTS)
        .map(([k, e]) => `• \`${k}\` — *${e.name}* (${fmtMoney(e.cost)}) — _${e.desc}_`)
        .join("\n");
      return m.reply(`✨ *DAFTAR ENCHANTMENT*\n\n${list}\n\n> Pasang: \`${prefix}fisht enchant <kode>\``);
    }

    if (sub === "enchant") {
      const e = ENCHANTS[arg1];
      if (!e) return m.reply(`❌ Enchant tidak ada. Cek \`${prefix}fisht enchants\`.`);
      if (p.money < e.cost) return m.reply(`❌ Butuh *${fmtMoney(e.cost)}*.`);
      p.money -= e.cost;
      rodState.enchant = arg1;
      p.rods[p.rod] = rodState;
      saveProfile(m.sender, p);
      return m.reply(`✨ Enchant *${e.name}* terpasang di *${rodDef.name}*!`);
    }

    if (sub === "upgrade") {
      if (!["luck", "sell"].includes(arg1)) {
        return m.reply(`⬆️ *UPGRADE PASIF*\n> \`${prefix}fisht upgrade luck\` (Lv.${p.upgrades.luck || 0}, biaya ${fmtMoney(1000 * ((p.upgrades.luck || 0) + 1))})\n> \`${prefix}fisht upgrade sell\` (Lv.${p.upgrades.sell || 0}, biaya ${fmtMoney(1000 * ((p.upgrades.sell || 0) + 1))})`);
      }
      const lvl = p.upgrades[arg1] || 0;
      const cost = 1000 * (lvl + 1);
      if (p.money < cost) return m.reply(`❌ Butuh *${fmtMoney(cost)}*.`);
      p.money -= cost;
      p.upgrades[arg1] = lvl + 1;
      saveProfile(m.sender, p);
      return m.reply(`⬆️ Upgrade *${arg1.toUpperCase()}* naik ke *Lv.${lvl + 1}*!`);
    }

    if (sub === "daily") {
      const wait = p.lastDaily + 24 * 3600 * 1000 - Date.now();
      if (wait > 0) {
        return m.reply(`⏳ Daily sudah diambil. Tunggu *${Math.ceil(wait / 3600000)} jam* lagi.`);
      }
      const reward = 1000 + p.level * 250;
      p.money += reward;
      p.lastDaily = Date.now();
      saveProfile(m.sender, p);
      return m.reply(`🎁 *DAILY FISHIT!*\n> +${fmtMoney(reward)}\n> Saldo: *${fmtMoney(p.money)}*`);
    }

    if (sub === "top") {
      const rows = allStmt
        .all()
        .map((r) => {
          try {
            const d = JSON.parse(r.data);
            return { jid: r.jid, level: d.level || 1, money: d.money || 0 };
          } catch {
            return null;
          }
        })
        .filter(Boolean)
        .sort((a, b) => b.level - a.level || b.money - a.money)
        .slice(0, 10);
      if (!rows.length) return m.reply("🏆 Belum ada data pemancing.");
      const lines = rows.map((r, i) => `${i + 1}. @${r.jid.split("@")[0]} — Lv.${r.level} (${fmtMoney(r.money)})`);
      return m.reply(`🏆 *TOP PEMANCING*\n\n${lines.join("\n")}`, { mentions: rows.map((r) => r.jid) });
    }

    return m.reply(`❓ Sub-perintah \`${sub}\` tidak dikenal. Ketik \`${prefix}fisht help\`.`);
  },
};

export default fisht;

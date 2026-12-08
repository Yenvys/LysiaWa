import db from "../database.js";
import { normJid } from "../utils.js";
import { resolveRpgJid } from "./schema.js";

// Inisialisasi tabel keluarga di SQLite
db.exec(`
  CREATE TABLE IF NOT EXISTS rpg_families (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    partnerA TEXT NOT NULL UNIQUE,
    partnerB TEXT NOT NULL UNIQUE,
    marriedAt INTEGER NOT NULL,
    affection INTEGER DEFAULT 0,
    houseLevel INTEGER DEFAULT 0,
    treasury INTEGER DEFAULT 0,
    lastDate INTEGER DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS rpg_family_children (
    childJid TEXT PRIMARY KEY,
    familyId INTEGER NOT NULL,
    adoptedAt INTEGER NOT NULL,
    FOREIGN KEY (familyId) REFERENCES rpg_families(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_rpg_fam_a ON rpg_families(partnerA);
  CREATE INDEX IF NOT EXISTS idx_rpg_fam_b ON rpg_families(partnerB);
  CREATE INDEX IF NOT EXISTS idx_rpg_fam_child ON rpg_family_children(familyId);
`);

export const MARRIAGE_COST = 15000;
export const ADOPTION_COST = 3000;
export const MAX_CHILDREN = 3;
export const DATE_COOLDOWN_MS = 20 * 60 * 1000; // 20 menit
export const DATE_COST = 500;
export const DATE_STAMINA_COST = 15;

export const HOUSE_TIERS = [
  { level: 0, emoji: "🏠", name: "Kamar Kos", cost: 0, sleepCooldownMin: 60, desc: "Sederhana tapi hangat, cukup buat mulai bareng." },
  { level: 1, emoji: "🏡", name: "Kontrakan Nyaman", cost: 35000, sleepCooldownMin: 45, desc: "Ada dapur & ruang tamu, tidur lebih nyenyak (-25% cooldown tidur)." },
  { level: 2, emoji: "🏘️", name: "Rumah Cluster", cost: 120000, sleepCooldownMin: 30, desc: "Lingkungan aman & adem, stamina cepat pulih (-50% cooldown tidur)." },
  { level: 3, emoji: "🏰", name: "Villa Mewah", cost: 350000, sleepCooldownMin: 20, desc: "Kolam renang & pemandangan kota, istirahat super cepat (-67% cooldown tidur)." },
];

export const AFFECTION_LEVELS = [
  { level: 1, minXp: 0, title: "Pengantin Baru", workBonusPct: 5 },
  { level: 2, minXp: 100, title: "Serasi", workBonusPct: 9 },
  { level: 3, minXp: 250, title: "Harmonis", workBonusPct: 13 },
  { level: 4, minXp: 450, title: "Kompak Banget", workBonusPct: 17 },
  { level: 5, minXp: 750, title: "Couple Goals", workBonusPct: 22 },
];

export const DATE_SCENARIOS = [
  {
    prompt: "Malam minggu tiba! Pasanganmu lagi pengen quality time santai. Ajak ke mana?",
    options: [
      { label: "Makan ramen hangat di 7Night lalu jalan santai", affMin: 45, affMax: 65, exp: 45, feedback: "Obrolan mengalir sampai lupa waktu! Suasana super hangat & romantis." },
      { label: "Nonton film di bioskop terdekat", affMin: 25, affMax: 40, exp: 30, feedback: "Filmnya seru, pasanganmu senang banget ditemani." },
      { label: "Main HP masing-masing di ruang tamu", affMin: 5, affMax: 12, exp: 10, feedback: "Kurang interaksi nih, pasanganmu cuma senyum tipis." },
    ],
  },
  {
    prompt: "Pasanganmu kelihatan capek banget habis lembur kerja. Apa yang kamu lakukan?",
    options: [
      { label: "Buatkan ocha hangat, pijat bahu & dengarkan ceritanya", affMin: 45, affMax: 65, exp: 45, feedback: "Pasanganmu langsung merasa dihargai & semangat lagi!" },
      { label: "Pesanin makanan favoritnya lewat kurir", affMin: 25, affMax: 40, exp: 30, feedback: "Perhatian yang manis! Mood pasanganmu membaik." },
      { label: "Bilang 'sabar ya' lalu langsung tidur duluan", affMin: 5, affMax: 12, exp: 10, feedback: "Agak cuek sih, tapi untung pasanganmu orangnya sabar." },
    ],
  },
  {
    prompt: "Hari gajian! Kalian belanja bulanan bareng di supermarket. Strategi belanjamu?",
    options: [
      { label: "Catat kebutuhan pokok dulu, lalu sisihkan buat jajan berdua", affMin: 40, affMax: 60, exp: 45, feedback: "Kompak banget atur keuangan! Makin klop jadi tim rumah tangga." },
      { label: "Bagi tugas ambil barang biar cepat selesai", affMin: 25, affMax: 38, exp: 30, feedback: "Efisien dan rapi, pulang masih sempat ngopi bareng." },
      { label: "Borong camilan impulsif tanpa diskusi dulu", affMin: 6, affMax: 14, exp: 10, feedback: "Kena tatapan tajam di kasir, untung akhirnya ketawa bareng." },
    ],
  },
  {
    prompt: "Kalian memutuskan masak makan malam sendiri di rumah. Peranmu di dapur?",
    options: [
      { label: "Bagi tugas: satu masak, satu bantu potong bahan & bereskan", affMin: 45, affMax: 65, exp: 45, feedback: "Masakannya enak banget dan dapurnya tetap rapi!" },
      { label: "Jadi pencicip rasa & siapin meja makan", affMin: 25, affMax: 38, exp: 28, feedback: "Meja tertata estetik, makan malam terasa spesial." },
      { label: "Cuma duduk nunggu sambil nanya 'udah matang belum?'", affMin: 5, affMax: 12, exp: 10, feedback: "Hampir disuruh cuci piring seminggu penuh tuh!" },
    ],
  },
  {
    prompt: "Hujan sore-sore bikin suasana syahdu. Ide quality time spontan?",
    options: [
      { label: "Bikin kopi susu bareng sambil rencanakan target liburan", affMin: 45, affMax: 65, exp: 45, feedback: "Deep talk yang bikin hubungan kalian makin kuat!" },
      { label: "Main boardgame / catur santai berdua", affMin: 25, affMax: 40, exp: 30, feedback: "Seru banget walaupun sempat debat kecil soal aturan main." },
      { label: "Scroll medsos sendiri di pojok ruangan", affMin: 5, affMax: 12, exp: 10, feedback: "Sayang banget suasananya lewat begitu saja." },
    ],
  },
];

export function pickDateScenario() {
  const raw = DATE_SCENARIOS[Math.floor(Math.random() * DATE_SCENARIOS.length)];
  const shuffled = [...raw.options].sort(() => Math.random() - 0.5);
  const keys = ["a", "b", "c"];
  return {
    prompt: raw.prompt,
    options: shuffled.map((o, i) => ({ ...o, key: keys[i] })),
  };
}

export function getAffectionInfo(affectionXp = 0) {
  const xp = Math.max(0, Number(affectionXp) || 0);
  let current = AFFECTION_LEVELS[0];
  let next = null;
  for (let i = 0; i < AFFECTION_LEVELS.length; i++) {
    if (xp >= AFFECTION_LEVELS[i].minXp) {
      current = AFFECTION_LEVELS[i];
      next = AFFECTION_LEVELS[i + 1] || null;
    }
  }
  return { ...current, xp, next };
}

export function getHouseInfo(houseLevel = 0) {
  const idx = Math.max(0, Math.min(HOUSE_TIERS.length - 1, Number(houseLevel) || 0));
  return {
    ...HOUSE_TIERS[idx],
    next: HOUSE_TIERS[idx + 1] || null,
  };
}

const stmts = {
  getByPartner: db.prepare("SELECT * FROM rpg_families WHERE partnerA = ? OR partnerB = ?"),
  getById: db.prepare("SELECT * FROM rpg_families WHERE id = ?"),
  getChildRecord: db.prepare("SELECT * FROM rpg_family_children WHERE childJid = ?"),
  getChildren: db.prepare("SELECT * FROM rpg_family_children WHERE familyId = ? ORDER BY adoptedAt ASC"),
  createFamily: db.prepare(`
    INSERT INTO rpg_families (partnerA, partnerB, marriedAt, affection, houseLevel, treasury, lastDate)
    VALUES (?, ?, ?, 0, 0, 0, 0)
  `),
  updateFamily: db.prepare(`
    UPDATE rpg_families
    SET affection = ?, houseLevel = ?, treasury = ?, lastDate = ?
    WHERE id = ?
  `),
  deleteChildrenByFamily: db.prepare("DELETE FROM rpg_family_children WHERE familyId = ?"),
  deleteFamily: db.prepare("DELETE FROM rpg_families WHERE id = ?"),
  addChild: db.prepare("INSERT INTO rpg_family_children (childJid, familyId, adoptedAt) VALUES (?, ?, ?)"),
  removeChild: db.prepare("DELETE FROM rpg_family_children WHERE childJid = ?"),
};

function hydrateFamily(row) {
  if (!row) return null;
  const children = stmts.getChildren.all(row.id);
  return {
    id: row.id,
    partnerA: row.partnerA,
    partnerB: row.partnerB,
    marriedAt: Number(row.marriedAt) || 0,
    affection: Number(row.affection) || 0,
    houseLevel: Number(row.houseLevel) || 0,
    treasury: Number(row.treasury) || 0,
    lastDate: Number(row.lastDate) || 0,
    children,
  };
}

export function getMarriageByJid(rawJid) {
  const jid = resolveRpgJid(rawJid);
  if (!jid) return null;
  return hydrateFamily(stmts.getByPartner.get(jid, jid));
}

export function getChildFamilyByJid(rawJid) {
  const jid = resolveRpgJid(rawJid);
  if (!jid) return null;
  const rec = stmts.getChildRecord.get(jid);
  if (!rec) return null;
  return hydrateFamily(stmts.getById.get(rec.familyId));
}

export function getFamilyContext(rawJid) {
  const jid = resolveRpgJid(rawJid);
  const marriage = getMarriageByJid(jid);
  const parentFamily = getChildFamilyByJid(jid);
  const primaryFamily = marriage || parentFamily;

  const spouseJid = marriage
    ? normJid(marriage.partnerA) === normJid(jid)
      ? marriage.partnerB
      : marriage.partnerA
    : null;

  return {
    jid,
    marriage,
    spouseJid,
    parentFamily,
    primaryFamily,
  };
}

export function getFamilyBuffs(rawJid) {
  const ctx = getFamilyContext(rawJid);
  if (!ctx.primaryFamily) {
    return {
      hasFamily: false,
      isMarried: false,
      spouseJid: null,
      workBonusPct: 0,
      sleepCooldownMs: 60 * 60 * 1000,
      house: getHouseInfo(0),
      affection: null,
      family: null,
    };
  }

  // Ambil rumah terbaik antara keluarga sendiri (jika menikah) atau keluarga orang tua
  const houseLevel = Math.max(ctx.marriage?.houseLevel ?? 0, ctx.parentFamily?.houseLevel ?? 0);
  const house = getHouseInfo(houseLevel);
  const affection = ctx.marriage ? getAffectionInfo(ctx.marriage.affection) : null;
  const workBonusPct = affection ? affection.workBonusPct : 5; // Anak adopsi dapat +5% semangat

  return {
    hasFamily: true,
    isMarried: Boolean(ctx.marriage),
    spouseJid: ctx.spouseJid,
    workBonusPct,
    sleepCooldownMs: house.sleepCooldownMin * 60 * 1000,
    house,
    affection,
    family: ctx.primaryFamily,
  };
}

export function areSameFamily(rawJid1, rawJid2) {
  const a = getFamilyContext(rawJid1);
  const b = getFamilyContext(rawJid2);
  const idsA = new Set([a.marriage?.id, a.parentFamily?.id].filter(Boolean));
  const idsB = new Set([b.marriage?.id, b.parentFamily?.id].filter(Boolean));
  for (const id of idsA) {
    if (idsB.has(id)) return true;
  }
  return false;
}

export function createMarriage(jidA, jidB) {
  const a = resolveRpgJid(jidA);
  const b = resolveRpgJid(jidB);
  const info = stmts.createFamily.run(a, b, Date.now());
  return hydrateFamily(stmts.getById.get(info.lastInsertRowid));
}

export function saveFamily(fam) {
  stmts.updateFamily.run(
    Math.max(0, Math.floor(Number(fam.affection) || 0)),
    Math.max(0, Math.min(HOUSE_TIERS.length - 1, Math.floor(Number(fam.houseLevel) || 0))),
    Math.max(0, Math.floor(Number(fam.treasury) || 0)),
    Number(fam.lastDate) || 0,
    fam.id
  );
  return hydrateFamily(stmts.getById.get(fam.id));
}

export function dissolveMarriage(familyId) {
  const tx = db.transaction((id) => {
    stmts.deleteChildrenByFamily.run(id);
    stmts.deleteFamily.run(id);
  });
  tx(familyId);
}

export function adoptChild(familyId, childJid) {
  const clean = resolveRpgJid(childJid);
  stmts.addChild.run(clean, familyId, Date.now());
  return hydrateFamily(stmts.getById.get(familyId));
}

export function removeChild(childJid) {
  const clean = resolveRpgJid(childJid);
  stmts.removeChild.run(clean);
}

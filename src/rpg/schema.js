import db, { getLidMapping } from "../database.js";
import fs from "node:fs";
import path from "node:path";
import { DATA_ROOT, STORAGE_DIR } from "../paths.js";
import { normJid } from "../utils.js";

// Inisialisasi tabel rpg_users & rpg_stocks di SQLite
db.exec(`
  CREATE TABLE IF NOT EXISTS rpg_users (
    noWa TEXT PRIMARY KEY,
    yen INTEGER DEFAULT 10000,
    bank INTEGER DEFAULT 0,
    level INTEGER DEFAULT 1,
    exp INTEGER DEFAULT 0,
    stamina INTEGER DEFAULT 100,
    pekerjaan TEXT DEFAULT 'Pengangguran',
    statusBermain TEXT DEFAULT 'bebas',
    lastKerja INTEGER DEFAULT 0,
    lastDaily INTEGER DEFAULT 0,
    lastTidur INTEGER DEFAULT 0,
    lastNgulik INTEGER DEFAULT 0,
    lastRegen INTEGER DEFAULT 0,
    inventory TEXT DEFAULT '{"onigiri":0,"ramen":0,"matcha":0,"ocha":0}',
    lastRob INTEGER DEFAULT 0,
    lastRobbed INTEGER DEFAULT 0,
    lastSidejob INTEGER DEFAULT 0,
    business TEXT DEFAULT '{}',
    stocks TEXT DEFAULT '{}'
  );
  CREATE INDEX IF NOT EXISTS idx_rpg_nowa ON rpg_users(noWa);

  CREATE TABLE IF NOT EXISTS rpg_stocks (
    symbol TEXT PRIMARY KEY,
    price INTEGER NOT NULL,
    prevPrice INTEGER NOT NULL,
    updatedAt INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS rpg_market_news (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    symbol TEXT NOT NULL,
    sentiment TEXT NOT NULL,
    headline TEXT NOT NULL,
    hint TEXT NOT NULL,
    updatedAt INTEGER NOT NULL
  );
`);

// Migrasi kolom baru untuk database rpg_users yang sudah ada sebelumnya
const existingCols = new Set(db.prepare("PRAGMA table_info(rpg_users)").all().map((c) => c.name));
const extraColumns = [
  ["lastRob", "INTEGER DEFAULT 0"],
  ["lastRobbed", "INTEGER DEFAULT 0"],
  ["lastSidejob", "INTEGER DEFAULT 0"],
  ["business", "TEXT DEFAULT '{}'"],
  ["stocks", "TEXT DEFAULT '{}'"],
];
for (const [col, def] of extraColumns) {
  if (!existingCols.has(col)) {
    db.exec(`ALTER TABLE rpg_users ADD COLUMN ${col} ${def}`);
  }
}

const stmts = {
  getUser: db.prepare("SELECT * FROM rpg_users WHERE noWa = ?"),
  getAllUsers: db.prepare("SELECT * FROM rpg_users"),
  saveUser: db.prepare(`
    INSERT OR REPLACE INTO rpg_users (
      noWa, yen, bank, level, exp, stamina, pekerjaan, statusBermain,
      lastKerja, lastDaily, lastTidur, lastNgulik, lastRegen, inventory,
      lastRob, lastRobbed, lastSidejob, business, stocks
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `),
  deleteMany: db.prepare("DELETE FROM rpg_users"),
  getContactName: db.prepare("SELECT pushname FROM contacts WHERE jid = ?"),
};

// Migrasi otomatis data lama dari rpg_db.json jika ada
try {
  const candidates = [path.join(DATA_ROOT, "rpg_db.json"), path.join(STORAGE_DIR, "rpg_db.json")];
  const oldDbPath = candidates.find((p) => fs.existsSync(p));
  if (oldDbPath) {
    const raw = fs.readFileSync(oldDbPath, "utf-8");
    const list = JSON.parse(raw);
    if (Array.isArray(list) && list.length > 0) {
      const migrateTx = db.transaction((users) => {
        for (const u of users) {
          if (!u.noWa) continue;
          stmts.saveUser.run(
            u.noWa,
            u.yen ?? 10000,
            u.bank ?? 0,
            u.level ?? 1,
            u.exp ?? 0,
            u.stamina ?? 100,
            u.pekerjaan ?? "Pengangguran",
            u.statusBermain ?? "bebas",
            u.lastKerja ?? 0,
            u.lastDaily ?? 0,
            u.lastTidur ?? 0,
            u.lastNgulik ?? 0,
            u.lastRegen ?? Date.now(),
            typeof u.inventory === "object" ? JSON.stringify(u.inventory) : u.inventory || "{}",
            u.lastRob ?? 0,
            u.lastRobbed ?? 0,
            u.lastSidejob ?? 0,
            typeof u.business === "object" ? JSON.stringify(u.business) : u.business || "{}",
            typeof u.stocks === "object" ? JSON.stringify(u.stocks) : u.stocks || "{}"
          );
        }
      });
      migrateTx(list);
      console.log(`[RPG_MIGRATION] Berhasil migrasi ${list.length} pengguna RPG ke SQLite.`);
      fs.renameSync(oldDbPath, `${oldDbPath}.bak`);
    }
  }
} catch (e) {
  console.error("[RPG_MIGRATION_ERR]", e.message);
}

const parseJsonObject = (raw, fallback) => {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) return raw;
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
    } catch {}
  }
  return { ...fallback };
};

export function resolveRpgJid(rawJid) {
  if (!rawJid) return "";
  let jid = String(rawJid).trim();
  if (jid.endsWith("@lid")) {
    const mapped = getLidMapping(jid);
    if (mapped) jid = mapped;
  }
  return jid.replace(/:\d+@/, "@");
}

export function resolveSingleTarget(m, args = []) {
  if (m.quoted?.sender) return resolveRpgJid(m.quoted.sender);
  if (m.mentionedJid?.length) return resolveRpgJid(m.mentionedJid[0]);
  const numArg = args.find((a) => /^@?\d{7,}$/.test(String(a || "").replace(/[^0-9@]/g, "")));
  if (numArg) {
    const digits = numArg.replace(/[^0-9]/g, "");
    if (digits.length >= 7) return `${digits}@s.whatsapp.net`;
  }
  return "";
}

export function parseAmountArg(args = [], targetJid = "") {
  const targetNum = normJid(targetJid);
  for (const raw of args) {
    const clean = String(raw || "").trim().toLowerCase();
    if (!clean) continue;
    if (clean === "all") return "all";
    if (clean.startsWith("@")) continue;
    if (/^-\d/.test(clean)) return null;
    const digits = clean.replace(/[^0-9]/g, "");
    if (!digits) continue;
    if (targetNum && digits === targetNum) continue;
    const n = parseInt(digits, 10);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return null;
}

export function getContactDisplayName(jid) {
  if (!jid) return "Anonim";
  const row = stmts.getContactName.get(jid);
  const name = row?.pushname?.trim();
  if (name && name.toLowerCase() !== "unknown") return name;
  return normJid(jid) || "Anonim";
}

class UserRPG {
  constructor(data = {}) {
    this.noWa = data.noWa;
    this.yen = Number(data.yen ?? 10000);
    this.bank = Number(data.bank ?? 0);
    this.level = Number(data.level ?? 1);
    this.exp = Number(data.exp ?? 0);
    this.stamina = Number(data.stamina ?? 100);
    this.pekerjaan = data.pekerjaan ?? "Pengangguran";
    this.statusBermain = data.statusBermain ?? "bebas";
    this.lastKerja = Number(data.lastKerja ?? 0);
    this.lastDaily = Number(data.lastDaily ?? 0);
    this.lastTidur = Number(data.lastTidur ?? 0);
    this.lastNgulik = Number(data.lastNgulik ?? 0);
    this.lastRegen = Number(data.lastRegen ?? Date.now());
    this.lastRob = Number(data.lastRob ?? 0);
    this.lastRobbed = Number(data.lastRobbed ?? 0);
    this.lastSidejob = Number(data.lastSidejob ?? 0);
    this.inventory = parseJsonObject(data.inventory, { onigiri: 0, ramen: 0, matcha: 0, ocha: 0 });
    this.business = parseJsonObject(data.business, {});
    this.stocks = parseJsonObject(data.stocks, {});
  }

  async save() {
    if (!this.noWa) return;
    stmts.saveUser.run(
      this.noWa,
      Math.max(0, Math.floor(Number(this.yen) || 0)),
      Math.max(0, Math.floor(Number(this.bank) || 0)),
      Math.max(1, Math.floor(Number(this.level) || 1)),
      Math.max(0, Math.floor(Number(this.exp) || 0)),
      Math.max(0, Math.min(100, Math.floor(Number(this.stamina) || 0))),
      this.pekerjaan || "Pengangguran",
      this.statusBermain || "bebas",
      Number(this.lastKerja) || 0,
      Number(this.lastDaily) || 0,
      Number(this.lastTidur) || 0,
      Number(this.lastNgulik) || 0,
      Number(this.lastRegen) || Date.now(),
      JSON.stringify(this.inventory || {}),
      Number(this.lastRob) || 0,
      Number(this.lastRobbed) || 0,
      Number(this.lastSidejob) || 0,
      JSON.stringify(this.business || {}),
      JSON.stringify(this.stocks || {})
    );
  }

  static async findOne(query) {
    if (!query?.noWa) return null;
    const row = stmts.getUser.get(query.noWa);
    return row ? new UserRPG(row) : null;
  }

  static async findByAnyJid(rawJid) {
    if (!rawJid) return null;
    const resolved = resolveRpgJid(rawJid);
    const direct = stmts.getUser.get(resolved) || stmts.getUser.get(rawJid);
    if (direct) return new UserRPG(direct);

    const targetNum = normJid(resolved);
    if (!targetNum) return null;
    const all = stmts.getAllUsers.all();
    const matched = all.find((r) => normJid(r.noWa) === targetNum);
    return matched ? new UserRPG(matched) : null;
  }

  static async findAll() {
    return stmts.getAllUsers.all().map((row) => new UserRPG(row));
  }

  static async deleteMany() {
    stmts.deleteMany.run();
  }
}

export default UserRPG;

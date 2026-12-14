import fs from "node:fs";
import path from "node:path";
import DATA_PATHS from "../../paths.js";
import { normJid } from "../../utils.js";
import { normalizePhone } from "./contacts.js";

const SPONSOR_DIR = DATA_PATHS.sponsorDir;
const CONFIG_PATH = DATA_PATHS.sponsorConfig;
const ATTACHMENTS_DIR = DATA_PATHS.sponsorAttachmentsDir;

function getEnvDefaults() {
  return {
    adminNumbers: [],
    waMessage: "",
    contacts: [],
    attachment: null,
    delays: {
      waDelayMinSec: Number(process.env.WA_DELAY_MIN_SEC || 12),
      waDelayMaxSec: Number(process.env.WA_DELAY_MAX_SEC || 25),
      waBatchSize: Number(process.env.WA_BATCH_SIZE || 20),
      waBatchPauseSec: Number(process.env.WA_BATCH_PAUSE_SEC || 120),
    },
  };
}

let cachedConfig = null;

function sanitizeContacts(rawContacts) {
  if (!Array.isArray(rawContacts)) return [];
  const out = [];
  const seen = new Set();
  for (const c of rawContacts) {
    const wa = normalizePhone(c?.whatsapp);
    if (!wa || seen.has(wa)) continue;
    seen.add(wa);
    out.push({
      id: `c_${out.length + 1}`,
      nama: String(c?.nama || "").trim(),
      perusahaan: String(c?.perusahaan || "").trim(),
      whatsapp: wa,
    });
  }
  return out;
}

function mergeWithDefaults(raw = {}) {
  const def = getEnvDefaults();
  return {
    adminNumbers: Array.isArray(raw.adminNumbers)
      ? [...new Set(raw.adminNumbers.map(normalizePhone).filter(Boolean))]
      : [],
    waMessage: typeof raw.waMessage === "string" ? raw.waMessage : def.waMessage,
    contacts: sanitizeContacts(raw.contacts),
    attachment: raw.attachment || null,
    delays: {
      waDelayMinSec: Number(raw.delays?.waDelayMinSec) || def.delays.waDelayMinSec,
      waDelayMaxSec: Number(raw.delays?.waDelayMaxSec) || def.delays.waDelayMaxSec,
      waBatchSize: Number(raw.delays?.waBatchSize) || def.delays.waBatchSize,
      waBatchPauseSec: Number(raw.delays?.waBatchPauseSec) || def.delays.waBatchPauseSec,
    },
  };
}

export function loadConfig() {
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf-8"));
      cachedConfig = mergeWithDefaults(parsed);
      return cachedConfig;
    }
  } catch (err) {
    console.error("[SPONSOR_STORE] Gagal membaca config, memakai default:", err.message);
  }
  cachedConfig = mergeWithDefaults({});
  return cachedConfig;
}

export function getConfig() {
  if (!cachedConfig) return loadConfig();
  return cachedConfig;
}

export function saveConfig(updater) {
  const current = getConfig();
  const next = typeof updater === "function" ? updater(current) || current : { ...current, ...updater };
  cachedConfig = mergeWithDefaults(next);

  fs.mkdirSync(SPONSOR_DIR, { recursive: true });
  const tmpPath = `${CONFIG_PATH}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(cachedConfig, null, 2), "utf-8");
  fs.renameSync(tmpPath, CONFIG_PATH);
  return cachedConfig;
}

export function getEnvAdminNumbers() {
  const raw = String(process.env.SPONSOR_ADMIN_NUMBERS || process.env.ADMIN_NUMBERS || "");
  if (!raw.trim()) return [];
  return [...new Set(raw.split(/[\s,;]+/).map(normalizePhone).filter(Boolean))];
}

export function getAllowedAdminNumbers() {
  const cfg = getConfig();
  return [...new Set([...getEnvAdminNumbers(), ...(cfg.adminNumbers || [])])];
}

export function isSponsorAuthorized(m) {
  if (m?.isOwner) return true;
  const senderPhone = normalizePhone(normJid(m?.sender || ""));
  if (!senderPhone) return false;
  return getAllowedAdminNumbers().includes(senderPhone);
}

export function addAdminNumber(rawPhone) {
  const phone = normalizePhone(rawPhone);
  if (!phone) throw new Error("Nomor admin tidak valid (gunakan format 628xxx atau 08xxx).");
  saveConfig((cfg) => {
    if (!cfg.adminNumbers.includes(phone)) cfg.adminNumbers.push(phone);
    return cfg;
  });
  return phone;
}

export function removeAdminNumber(rawPhone) {
  const phone = normalizePhone(rawPhone);
  if (!phone) throw new Error("Nomor admin tidak valid.");
  const inEnv = getEnvAdminNumbers().includes(phone);
  let existed = false;
  saveConfig((cfg) => {
    const before = cfg.adminNumbers.length;
    cfg.adminNumbers = cfg.adminNumbers.filter((n) => n !== phone);
    existed = cfg.adminNumbers.length < before;
    return cfg;
  });
  return { phone, removed: existed, stillInEnv: inEnv };
}

export function setStoredContacts(contacts, { append = false } = {}) {
  const cfg = getConfig();
  const base = append ? [...cfg.contacts] : [];
  const seen = new Set(base.map((c) => c.whatsapp));

  let added = 0;
  for (const c of contacts) {
    const wa = normalizePhone(c.whatsapp);
    if (!wa || seen.has(wa)) continue;
    seen.add(wa);
    base.push({
      id: `c_${base.length + 1}`,
      nama: String(c.nama || "").trim(),
      perusahaan: String(c.perusahaan || "").trim(),
      whatsapp: wa,
    });
    added++;
  }

  saveConfig((state) => {
    state.contacts = base;
    return state;
  });

  return { total: base.length, added };
}

export function clearStoredContacts() {
  saveConfig((state) => {
    state.contacts = [];
    return state;
  });
}

export function removeStoredContact(target) {
  const raw = String(target || "").trim();
  const cfg = getConfig();
  if (!cfg.contacts.length) return { removed: null, total: 0 };

  let removeIdx = -1;
  if (/^\d+$/.test(raw) && Number(raw) >= 1 && Number(raw) <= cfg.contacts.length) {
    removeIdx = Number(raw) - 1;
  } else {
    const normPhone = normalizePhone(raw);
    removeIdx = cfg.contacts.findIndex((c) => normPhone && c.whatsapp === normPhone);
  }

  if (removeIdx === -1) return { removed: null, total: cfg.contacts.length };

  const removed = cfg.contacts[removeIdx];
  const next = cfg.contacts
    .filter((_, idx) => idx !== removeIdx)
    .map((c, idx) => ({ ...c, id: `c_${idx + 1}` }));

  saveConfig((state) => {
    state.contacts = next;
    return state;
  });

  return { removed, total: next.length };
}

export function saveAttachmentFile({ buffer, fileName, mimetype }) {
  if (!buffer?.length) throw new Error("Berkas lampiran kosong.");
  fs.mkdirSync(ATTACHMENTS_DIR, { recursive: true });

  const old = getConfig().attachment;
  const safeName =
    String(fileName || "proposal.pdf")
      .replace(/[\\/:*?"<>|]/g, "_")
      .trim() || "proposal.pdf";
  const savedFileName = `${Date.now()}_${safeName}`;
  const savedPath = path.join(ATTACHMENTS_DIR, savedFileName);

  fs.writeFileSync(savedPath, buffer);

  if (old?.savedPath && old.savedPath !== savedPath) {
    try {
      fs.rmSync(old.savedPath, { force: true });
    } catch {}
  }

  const meta = {
    fileName: safeName,
    mimetype: mimetype || "application/pdf",
    savedPath,
    size: buffer.length,
  };

  saveConfig((state) => {
    state.attachment = meta;
    return state;
  });

  return meta;
}

export function loadAttachmentForSend() {
  const meta = getConfig().attachment;
  if (!meta?.savedPath || !fs.existsSync(meta.savedPath)) return null;
  return {
    fileName: meta.fileName,
    mimetype: meta.mimetype,
    buffer: fs.readFileSync(meta.savedPath),
  };
}

export function clearAttachmentFile() {
  const old = getConfig().attachment;
  if (old?.savedPath) {
    try {
      fs.rmSync(old.savedPath, { force: true });
    } catch {}
  }
  saveConfig((state) => {
    state.attachment = null;
    return state;
  });
}

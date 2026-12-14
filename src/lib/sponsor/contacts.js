const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/i;
const INLINE_EMAIL_RE = /[^\s@,;<>()]+@[^\s@,;<>()]+\.[^\s@,;<>()]{2,}/gi;
const INLINE_PHONE_RE = /(?:\+?62[\s\-]?|0)[1-9](?:[\d\-().]| (?!\+?62[\s\-]?[1-9]|0[1-9]\d{4})){6,17}|\b\d{9,15}\b/g;
const HONORIFIC_START_RE = /^(?:bapak|ibu|pak|bu|bp\.?|bpk\.?|sdr\.?|sdri\.?|tim)\b/i;
const INLINE_HONORIFIC_SPLIT_RE = /^(.+?)\s+((?:bapak|ibu|pak|bu|bp\.?|bpk\.?|sdr\.?|sdri\.?)\s+.+)$/i;
const PAREN_NAME_SPLIT_RE = /^(.+?)\s*\(([^()]+)\)\s*$/;

export function normalizePhone(raw) {
  if (!raw) return "";
  let digits = String(raw).replace(/[^0-9]/g, "");
  if (!digits) return "";
  if (digits.startsWith("0")) {
    digits = `62${digits.slice(1)}`;
  } else if (digits.startsWith("8")) {
    digits = `62${digits}`;
  }
  if (digits.length < 9 || digits.length > 15) return "";
  return digits;
}

function isEmailToken(raw) {
  return EMAIL_RE.test(String(raw || "").trim());
}

function splitCsvLine(line, delimiter) {
  const cells = [];
  let cur = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      cells.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells;
}

function detectDelimiter(headerLine) {
  const candidates = [",", ";", "\t", "|"];
  let best = "";
  let bestCount = 0;
  for (const d of candidates) {
    const c = headerLine.split(d).length - 1;
    if (c > bestCount) {
      bestCount = c;
      best = d;
    }
  }
  return bestCount > 0 ? best : "";
}

function isPurePhoneCell(cell) {
  const trimmed = String(cell || "").trim();
  if (!trimmed) return "";
  const nonPhoneChars = trimmed.replace(/[\d\s+\-().]/g, "");
  if (nonPhoneChars.length !== 0) return "";
  return normalizePhone(trimmed);
}

const HEADER_ALIASES = {
  nama: ["nama", "name", "pic", "kontak", "contact", "penerima"],
  perusahaan: ["perusahaan", "company", "instansi", "brand", "organisasi", "org", "toko"],
  whatsapp: ["whatsapp", "wa", "hp", "nohp", "phone", "telp", "telepon", "nomor", "no_wa", "nowa", "number"],
};

function matchHeader(cells) {
  if (cells.length < 2) return null;
  if (cells.some((c) => isEmailToken(c) || isPurePhoneCell(c))) return null;

  const mapping = {};
  let hits = 0;
  cells.forEach((cell, idx) => {
    const key = cell.toLowerCase().replace(/[^a-z0-9_-]/g, "");
    for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
      if (aliases.includes(key) && mapping[field] === undefined) {
        mapping[field] = idx;
        hits++;
      }
    }
  });
  return hits >= 1 ? mapping : null;
}

function stripListPrefix(line) {
  return String(line || "")
    .replace(/^\s*(?:\d+[.)]\s+|[-*•–—]\s+)/, "")
    .trim();
}

function extractFreeformRowEntries(rawLine) {
  const cleanedLine = stripListPrefix(rawLine);
  if (!cleanedLine) return [];

  const delim = detectDelimiter(cleanedLine);
  const phones = [];
  const textParts = [];

  if (delim) {
    const cells = splitCsvLine(cleanedLine, delim);
    for (const cell of cells) {
      if (!cell || isEmailToken(cell)) continue;
      const asPhone = isPurePhoneCell(cell);
      if (asPhone) {
        phones.push(asPhone);
        continue;
      }
      const withoutEmails = cell.replace(INLINE_EMAIL_RE, " ");
      const foundPhones = (withoutEmails.match(INLINE_PHONE_RE) || []).map(normalizePhone).filter(Boolean);
      if (foundPhones.length) {
        for (const p of foundPhones) phones.push(p);
        const leftover = withoutEmails
          .replace(INLINE_PHONE_RE, " ")
          .replace(/^[\s\-:|–—]+|[\s\-:|–—]+$/g, "")
          .trim();
        if (leftover) textParts.push(leftover);
      } else {
        const cleanText = withoutEmails.trim();
        if (cleanText) textParts.push(cleanText);
      }
    }
  } else {
    const singlePhone = isPurePhoneCell(cleanedLine);
    if (singlePhone) {
      phones.push(singlePhone);
    } else if (!isEmailToken(cleanedLine)) {
      const withoutEmails = cleanedLine.replace(INLINE_EMAIL_RE, " ");
      const foundPhones = (withoutEmails.match(INLINE_PHONE_RE) || []).map(normalizePhone).filter(Boolean);
      for (const p of foundPhones) phones.push(p);

      const leftover = withoutEmails
        .replace(INLINE_PHONE_RE, " ")
        .replace(/^[\s\-:|–—]+|[\s\-:|–—]+$/g, "")
        .replace(/\s{2,}/g, " ")
        .trim();
      if (leftover) textParts.push(leftover);
    }
  }

  const uniqPhones = [...new Set(phones)];
  if (!uniqPhones.length) return [];

  let nama = "";
  let perusahaan = "";
  if (textParts.length >= 2) {
    if (HONORIFIC_START_RE.test(textParts[0]) && !HONORIFIC_START_RE.test(textParts[1])) {
      nama = textParts[0];
      perusahaan = textParts[1];
    } else {
      perusahaan = textParts[0];
      nama = textParts[1];
    }
  } else if (textParts.length === 1) {
    const raw = textParts[0];
    const parenMatch = raw.match(PAREN_NAME_SPLIT_RE);
    const honMatch = !parenMatch ? raw.match(INLINE_HONORIFIC_SPLIT_RE) : null;
    if (parenMatch) {
      perusahaan = parenMatch[1].trim();
      nama = parenMatch[2].trim();
    } else if (honMatch) {
      perusahaan = honMatch[1].trim();
      nama = honMatch[2].trim();
    } else {
      perusahaan = raw;
    }
  }

  return uniqPhones.map((whatsapp) => ({ nama, perusahaan, whatsapp }));
}

export function parseContactsInput(rawText = "") {
  const lines = String(rawText || "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"));

  if (!lines.length) return [];

  const delimiter = detectDelimiter(lines[0]) || ",";
  const firstCells = splitCsvLine(lines[0], delimiter);
  const headerMap = matchHeader(firstCells);
  const startIdx = headerMap ? 1 : 0;

  const contacts = [];
  const seenPhones = new Set();

  const pushUnique = (entry) => {
    const whatsapp = entry.whatsapp || "";
    if (!whatsapp || seenPhones.has(whatsapp)) return;
    seenPhones.add(whatsapp);
    contacts.push({
      id: `c_${contacts.length + 1}`,
      nama: String(entry.nama || "").trim(),
      perusahaan: String(entry.perusahaan || "").trim(),
      whatsapp,
    });
  };

  for (let i = startIdx; i < lines.length; i++) {
    const line = lines[i];

    if (headerMap) {
      const cells = splitCsvLine(line, delimiter);
      pushUnique({
        nama: headerMap.nama !== undefined ? cells[headerMap.nama] || "" : "",
        perusahaan: headerMap.perusahaan !== undefined ? cells[headerMap.perusahaan] || "" : "",
        whatsapp: headerMap.whatsapp !== undefined ? normalizePhone(cells[headerMap.whatsapp]) : "",
      });
    } else {
      for (const entry of extractFreeformRowEntries(line)) {
        pushUnique(entry);
      }
    }
  }

  return contacts;
}

export function parseVcardContacts(vcards = []) {
  const contacts = [];
  const seen = new Set();

  for (const vcard of vcards) {
    if (!vcard || typeof vcard !== "string") continue;
    const fnMatch = vcard.match(/^FN[^:]*:(.+)$/im);
    const orgMatch = vcard.match(/^ORG[^:]*:(.+)$/im);
    const telLines = vcard.match(/^item\d*\.TEL[^\r\n]*|^TEL[^\r\n]*/gim) || [];

    const nama = (fnMatch?.[1] || "").trim();
    const perusahaan = (orgMatch?.[1] || "").replace(/;+$/, "").trim();

    const phones = [];
    for (const telLine of telLines) {
      const waidMatch = telLine.match(/waid=(\d+)/i);
      if (waidMatch?.[1]) {
        const p = normalizePhone(waidMatch[1]);
        if (p) phones.push(p);
        continue;
      }
      const val = telLine.split(":").slice(1).join(":");
      const p = normalizePhone(val);
      if (p) phones.push(p);
    }

    for (const p of [...new Set(phones)]) {
      if (seen.has(p)) continue;
      seen.add(p);
      contacts.push({ id: `c_${contacts.length + 1}`, nama, perusahaan, whatsapp: p });
    }
  }

  return contacts;
}

export function renderTemplate(template = "", contact = {}) {
  const rawNama = contact.nama?.trim() || "";
  const rawPerusahaan = contact.perusahaan?.trim() || "";

  const nama = rawNama || (rawPerusahaan ? `Tim Marketing ${rawPerusahaan}` : "Bapak/Ibu");
  const perusahaan = rawPerusahaan || "perusahaan Bapak/Ibu";

  let sapaan;
  if (rawNama) {
    sapaan = HONORIFIC_START_RE.test(rawNama) ? rawNama : `Bapak/Ibu ${rawNama}`;
  } else if (rawPerusahaan) {
    sapaan = `Bapak/Ibu Tim Marketing ${rawPerusahaan}`;
  } else {
    sapaan = "Bapak/Ibu";
  }

  const map = {
    sapaan,
    pic: nama,
    nama,
    name: nama,
    perusahaan,
    instansi: perusahaan,
    company: perusahaan,
    brand: perusahaan,
    toko: perusahaan,
    whatsapp: contact.whatsapp || "",
  };

  return String(template || "")
    .replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (match, key) => {
      const val = map[key.toLowerCase()];
      return val !== undefined ? val : match;
    })
    .replace(/\bBapak\/Ibu\s+Bapak\/Ibu\b/gi, "Bapak/Ibu");
}

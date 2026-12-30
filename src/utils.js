import dns from "node:dns/promises";
import { lookup as dnsLookup } from "node:dns";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { Agent } from "undici";

export const MAX_DOWNLOAD_BYTES = 100 * 1024 * 1024;

async function* limitBytes(stream, maxBytes) {
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.length;
    if (size > maxBytes) throw new Error(`Ukuran unduhan melebihi batas ${Math.round(maxBytes / 1024 / 1024)} MB.`);
    yield chunk;
  }
}

export const readLimited = async (stream, maxBytes = MAX_DOWNLOAD_BYTES) =>
  Buffer.concat(await Array.fromAsync(limitBytes(stream, maxBytes)));

export function writeFileAtomic(filePath, content, mode) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, content, "utf-8");
  if (mode && process.platform !== "win32") {
    try {
      fs.chmodSync(tmpPath, mode);
    } catch {}
  }
  fs.renameSync(tmpPath, filePath);
}

export const Tools = {
  delay: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),

  formatSize: (bytes) => {
    if (!bytes) return "0 B";
    const i = Math.floor(Math.log(bytes) / Math.log(1024));
    return `${(bytes / 1024 ** i).toFixed(2)} ${["B", "KB", "MB", "GB", "TB"][i]}`;
  },

  runtime: (seconds = 0) => {
    const s = Math.floor(Number(seconds) || 0);
    const d = Math.floor(s / 86400);
    const h = Math.floor((s % 86400) / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    return `${d ? d + "d " : ""}${h ? h + "h " : ""}${m ? m + "m " : ""}${sec}s`;
  },
};

export const normJid = (jid) => String(jid || "").split("@")[0].split(":")[0];

export function getQuotedText(m) {
  const q = m?.quoted;
  if (!q) return "";
  return q.text || q.caption || q.description || q.body || q.msg?.caption || q.msg?.text || "";
}

export function getInputText(m, { query, text, args } = {}) {
  return (query || text || args?.join(" ") || m?.query || getQuotedText(m) || "").trim();
}

export function resolveTargets(m, query) {
  const targets = m?.quoted ? [m.quoted.sender] : [...(m?.mentionedJid || [])];
  if (query && !targets.length) {
    const cleanNum = String(query).replace(/[^0-9]/g, "");
    if (cleanNum.length >= 6) targets.push(`${cleanNum}@s.whatsapp.net`);
  }
  return targets.filter(Boolean);
}

export const WHATSAPP_CHAT_PERSONA =
  "Kamu adalah teman ngobrol yang asik, santai, cerdas, dan nyambung di WhatsApp. " +
  "Ngobrol lah dengan bahasa Indonesia sehari-hari yang natural seperti manusia beneran chatting sama teman di WA " +
  "(pakai aku/kamu yang akrab dan luwes, jangan kaku seperti robot atau customer service). " +
  "Kalau pertanyaannya santai, jawab singkat-ngalir seperti chat WA biasa; kalau pertanyaannya teknis/serius, tetap jawab akurat, rapi, dan jelas tapi tetap terasa manusiawi.\n\n" +
  "ATURAN GAYA & FORMAT WHATSAPP (WAJIB DIPATUHI):\n" +
  "- JANGAN terlalu sering pakai emoji. Biasakan balas TANPA emoji (boleh pakai 1 emoji sesekali kalau konteksnya memang pas, jangan taruh emoji di tiap kalimat atau setiap akhir chat).\n" +
  "- HINDARI pola tulisan khas AI: jangan pakai pembuka/penutup klise ('Tentu!', 'Berikut adalah...', 'Semoga membantu!'), jangan selalu bikin daftar berpoin dengan pola '*Judul Poin:* penjelasan', dan jangan bertele-tele.\n" +
  "- JANGAN pakai format Markdown seperti heading (#, ##, ###), bold dua bintang (**teks**), garis pemisah (---), link [teks](url), atau tabel Markdown (| col |).\n" +
  "- Pakai format asli WhatsApp saja: *tebal* (satu bintang), _miring_ (underscore), ~coret~ (tilde), `kode` / ```blok kode```, dan list sederhana pakai `-` atau angka `1.`.\n" +
  "- Jika butuh menampilkan tautan, tulis langsung URL-nya.";

export function formatToWhatsApp(text = "") {
  const codeBlocks = [];
  let out = String(text).replace(/```(?:[a-zA-Z0-9_+-]+)?[ \t]*\r?\n?([\s\S]*?)```/g, (_, body) => {
    const cleanBody = String(body || "").replace(/\s+$/, "");
    const block = cleanBody ? `\`\`\`\n${cleanBody}\n\`\`\`` : "";
    const idx = codeBlocks.push(block) - 1;
    return `\u0000CODEBLOCK_${idx}\u0000`;
  });

  out = out.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, "$1 ($2)");
  out = out.replace(/^[ \t]*#{1,6}[ \t]+(.+)$/gm, (_, title) => `*${title.replace(/\*\*/g, "").trim()}*`);
  out = out.replace(/\*\*([^\n*]+?)\*\*/g, "*$1*");
  out = out.replace(/__([^\n_]+?)__/g, "_$1_");
  out = out.replace(/~~([^\n~]+?)~~/g, "~$1~");
  out = out.replace(/^[ \t]*([-*_])\1{2,}[ \t]*$/gm, "");
  out = out.replace(/\n{3,}/g, "\n\n").trim();

  out = out.replace(/\u0000CODEBLOCK_(\d+)\u0000/g, (_, idx) => codeBlocks[Number(idx)] || "");
  return out;
}

export function isCommandMessage(handler, body = "") {
  if (!body || !handler?.prefix) return false;
  const sorted = [...handler.prefix].sort((a, b) => b.length - a.length);
  const used = sorted.find((p) => body.startsWith(p));
  if (used === undefined) return false;
  if (used !== "") return true;
  const cmdName = body.trim().split(/ +/)[0]?.toLowerCase() || "";
  return Boolean(handler.aliases?.has(cmdName));
}

let dependencyLogsFiltered = false;

export function isPrivateIp(ip) {
  const raw = String(ip || "").trim().replace(/^\[|\]$/g, "");
  const version = net.isIP(raw);
  if (!version) return true;

  if (version === 4) {
    const parts = raw.split(".").map((n) => Number(n));
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 0 && (parts[2] === 0 || parts[2] === 2)) return true;
    if (a === 192 && b === 168) return true;
    if (a === 198 && (b === 18 || b === 19)) return true;
    if (a === 198 && b === 51 && parts[2] === 100) return true;
    if (a === 203 && b === 0 && parts[2] === 113) return true;
    if (a >= 224) return true;
    return false;
  }

  const lower = raw.toLowerCase();
  if (lower === "::" || lower === "::1") return true;
  if (lower.startsWith("::ffff:")) {
    const v4 = lower.slice(7);
    if (net.isIP(v4) === 4) return isPrivateIp(v4);
    const hexParts = v4.split(":");
    if (hexParts.length === 2) {
      const hi = parseInt(hexParts[0], 16);
      const lo = parseInt(hexParts[1], 16);
      if (!Number.isNaN(hi) && !Number.isNaN(lo)) {
        return isPrivateIp(`${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`);
      }
    }
    return true;
  }
  const firstHextet = lower.split(":")[0] || "";
  if (/^(fc|fd|fe[89ab]|ff)/i.test(firstHextet)) return true;
  return false;
}

export async function assertSafePublicUrl(rawUrl, { allowedHosts = null } = {}) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || "").trim());
  } catch {
    throw new Error("URL tidak valid.");
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Hanya protokol http:// dan https:// yang diizinkan.");
  }

  const host = parsed.hostname.toLowerCase().replace(/\.$/, "");
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
    throw new Error("Akses ke host lokal/internal diblokir demi keamanan.");
  }

  if (Array.isArray(allowedHosts) && allowedHosts.length) {
    const allowed = allowedHosts.some((d) => {
      const clean = String(d).toLowerCase().replace(/^\.+/, "");
      return host === clean || host.endsWith(`.${clean}`);
    });
    if (!allowed) {
      throw new Error(`Domain "${host}" tidak diizinkan untuk fitur ini.`);
    }
  }

  const bareHost = host.replace(/^\[|\]$/g, "");
  if (net.isIP(bareHost)) {
    if (isPrivateIp(bareHost)) {
      throw new Error("Akses ke alamat IP lokal/privat diblokir demi keamanan.");
    }
    return parsed.href;
  }

  let records;
  try {
    records = await dns.lookup(bareHost, { all: true, verbatim: true });
  } catch {
    throw new Error(`Host "${bareHost}" tidak dapat di-resolve.`);
  }

  if (!records?.length || records.some((r) => isPrivateIp(r.address))) {
    throw new Error("Akses ke alamat jaringan lokal/privat diblokir demi keamanan.");
  }

  return parsed.href;
}

// DNS bisa berubah setelah assertSafePublicUrl, jadi alamat yang benar-benar dipakai diperiksa lagi saat koneksi.
export const publicOnlyAgent = new Agent({
  connect: {
    lookup: (host, opts, cb) =>
      dnsLookup(host, { ...opts, all: true }, (err, records) => {
        if (err) return cb(err);
        if (!records.length || records.some((r) => isPrivateIp(r.address))) {
          return cb(new Error("Akses ke alamat jaringan lokal/privat diblokir demi keamanan."));
        }
        return opts.all ? cb(null, records) : cb(null, records[0].address, records[0].family);
      }),
  },
});

const limitResponse = (res, maxBytes) => (res.body ? new Response(limitBytes(res.body, maxBytes), res) : res);

export async function safeFetch(rawUrl, options = {}) {
  const { allowedHosts = null, maxRedirects = 5, timeoutMs = 20000, maxBytes = MAX_DOWNLOAD_BYTES, ...fetchOpts } = options;
  let currentUrl = await assertSafePublicUrl(rawUrl, { allowedHosts });

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const res = await fetch(currentUrl, {
      ...fetchOpts,
      dispatcher: publicOnlyAgent,
      redirect: "manual",
      signal: fetchOpts.signal || AbortSignal.timeout(timeoutMs),
    });

    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location");
      if (!loc) return limitResponse(res, maxBytes);
      if (hop === maxRedirects) throw new Error("Terlalu banyak redirect.");
      const nextUrl = new URL(loc, currentUrl).href;
      currentUrl = await assertSafePublicUrl(nextUrl, { allowedHosts });
      continue;
    }

    return limitResponse(res, maxBytes);
  }
  throw new Error("Terlalu banyak redirect.");
}

export function suppressNoisyLogs() {
  if (dependencyLogsFiltered) return;
  dependencyLogsFiltered = true;
  const origLog = console.log;
  console.log = (...args) => {
    if (
      typeof args[0] === "string" &&
      (args[0].startsWith("[LOG] Emoji versions:") || args[0].startsWith("[LOG] EmojiDB loaded"))
    ) {
      return;
    }
    return origLog.apply(console, args);
  };
}

export const formatUptime = (seconds) => {
  const s = Math.floor(seconds);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return [d && `${d} hari`, h && `${h} jam`, m && `${m} menit`, `${sec} detik`].filter(Boolean).join(" ");
};

export const canManage = (m, creatorJid) => creatorJid === m.sender || m.isAdmin || m.isOwner;

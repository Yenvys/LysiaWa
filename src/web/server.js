import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { config } from "../config.js";
import { getWebPublicGroups } from "../database.js";

const PUBLIC_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "public");
const GROUP_CACHE_TTL = 2 * 60 * 1000;
const PHOTO_CACHE_TTL = 30 * 60 * 1000;
const INVITE_LIMIT = { windowMs: 10 * 60 * 1000, max: 3 };
const HIDDEN_CATEGORIES = new Set(["owner"]);

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
};

let groupCache = { at: 0, data: null, pending: null };
let lastManualRefreshAt = 0;
const photoCache = new Map();
const inviteHits = new Map();
const idToJid = new Map();

export function invalidateWebGroupCache() {
  groupCache = { at: 0, data: null, pending: null };
}

const publicId = (key) => crypto.createHash("sha1").update(String(key)).digest("hex").slice(0, 12);

const withTimeout = (promise, ms) =>
  Promise.race([promise, new Promise((resolve) => setTimeout(() => resolve(null), ms))]);

function extractInviteCode(urlOrCode) {
  const raw = String(urlOrCode || "").trim();
  if (!raw) return "";
  const m = raw.match(/chat\.whatsapp\.com\/(?:invite\/)?([A-Za-z0-9_-]{10,})/i);
  if (m) return m[1];
  return /^[A-Za-z0-9_-]{10,}$/.test(raw) ? raw : "";
}

function getDefaultGroupConfig() {
  const rawUrl = (process.env.WEB_DEFAULT_GROUP || config.defaultGroupUrl || "").trim();
  const code = extractInviteCode(rawUrl);
  if (!code) return null;
  return {
    code,
    inviteUrl: `https://chat.whatsapp.com/${code}`,
    fallbackName: process.env.WEB_DEFAULT_GROUP_NAME || "Beyond the noise, Elysium",
    fallbackDesc:
      process.env.WEB_DEFAULT_GROUP_DESC ||
      `Ruang obrolan resmi untuk menggunakan fitur bot ${config.botName || "Lysia"} dan berdiskusi bersama anggota lain.`,
  };
}

function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(payload);
}

function readBody(req, limit = 8 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > limit) {
        reject(new Error("too_large"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf-8")));
    req.on("error", reject);
  });
}

const TRUSTED_PROXIES = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

function clientIp(req) {
  const remote = req.socket?.remoteAddress || "unknown";
  const trustProxy = String(process.env.TRUST_PROXY || "").toLowerCase() === "true" || TRUSTED_PROXIES.has(remote);
  if (trustProxy) {
    const cfIp = String(req.headers["cf-connecting-ip"] || "").trim();
    if (cfIp) return cfIp;
    const fwd = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
    if (fwd) return fwd;
  }
  return remote;
}

function listPublicCommands(handler) {
  const unique = Array.from(new Set(handler.plugins.values())).filter((p) => p.cmd);
  const out = [];
  for (const p of unique) {
    const category = String(p.category || "lainnya").toLowerCase();
    if (HIDDEN_CATEGORIES.has(category)) continue;
    const cmds = Array.isArray(p.cmd) ? p.cmd : [p.cmd];
    out.push({ name: String(cmds[0]), aliases: cmds.slice(1).map(String), category, desc: p.desc || "" });
  }
  return out.sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));
}

async function buildGroups(sock, isConnected) {
  const results = [];
  const seenJids = new Set();
  const def = getDefaultGroupConfig();

  if (def) {
    let info = null;
    if (sock && isConnected && typeof sock.groupGetInviteInfo === "function") {
      info = await withTimeout(sock.groupGetInviteInfo(def.code).catch(() => null), 7000);
    }
    const jid = info?.id || null;
    if (jid) seenJids.add(jid);

    let fallbackMeta = null;
    if (jid && sock && isConnected && (typeof info?.size !== "number" || !info?.subject)) {
      fallbackMeta = await withTimeout(sock.groupMetadata(jid).catch(() => null), 6000);
    }

    const id = publicId(jid || def.inviteUrl);
    if (jid) idToJid.set(id, jid);

    const rawDesc = String(info?.desc || fallbackMeta?.desc || def.fallbackDesc || "").replace(/\s+/g, " ").trim();
    const memberCount =
      typeof info?.size === "number"
        ? info.size
        : Array.isArray(info?.participants)
          ? info.participants.length
          : Array.isArray(fallbackMeta?.participants)
            ? fallbackMeta.participants.length
            : null;

    results.push({
      id,
      name: info?.subject || fallbackMeta?.subject || def.fallbackName,
      desc: rawDesc.length > 220 ? `${rawDesc.slice(0, 217).trim()}...` : rawDesc,
      members: memberCount,
      inviteUrl: def.inviteUrl,
      featured: true,
    });
  }

  if (sock && isConnected) {
    const rows = getWebPublicGroups();
    const extras = [];

    for (const row of rows) {
      if (seenJids.has(row.jid)) continue;
      seenJids.add(row.jid);

      const id = publicId(row.jid);
      idToJid.set(id, row.jid);

      const meta = await withTimeout(sock.groupMetadata(row.jid).catch(() => null), 8000);
      if (!meta) continue;

      const code = await withTimeout(sock.groupInviteCode(row.jid).catch(() => null), 8000);
      const desc = String(meta.desc || "").replace(/\s+/g, " ").trim();

      extras.push({
        id,
        name: meta.subject || row.name || "Grup tanpa nama",
        desc: desc.length > 220 ? `${desc.slice(0, 217).trim()}...` : desc,
        members: Array.isArray(meta.participants) ? meta.participants.length : null,
        inviteUrl: code ? `https://chat.whatsapp.com/${code}` : null,
        featured: false,
      });
    }

    extras.sort((a, b) => (b.members || 0) - (a.members || 0));
    results.push(...extras);
  }

  return results;
}

async function getGroups(sock, isConnected) {
  if (groupCache.data && Date.now() - groupCache.at < GROUP_CACHE_TTL) return groupCache.data;
  if (groupCache.pending) return groupCache.pending;

  groupCache.pending = buildGroups(sock, isConnected)
    .then((data) => {
      groupCache = { at: Date.now(), data, pending: null };
      return data;
    })
    .catch((err) => {
      groupCache.pending = null;
      throw err;
    });
  return groupCache.pending;
}

async function getPhoto(sock, id) {
  const cached = photoCache.get(id);
  if (cached && Date.now() - cached.at < PHOTO_CACHE_TTL) return cached;

  const jid = idToJid.get(id);
  if (!jid) return null;

  const url = await withTimeout(sock.profilePictureUrl(jid, "image").catch(() => null), 8000);
  let entry = { at: Date.now(), buffer: null, type: null };
  if (url) {
    try {
      const resp = await fetch(url, { signal: AbortSignal.timeout(10000) });
      if (resp.ok) {
        entry = {
          at: Date.now(),
          buffer: Buffer.from(await resp.arrayBuffer()),
          type: resp.headers.get("content-type") || "image/jpeg",
        };
      }
    } catch {}
  }
  photoCache.set(id, entry);
  if (photoCache.size > 200) photoCache.delete(photoCache.keys().next().value);
  return entry;
}

function allowInvite(ip) {
  const now = Date.now();
  if (inviteHits.size > 1000) {
    for (const [key, list] of inviteHits.entries()) {
      const fresh = list.filter((t) => now - t < INVITE_LIMIT.windowMs);
      if (fresh.length) inviteHits.set(key, fresh);
      else inviteHits.delete(key);
    }
    if (inviteHits.size > 5000) {
      inviteHits.delete(inviteHits.keys().next().value);
    }
  }
  const hits = (inviteHits.get(ip) || []).filter((t) => now - t < INVITE_LIMIT.windowMs);
  if (hits.length >= INVITE_LIMIT.max) {
    inviteHits.set(ip, hits);
    return false;
  }
  hits.push(now);
  inviteHits.set(ip, hits);
  return true;
}

async function handleInvite(req, res, sock, health) {
  let data;
  try {
    data = JSON.parse(await readBody(req));
  } catch {
    return sendJson(res, 400, { error: "Format permintaan tidak valid." });
  }

  const rawLink = String(data?.link || "").trim();
  const inviteCode = extractInviteCode(rawLink);
  const link = inviteCode && /chat\.whatsapp\.com/i.test(rawLink) ? `https://chat.whatsapp.com/${inviteCode}` : "";
  const name = String(data?.name || "").trim().slice(0, 60);
  const note = String(data?.note || "").trim().slice(0, 300);

  if (!link) {
    return sendJson(res, 422, { error: "Link grup harus berformat https://chat.whatsapp.com/kodegrup", field: "link" });
  }
  if (!health.isOpen || !sock) {
    return sendJson(res, 503, { error: "Bot sedang tidak terhubung ke WhatsApp. Coba lagi beberapa menit lagi." });
  }
  if (!allowInvite(clientIp(req))) {
    return sendJson(res, 429, { error: "Terlalu banyak permintaan. Tunggu sekitar 10 menit sebelum mengirim lagi." });
  }

  const rawOwners = process.env.OWNER_NUMBERS
    ? process.env.OWNER_NUMBERS.split(",")
    : Array.isArray(config.ownerNumbers)
      ? config.ownerNumbers
      : [];
  const owners = rawOwners
    .map((n) => String(n).replace(/\D/g, ""))
    .filter(Boolean)
    .map((n) => `${n}@s.whatsapp.net`);
  if (!owners.length) return sendJson(res, 500, { error: "Nomor owner belum diatur." });

  const text =
    `*PERMINTAAN UNDANG BOT (WEB)*\n` +
    `> Link: ${link}\n` +
    `> Dari: ${name || "Tidak diisi"}\n` +
    `> Catatan: ${note || "-"}\n\n` +
    `_Cek grupnya dulu sebelum memasukkan bot._`;

  try {
    for (const jid of owners) await sock.sendMessage(jid, { text });
  } catch {
    return sendJson(res, 502, { error: "Permintaan gagal dikirim ke owner. Coba lagi nanti." });
  }
  return sendJson(res, 200, { ok: true });
}

function serveStatic(req, res, pathname) {
  const rel = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  const abs = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!abs.startsWith(PUBLIC_DIR + path.sep) || !fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    return res.end("Halaman tidak ditemukan.");
  }
  res.writeHead(200, {
    "Content-Type": MIME[path.extname(abs)] || "application/octet-stream",
    "Cache-Control": "no-cache",
  });
  if (req.method === "HEAD") return res.end();
  const stream = fs.createReadStream(abs);
  stream.on("error", () => {
    if (!res.headersSent) res.writeHead(500);
    res.end();
  });
  stream.pipe(res);
}

export function startWebServer({ handler, getSock, getHealth, logger }) {
  if (String(process.env.WEB_ENABLED || "true").toLowerCase() === "false") return null;
  const port = Number(process.env.WEB_PORT || process.env.SERVER_PORT || 3000);
  const host = process.env.WEB_HOST || "0.0.0.0";

  const server = http.createServer(async (req, res) => {
    const sock = getSock();
    const health = getHealth();

    try {
      const url = new URL(req.url || "/", "http://localhost");
      if (req.method === "GET" && url.pathname === "/api/status") {
        const commands = listPublicCommands(handler);
        const def = getDefaultGroupConfig();
        return sendJson(res, 200, {
          name: config.botName || "Lysia",
          online: Boolean(health.isOpen),
          reconnecting: Boolean(health.isReconnecting),
          uptime: Math.floor(process.uptime()),
          mode: String(handler.mode || "self").toUpperCase(),
          prefix: handler.prefix?.find(Boolean) || ".",
          commandCount: commands.length,
          defaultGroupUrl: def?.inviteUrl || null,
        });
      }

      if (req.method === "GET" && url.pathname === "/api/commands") {
        return sendJson(res, 200, { commands: listPublicCommands(handler) });
      }

      if (req.method === "GET" && url.pathname === "/api/groups") {
        const isConnected = Boolean(sock && health.isOpen);
        const def = getDefaultGroupConfig();
        if (!isConnected && !def) {
          return sendJson(res, 503, { error: "Bot sedang menyambung ulang ke WhatsApp, daftar grup belum bisa dimuat." });
        }
        if (url.searchParams.get("refresh") === "1" && Date.now() - lastManualRefreshAt > 15000) {
          lastManualRefreshAt = Date.now();
          invalidateWebGroupCache();
        }
        return sendJson(res, 200, { groups: await getGroups(sock, isConnected) });
      }

      const photoMatch = url.pathname.match(/^\/api\/groups\/([a-f0-9]{12})\/photo$/);
      if (req.method === "GET" && photoMatch) {
        const photo = sock && health.isOpen ? await getPhoto(sock, photoMatch[1]) : null;
        if (!photo?.buffer) {
          res.writeHead(404, { "Cache-Control": "public, max-age=600" });
          return res.end();
        }
        res.writeHead(200, { "Content-Type": photo.type, "Cache-Control": "public, max-age=1800" });
        return res.end(photo.buffer);
      }

      if (req.method === "POST" && url.pathname === "/api/invite") {
        return await handleInvite(req, res, sock, health);
      }

      if (req.method === "GET" || req.method === "HEAD") return serveStatic(req, res, url.pathname);

      res.writeHead(405);
      res.end();
    } catch (err) {
      logger?.error?.("WEB_ERR", err?.message || String(err));
      if (!res.headersSent) sendJson(res, 500, { error: "Terjadi kesalahan di server." });
    }
  });

  server.on("error", (err) => logger?.error?.("WEB_SERVER", `Gagal membuka port ${port}: ${err.message}`));
  server.listen(port, host, () => logger?.info?.(`Website aktif di http://${host}:${port}`));
  return server;
}

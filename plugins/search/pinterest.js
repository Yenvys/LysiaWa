import axios from "axios";
import crypto from "node:crypto";
import { generateWAMessage, generateWAMessageFromContent, jidNormalizedUser, proto } from "baileys";
import { res } from "../../src/response.js";
import { SEARCH_UA, googleImageSearch } from "../../src/lib/googleSearch.js";

const sentImageHistory = new Map();
const MAX_HISTORY_SIZE = 40;
const DEFAULT_PINT_COUNT = 4;
const MAX_PINT_COUNT = 20;

function parsePintArgs(args = []) {
  let count = DEFAULT_PINT_COUNT;
  const queryParts = [];
  for (const token of args) {
    const match = String(token || "").match(/^-(\d+)$/);
    if (match) {
      const parsed = parseInt(match[1], 10);
      if (Number.isFinite(parsed) && parsed > 0) {
        count = Math.max(1, Math.min(MAX_PINT_COUNT, parsed));
        continue;
      }
    }
    queryParts.push(token);
  }
  return { query: queryParts.join(" ").trim(), count };
}

function isValidImageBuffer(buf, contentType = "") {
  if (!Buffer.isBuffer(buf) || buf.length < 512) return false;
  if (/^image\//i.test(contentType)) return true;
  // JPEG, PNG, GIF, WEBP magic bytes
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return true;
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return true;
  if (buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP") return true;
  if (buf.subarray(0, 3).toString("ascii") === "GIF") return true;
  return false;
}

async function downloadPinterestImage(url) {
  const resp = await axios.get(url, {
    responseType: "arraybuffer",
    timeout: 15000,
    maxContentLength: 15 * 1024 * 1024,
    headers: {
      "User-Agent": SEARCH_UA,
      Referer: "https://id.pinterest.com/",
      Accept: "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
    },
  });
  const buf = Buffer.from(resp.data);
  const ct = String(resp.headers?.["content-type"] || "");
  if (!isValidImageBuffer(buf, ct)) return null;
  return buf;
}

async function sendPinterestAlbum(sock, m, buffers, caption) {
  const valid = (buffers || []).filter((b) => Buffer.isBuffer(b) && b.length > 0);
  if (!valid.length) throw new Error("Gagal mengunduh gambar dari Pinterest.");

  if (valid.length === 1) {
    await sock.sendMessage(m.from, { image: valid[0], caption }, { quoted: m });
    return 1;
  }

  let captionMsg = null;
  if (caption?.trim()) {
    captionMsg = await sock.sendMessage(m.from, { text: caption.trim() }, { quoted: m });
  }

  const albumQuoted = captionMsg || m;
  const userJid = sock.user?.id ? jidNormalizedUser(sock.user.id) : undefined;

  try {
    if (typeof sock.relayMessage === "function" && typeof sock.waUploadToServer === "function") {
      const albumMsg = generateWAMessageFromContent(
        m.from,
        {
          messageContextInfo: { messageSecret: crypto.randomBytes(32) },
          albumMessage: {
            expectedImageCount: valid.length,
            expectedVideoCount: 0,
          },
        },
        { userJid, quoted: albumQuoted }
      );

      await sock.relayMessage(m.from, albumMsg.message, { messageId: albumMsg.key.id });

      const parentMessageKey = {
        remoteJid: m.from,
        fromMe: true,
        id: albumMsg.key.id,
        ...(m.from?.endsWith("@g.us") && userJid ? { participant: userJid } : {}),
      };

      for (let i = 0; i < valid.length; i++) {
        const childMsg = await generateWAMessage(
          m.from,
          { image: valid[i] },
          { upload: sock.waUploadToServer, userJid }
        );

        childMsg.message.messageContextInfo = {
          ...(childMsg.message.messageContextInfo || {}),
          messageSecret: crypto.randomBytes(32),
          messageAssociation: {
            associationType: proto.MessageAssociation.AssociationType.MEDIA_ALBUM,
            parentMessageKey,
            messageIndex: i,
          },
        };

        await sock.relayMessage(m.from, childMsg.message, { messageId: childMsg.key.id });
      }
      return valid.length;
    }
    throw new Error("Socket does not support native album relay");
  } catch (albumErr) {
    console.warn("[PINT_ALBUM_FALLBACK]", albumErr.message);
    for (let i = 0; i < valid.length; i++) {
      await sock.sendMessage(m.from, { image: valid[i] }, { quoted: i === 0 ? albumQuoted : undefined });
    }
    return valid.length;
  }
}

async function getPinterestImages(query, pageCount = 1, pageSize = 30) {
  const cookie = process.env.PINTEREST_AUTH_COOKIE || "";
  if (!cookie || cookie.length < 50) {
    throw new Error("Cookie Pinterest belum diatur / tidak valid.");
  }

  const csrfMatch = cookie.match(/csrftoken=([^;]+)/);
  const csrfToken = csrfMatch ? csrfMatch[1].trim() : "";

  const baseUrl = "https://id.pinterest.com/resource/BaseSearchResource/get/";
  const encodedQuery = encodeURIComponent(query);
  const sourceUrl = `/search/pins/?q=${encodedQuery}&rs=typed`;
  const headers = {
    "X-Requested-With": "XMLHttpRequest",
    ...(csrfToken ? { "X-CSRFToken": csrfToken } : {}),
    "X-Pinterest-AppState": "active",
    "X-Pinterest-Source-Url": sourceUrl,
    "X-Pinterest-PWS-Handler": "www/search/[scope].js",
    Accept: "application/json, text/javascript, */*; q=0.01",
    "User-Agent": SEARCH_UA,
    Origin: "https://id.pinterest.com",
    Referer: `https://id.pinterest.com${sourceUrl}`,
    Cookie: cookie,
  };

  let bookmark = null;
  const allPins = [];

  for (let i = 0; i < pageCount; i++) {
    const options = {
      appliedProductFilters: "---",
      query,
      scope: "pins",
      source_url: sourceUrl,
      page_size: pageSize,
      ...(bookmark && { bookmark }),
    };

    const url = `${baseUrl}?source_url=${encodeURIComponent(sourceUrl)}&data=${encodeURIComponent(JSON.stringify({ options, context: {} }))}&_=${Date.now()}`;
    const response = await fetch(url, { headers });
    if (!response.ok) throw new Error(`Status ${response.status}`);

    const json = await response.json();
    const rawData = json.resource_response?.data?.results;
    bookmark = json.resource_response?.bookmark;
    if (!Array.isArray(rawData)) break;

    const pins = rawData
      .map((pin) => ({
        image: pin.images?.["736x"]?.url || pin.images?.orig?.url || null,
        link: pin.id ? `https://id.pinterest.com/pin/${pin.id}` : "https://id.pinterest.com",
      }))
      .filter((v) => v.image);

    allPins.push(...pins);
    if (!bookmark) break;
  }

  return [...new Map(allPins.map((v) => [v.image, v])).values()];
}

async function searchPinterestFallback(query, minCount = 15) {
  const results = await googleImageSearch(`${query} site:pinterest.com`);
  return results
    .filter((r) => /^https?:\/\//i.test(r.url))
    .slice(0, Math.max(20, minCount * 2))
    .map((r) => ({
      image: r.url,
      link: /^https?:\/\//i.test(r.source) ? r.source : "https://id.pinterest.com",
    }));
}

function pickUniquePin(chatId, pins) {
  if (!sentImageHistory.has(chatId)) sentImageHistory.set(chatId, new Set());
  const historySet = sentImageHistory.get(chatId);
  const available = pins.filter((p) => !historySet.has(p.image));

  const selected = available.length > 0
    ? available[Math.floor(Math.random() * available.length)]
    : pins[Math.floor(Math.random() * pins.length)];

  if (selected) {
    historySet.add(selected.image);
    if (historySet.size > MAX_HISTORY_SIZE) {
      historySet.delete(historySet.values().next().value);
    }
  }
  return selected;
}

const pint = {
  cmd: ["pinterest", "pint"],
  category: "search",
  desc: "Cari foto/gambar di Pinterest dalam format album (default 4, dukung -jumlah s.d. 20)",
  exec: async (m, { sock, args, command }) => {
    const pfx = m.prefix ?? ".";
    const { query, count } = parsePintArgs(args);
    if (!query) {
      return m.reply(
        res.format(
          pfx,
          `${command || "pint"} <query> [-jumlah]`,
          ["Elysia", "anime aesthetic -9"],
          `Default mengirim ${DEFAULT_PINT_COUNT} gambar dalam 1 album. Gunakan \`-<angka>\` (1–${MAX_PINT_COUNT}) untuk mengatur jumlah gambar.`,
          "Cari gambar dan foto dari Pinterest"
        )
      );
    }

    await sock.sendMessage(m.from, { react: { text: "🔍", key: m.key } });

    try {
      let pins = [];
      const pagesNeeded = count > 10 ? 2 : 1;
      const pageSize = Math.max(30, count * 2);
      try {
        pins = await getPinterestImages(query, pagesNeeded, pageSize);
      } catch (pintErr) {
        console.warn("[PINT_PRIMARY_FALLBACK]", pintErr.message);
      }

      if (pins.length < count) {
        const fallbackPins = await searchPinterestFallback(query, count).catch(() => []);
        pins = [...pins, ...fallbackPins];
      }

      if (!pins.length) throw new Error("Tidak ditemukan hasil");

      const uniquePins = [];
      const seenImages = new Set();
      for (const p of pins) {
        if (p?.image && !seenImages.has(p.image)) {
          seenImages.add(p.image);
          uniquePins.push(p);
        }
      }
      if (!uniquePins.length) throw new Error("Tidak ditemukan hasil");

      // Ambil kandidat ekstra agar tetap mencapai jumlah target jika ada 1-2 URL gagal diunduh
      const candidateTarget = Math.min(uniquePins.length, count + 6);
      const used = new Set();
      const candidatePins = [];
      const maxAttempts = uniquePins.length * 3 + 10;
      let attempts = 0;
      while (candidatePins.length < candidateTarget && used.size < uniquePins.length && attempts < maxAttempts) {
        attempts++;
        const pin = pickUniquePin(m.from, uniquePins);
        if (pin && !used.has(pin.image)) {
          used.add(pin.image);
          candidatePins.push(pin);
        }
      }
      if (candidatePins.length < candidateTarget) {
        for (const p of uniquePins) {
          if (candidatePins.length >= candidateTarget) break;
          if (!used.has(p.image)) {
            used.add(p.image);
            candidatePins.push(p);
          }
        }
      }

      // Unduh gambar secara paralel per batch hingga terpenuhi jumlah target
      const downloaded = [];
      const batchSize = 5;
      for (let i = 0; i < candidatePins.length && downloaded.length < count; i += batchSize) {
        const batch = candidatePins.slice(i, i + batchSize);
        const results = await Promise.allSettled(batch.map((p) => downloadPinterestImage(p.image)));
        for (const r of results) {
          if (downloaded.length >= count) break;
          if (r.status === "fulfilled" && r.value) {
            downloaded.push(r.value);
          }
        }
      }

      if (!downloaded.length) {
        throw new Error("Semua gambar gagal diunduh dari Pinterest.");
      }

      const caption =
        `*📌 PINTEREST SEARCH*\n` +
        `> *Query:* ${query}\n` +
        `> *Jumlah:* ${downloaded.length} gambar`;

      await sendPinterestAlbum(sock, m, downloaded, caption);
      await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
    } catch (err) {
      await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
      await m.reply(res.error(err.message));
    }
  },
};

export default pint;

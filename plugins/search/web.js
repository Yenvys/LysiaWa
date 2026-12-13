import axios from "axios";
import * as cheerio from "cheerio";
import crypto from "node:crypto";
import fetch from "node-fetch";
import FormData from "form-data";
import sharp from "sharp";
import {
  generateWAMessage,
  generateWAMessageFromContent,
  jidNormalizedUser,
  proto,
} from "baileys";
import { res } from "../../src/response.js";

const SEARCH_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

const NEWS_HOST = Buffer.from("bmV3cy5nb29nbGUuY29t", "base64").toString("utf-8");

function decodeGoogleNewsLink(rawUrl) {
  try {
    if (!rawUrl || typeof rawUrl !== "string") return rawUrl;
    const pointer = rawUrl.indexOf("articles/");
    if (pointer === -1) return rawUrl;

    let serialized = rawUrl.substring(pointer + 9).split("?")[0].replace(/-/g, "+").replace(/_/g, "/");
    const padMetric = serialized.length % 4;
    if (padMetric > 0) serialized += "=".repeat(4 - padMetric);

    const streamOutput = Buffer.from(serialized, "base64").toString("utf-8");
    const urlVector = streamOutput.match(/https?:\/\/[^\s"><]+/g);
    return urlVector?.length ? urlVector[0] : rawUrl;
  } catch {
    return rawUrl;
  }
}

async function googleSearchNews(searchToken) {
  if (!searchToken || !searchToken.trim()) {
    return { status: false, error: "Query tidak boleh kosong" };
  }

  const endpointUri = `https://${NEWS_HOST}/rss/search?q=${encodeURIComponent(searchToken)}&hl=id&gl=ID&ceid=ID:id`;

  try {
    const networkResponse = await axios.get(endpointUri, {
      timeout: 12000,
      headers: { "User-Agent": SEARCH_UA },
    });

    if (networkResponse.status !== 200) {
      throw new Error(`Google rejected stream with status: ${networkResponse.status}`);
    }

    const $ = cheerio.load(networkResponse.data, { xmlMode: true });
    const results = [];

    $("item").each((index, el) => {
      results.push({
        index_node: index + 1,
        resource_title: $(el).find("title").text(),
        resolved_endpoint: decodeGoogleNewsLink($(el).find("link").text()),
        temporal_stamp: $(el).find("pubDate").text(),
        origin_node: $(el).find("source").text(),
      });
    });

    return { status: true, results };
  } catch (err) {
    return { status: false, error: err.message };
  }
}

async function googleImageSearch(query) {
  try {
    const url = `https://www.bing.com/images/search?q=${encodeURIComponent(query)}&form=HDRSC2&first=1`;
    const { data } = await axios.get(url, {
      headers: {
        "User-Agent": SEARCH_UA,
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8",
      },
      timeout: 12000,
    });

    const $ = cheerio.load(data);
    const results = [];

    $(".iusc").each((_, el) => {
      try {
        const mAttr = $(el).attr("m");
        if (mAttr) {
          const m = JSON.parse(mAttr);
          if (m.murl && /^https?:\/\//i.test(m.murl)) {
            results.push({ url: m.murl, title: m.t || query, source: m.purl || "Web" });
          }
        }
      } catch {}
    });

    if (results.length === 0) {
      $("img.mimg").each((_, el) => {
        const src = $(el).attr("src") || $(el).attr("data-src");
        if (src && /^https?:\/\//i.test(src)) {
          results.push({ url: src, title: query, source: "Web" });
        }
      });
    }

    return results;
  } catch (err) {
    console.warn("[IMAGE SEARCH WARN]", err.message);
    return [];
  }
}

async function uploadMediaForLens(buffer) {
  let jpgBuf = buffer;
  try {
    jpgBuf = await sharp(buffer)
      .rotate()
      .resize(1600, 1600, { fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 88 })
      .toBuffer();
  } catch {}

  const uploaders = [
    async () => {
      const f = new globalThis.FormData();
      f.append("files[]", new Blob([jpgBuf], { type: "image/jpeg" }), "lens.jpg");
      const r = await globalThis.fetch("https://pone.rs/upload", { method: "POST", body: f, signal: AbortSignal.timeout(10000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const j = await r.json();
      const u = j?.files?.[0]?.url || j?.url;
      if (!/^https?:\/\//i.test(u || "")) throw new Error("no url");
      return u;
    },
    async () => {
      const f = new globalThis.FormData();
      f.append("files[]", new Blob([jpgBuf], { type: "image/jpeg" }), "lens.jpg");
      const r = await globalThis.fetch("https://qu.ax/upload.php", { method: "POST", body: f, signal: AbortSignal.timeout(10000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const j = await r.json();
      const u = j?.files?.[0]?.url;
      if (!/^https?:\/\//i.test(u || "")) throw new Error("no url");
      return u;
    },
    async () => {
      const form = new FormData();
      form.append("reqtype", "fileupload");
      form.append("time", "24h");
      form.append("fileToUpload", jpgBuf, { filename: "lens.jpg", contentType: "image/jpeg" });
      const { data } = await axios.post("https://litterbox.catbox.moe/resources/internals/api.php", form, {
        headers: form.getHeaders(),
        maxBodyLength: Infinity,
        timeout: 10000,
      });
      const out = String(data || "").trim();
      if (!/^https?:\/\//i.test(out)) throw new Error("no url");
      return out;
    },
  ];

  try {
    return await Promise.any(uploaders.map((fn) => fn()));
  } catch (err) {
    console.warn("[UPLOAD_LENS_ERR]", err?.errors?.map((e) => e.message).join(" | ") || err.message);
    return null;
  }
}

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

const google = {
  cmd: ["google", "googlesearch", "gsearch", "gnews"],
  category: "search",
  desc: "Pencarian informasi dan berita Google",
  exec: async (m, { sock, text, query, args, command }) => {
    const queryText = (query || text || args?.join(" ") || m.query || "").trim();
    if (!queryText) {
      return m.reply(
        res.format(
          m.prefix,
          `${command} <kata kunci>`,
          "teknologi AI terbaru",
          "Ketik kata kunci yang ingin dicari di Google.",
          "Pencarian Google & Berita"
        )
      );
    }

    const waitMsg = await m.reply("_Sedang mencari di Google..._");
    await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } });

    try {
      const searchRes = await googleSearchNews(queryText);

      if (!searchRes.status || !searchRes.results || searchRes.results.length === 0) {
        await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
        return sock.sendMessage(m.from, {
          text: res.empty(`Tidak ditemukan hasil untuk "*${queryText}*".`),
          edit: waitMsg.key,
        });
      }

      await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });

      const items = searchRes.results.slice(0, 8);
      let caption = `*HASIL PENCARIAN GOOGLE*\n\n> *Kata Kunci:* ${queryText}\n> *Ditemukan:* ${searchRes.results.length} hasil\n\n`;
      items.forEach((item, idx) => {
        caption += `*${idx + 1}. ${item.resource_title}*\n`;
        if (item.origin_node) caption += `   • Sumber: ${item.origin_node}\n`;
        if (item.temporal_stamp) caption += `   • Waktu: ${item.temporal_stamp}\n`;
        caption += `   • Link: ${item.resolved_endpoint}\n\n`;
      });

      return sock.sendMessage(m.from, { text: caption.trim(), edit: waitMsg.key });
    } catch (e) {
      console.error("[GOOGLE ERROR]", e.message);
      await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
      return sock.sendMessage(m.from, {
        text: res.error(`Terjadi kesalahan saat mencari di Google: ${e.message}`),
        edit: waitMsg.key,
      });
    }
  },
};

const gimage = {
  cmd: ["gimage", "googleimage", "gimg"],
  category: "search",
  desc: "Mencari gambar dari Google / Web Image beresolusi tinggi",
  exec: async (m, { sock, text, query, args, command }) => {
    const searchQuery = (query || text || args?.join(" ") || m.query || "").trim();
    if (!searchQuery) {
      return m.reply(
        res.format(
          m.prefix,
          `${command} <kata kunci>`,
          "kucing anggora lucu",
          "Ketik kata kunci gambar yang ingin dicari di Google.",
          "Google Image Search"
        )
      );
    }

    await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } });

    try {
      const results = await googleImageSearch(searchQuery);
      if (!results || results.length === 0) {
        await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
        return m.reply(res.error(`Gambar tidak ditemukan untuk pencarian "*${searchQuery}*".`));
      }

      const sample = results.slice(0, 8);
      const item = sample[Math.floor(Math.random() * sample.length)] || results[0];

      const caption =
        `*GOOGLE IMAGE SEARCH*\n\n` +
        `> *Kata Kunci:* ${searchQuery}\n` +
        `> *Judul:* ${item.title || searchQuery}\n` +
        `> *Tautan:* ${item.url}`;

      let sent = false;
      try {
        const imgBuffer = await axios.get(item.url, {
          responseType: "arraybuffer",
          headers: { "User-Agent": SEARCH_UA },
          timeout: 15000,
        });
        await sock.sendMessage(m.from, { image: Buffer.from(imgBuffer.data), caption: caption.trim() }, { quoted: m });
        sent = true;
      } catch {}

      if (!sent) {
        await sock.sendMessage(m.from, { image: { url: item.url }, caption: caption.trim() }, { quoted: m });
      }

      await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
    } catch (err) {
      console.error("[GIMAGE ERROR]", err.message);
      await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
      return m.reply(res.error(`Gagal mencari gambar: ${err.message}`));
    }
  },
};

const jurnal = {
  cmd: ["jurnal", "gscholar", "scholar"],
  category: "search",
  desc: "Mencari referensi jurnal akademis di Google Scholar.",
  exec: async (m, { sock, query, command }) => {
    if (!query) {
      return m.reply(
        res.format(
          m.prefix,
          `${command} <topik>`,
          "data driven ui/ux design",
          "Pencarian referensi jurnal ilmiah dan publikasi akademis dari Google Scholar.",
          "Cari Artikel & Jurnal Ilmiah"
        )
      );
    }

    await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } });

    try {
      const { data } = await axios.get(`https://scholar.google.com/scholar?q=${encodeURIComponent(query)}&hl=id`, {
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36",
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "Accept-Language": "id,en-US;q=0.7,en;q=0.3",
        },
      });

      const $ = cheerio.load(data);
      const results = [];

      $(".gs_r.gs_or.gs_scl").each((i, el) => {
        if (i < 5) {
          const title = $(el).find(".gs_rt a").text() || $(el).find(".gs_rt").text();
          const link = $(el).find(".gs_rt a").attr("href") || "#";
          const info = $(el).find(".gs_a").text();
          if (title) results.push({ title, link, info });
        }
      });

      if (!results.length) {
        await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
        return m.reply(res.empty(`Jurnal penelitian dengan topik "${query}" tidak ditemukan.`));
      }

      let teks = `『 *GOOGLE SCHOLAR RESULTS* 』\n\n> *Kata Kunci:* "${query}"\n\n`;
      results.forEach((r, i) => {
        teks += `*${i + 1}. ${r.title}*\n   ◦ *Penerbit:* _${r.info}_\n   ◦ *Tautan:* ${r.link}\n\n`;
      });
      teks += `*Catatan :* _Beberapa dokumen mungkin membutuhkan akses institusi untuk Full PDF._`;

      await sock.sendMessage(m.from, { react: { text: "", key: m.key } });
      return m.reply(teks);
    } catch (e) {
      console.error("[SCHOLAR_ERR]", e.message);
      await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
      return m.reply(res.error);
    }
  },
};

const wikipedia = {
  cmd: ["wiki", "wikipedia"],
  category: "search",
  desc: "Mencari artikel ensiklopedia di Wikipedia Indonesia.",
  exec: async (m, { sock, query, command }) => {
    if (!query) {
      return m.reply(
        res.format(
          m.prefix,
          `${command} <topik>`,
          "Albert Einstein",
          "Masukkan topik atau kata kunci ensiklopedia yang ingin dicari.",
          "Pencarian Artikel Wikipedia Indonesia"
        )
      );
    }

    try {
      await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } });

      const searchRes = await fetch(`https://id.wikipedia.org/w/api.php?action=opensearch&format=json&search=${encodeURIComponent(query)}&limit=1`);
      const searchData = await searchRes.json();

      if (!searchData[1]?.length) {
        await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
        return m.reply(res.empty(`Topik "${query}" tidak ditemukan di Wikipedia.`));
      }

      const title = searchData[1][0];
      const detailRes = await fetch(`https://id.wikipedia.org/w/api.php?action=query&format=json&prop=extracts|pageimages&exintro&explaintext&exsentences=5&pithumbsize=1000&titles=${encodeURIComponent(title)}`);
      const detailData = await detailRes.json();
      const pages = detailData.query?.pages || {};
      const result = pages[Object.keys(pages)[0]] || {};

      const thumb = result.thumbnail?.source || null;
      const articleUrl = `https://id.wikipedia.org/wiki/${encodeURIComponent(title)}`;

      const teks =
        `『 *WIKIPEDIA* 』\n\n` +
        `📌 ${result.title || title}\n` +
        `${result.extract || "Tidak ada ringkasan teks deskripsi yang tersedia."}\n\n` +
        `🔗 *Tautan Artikel:* ${articleUrl}`;

      if (thumb) {
        await sock.sendMessage(m.from, { image: { url: thumb }, caption: teks }, { quoted: m });
      } else {
        await m.reply(teks);
      }
      await sock.sendMessage(m.from, { react: { text: "", key: m.key } });
    } catch (e) {
      console.error("[WIKI_ERR]", e);
      await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
      await m.reply("_Terjadi kendala teknis saat memproses data Wikipedia._");
    }
  },
};

const lens = {
  cmd: ["lens", "googlelens"],
  category: "search",
  desc: "Buat tautan pencarian langsung Google Lens (Kecocokan Visual & Persis) tanpa API key.",
  exec: async (m, { sock, command }) => {
    const q = m.quoted || m;
    const mime = (q.msg || q).mimetype || "";
    const mtype = q.type || q.mtype || "";
    const isVisual = /image/.test(mime) || mtype === "imageMessage" || mtype === "stickerMessage";

    if (!isVisual) {
      return m.reply(
        res.format(
          m.prefix,
          command,
          "(kirim / reply gambar atau stiker)",
          "Bot otomatis unggah gambar lalu memberikan tautan Google Lens (Kecocokan Visual & Persis) yang siap diklik.",
          "Pencarian Gambar Langsung via Google Lens"
        )
      );
    }

    await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } });

    try {
      const buffer = await q.download?.();
      if (!buffer?.length) throw new Error("Gagal mengunduh gambar.");

      const imageUrl = await uploadMediaForLens(buffer);
      if (!imageUrl) {
        await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
        return m.reply(res.error("Gagal mengunggah gambar sementara untuk Google Lens."));
      }

      const encoded = encodeURIComponent(imageUrl);
      const visualUrl = `https://lens.google.com/uploadbyurl?url=${encoded}&hl=id&udm=44`;
      const exactUrl = `https://lens.google.com/uploadbyurl?url=${encoded}&hl=id&udm=48`;

      const text = [
        "*GOOGLE LENS*",
        "",
        `> *Kecocokan Visual:*`,
        visualUrl,
        "",
        `> *Kecocokan Persis:*`,
        exactUrl,
        "",
        `_Klik salah satu link di atas untuk langsung melihat semua gambar yang cocok (tautan aktif 24 jam)._`,
      ].join("\n");

      await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
      return await m.reply(text);
    } catch (e) {
      console.error("[GOOGLE_LENS_ERR]", e);
      await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
      return m.reply(res.error(`Gagal memproses Google Lens: ${e.message}`));
    }
  },
};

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

export default [google, gimage, jurnal, wikipedia, lens, pint];

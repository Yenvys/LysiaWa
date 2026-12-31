import axios from "axios";
import * as cheerio from "cheerio";
import FormData from "form-data";
import sharp from "sharp";
import { SEARCH_UA } from "../../src/lib/googleSearch.js";
import { res } from "../../src/response.js";

const PRICE_RE =
  /(?:Rp\.?|IDR|USD|SGD|MYR|AUD|EUR|GBP|US\$|[$€£¥₹])\s?\d[\d.,]*|\d[\d.,]*\s?(?:rb|ribu|jt|juta)\b/i;

const TYPE_UDM = {
  visual: "44",
  products: "37",
  exact: "48",
};

const cleanText = (s) => String(s || "").replace(/\s+/g, " ").trim();
const findPrice = (s) => (PRICE_RE.exec(s || "")?.[0] || "").trim();

function siteFromUrl(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

function extractLdiMap(html) {
  const out = {};
  const m = String(html || "").match(/google\.ldi\s*=\s*(\{[^}]+\})/);
  if (!m) return out;
  try {
    const parsed = JSON.parse(m[1]);
    for (const [k, v] of Object.entries(parsed)) {
      if (k.startsWith("dimg_") && typeof v === "string") {
        out[k] = v.replace(/\\u003d/g, "=").replace(/\\u0026/g, "&");
      }
    }
  } catch {}
  return out;
}

function extractThumb($el, ldiMap) {
  const img = $el.find("img").first();
  if (!img.length) return "";
  const id = img.attr("data-iid") || img.attr("id");
  if (id && ldiMap[id]) return ldiMap[id];
  return img.attr("data-src") || img.attr("src") || "";
}

export function isChallengePage(html, url = "") {
  const lowerUrl = String(url || "").toLowerCase();
  if (lowerUrl.includes("/sorry/")) return "captcha";
  const lowerHtml = String(html || "").toLowerCase();
  if (
    lowerHtml.includes("unusual traffic") ||
    lowerHtml.includes("/sorry/index") ||
    lowerHtml.includes("g-recaptcha")
  ) {
    return "captcha";
  }
  if (
    lowerHtml.includes("/httpservice/retry/enablejs") ||
    (lowerHtml.includes("enablejs") && lowerHtml.includes("javascript"))
  ) {
    return "enablejs";
  }
  return null;
}

export function parseLensHtml(html) {
  const result = {
    visual_matches: [],
    exact_matches: [],
    related_searches: [],
    products: [],
  };
  if (!html || typeof html !== "string") return result;

  const $ = cheerio.load(html);
  const ldiMap = extractLdiMap(html);

  const parseVisualCard = ($el) => {
    const $link = $el.is("a")
      ? $el
      : $el.find("a.LBcIee").first().length
        ? $el.find("a.LBcIee").first()
        : $el.find("a[href]").first();
    const url = $link.attr("href") || "";
    const title = cleanText($link.find(".Yt787").first().text()) || cleanText($link.text());
    const site = cleanText($link.find(".R8BTeb").first().text()) || siteFromUrl(url);
    const thumbnail = extractThumb($el, ldiMap);
    const fullText = cleanText($el.text());
    const price = findPrice(fullText);
    if (!title && !url) return null;
    return { title, url, site, thumbnail, price };
  };

  const seenVisual = new Set();
  $(".vEWxFf, .RCxtQc.my5z3d").each((_, el) => {
    const item = parseVisualCard($(el));
    const key = item?.url || item?.title;
    if (item && key && !seenVisual.has(key)) {
      seenVisual.add(key);
      result.visual_matches.push(item);
    }
  });

  if (!result.visual_matches.length) {
    $("a.LBcIee").each((_, el) => {
      const item = parseVisualCard($(el));
      const key = item?.url || item?.title;
      if (item && key && !seenVisual.has(key)) {
        seenVisual.add(key);
        result.visual_matches.push(item);
      }
    });
  }

  $(".YxbOwd").each((_, el) => {
    const $el = $(el);
    const url = $el.find("a.ngTNl").first().attr("href") || $el.find("a[href]").first().attr("href") || "";
    const title = cleanText($el.find(".ZhosBf").first().text());
    const site = cleanText($el.find(".LbKnXb .xuPcX").first().text()) || siteFromUrl(url);
    const thumbnail = extractThumb($el, ldiMap);
    let size = "";
    $el.find("div.oYQBg span").each((_, sp) => {
      const tx = cleanText($(sp).text());
      if (!size && tx.includes("x")) size = tx;
    });
    const price = findPrice(cleanText($el.text()));
    if (url || title) {
      result.exact_matches.push({ title, url, site, thumbnail, size, price });
    }
  });

  const seenRel = new Set();
  $("a.Kg0xqe").each((_, el) => {
    const $a = $(el);
    const href = $a.attr("href") || "";
    const title = cleanText($a.find(".I9S4yc").first().text()) || cleanText($a.text());
    if (!href && !title) return;
    const url = href.startsWith("http") ? href : href ? `https://www.google.com${href}` : "";
    const key = url || title;
    if (seenRel.has(key)) return;
    seenRel.add(key);
    result.related_searches.push({ title, url });
  });

  $(".dL5zTd, .KZk1Yd").each((_, el) => {
    const $el = $(el);
    const txt = cleanText($el.text());
    const price = findPrice(txt);
    if (price) {
      result.products.push({
        title: txt.slice(0, 200),
        url: $el.find("a[href]").first().attr("href") || "",
        price,
      });
    }
  });

  return result;
}

function mergeCookies(existing, setCookieHeaders) {
  const jar = new Map(existing);
  for (const raw of [].concat(setCookieHeaders || [])) {
    const pair = String(raw || "").split(";")[0];
    const idx = pair.indexOf("=");
    if (idx > 0) jar.set(pair.slice(0, idx).trim(), pair.slice(idx + 1).trim());
  }
  return jar;
}

function cookieHeader(jar) {
  return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
}

function applyUdm(url, resultType) {
  const udm = TYPE_UDM[resultType];
  if (!udm) return url;
  if (/[?&]udm=\d+/.test(url)) return url.replace(/([?&])udm=\d+/, `$1udm=${udm}`);
  return `${url}${url.includes("?") ? "&" : "?"}udm=${udm}`;
}

async function queryGoogleLens({ buffer, imageUrl, resultType = "all" }) {
  const baseHeaders = {
    "User-Agent": SEARCH_UA,
    "Accept-Language": "id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7",
    Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
  };
  let cookies = new Map();
  let startUrl = "";

  if (imageUrl) {
    const r = await axios.get("https://lens.google.com/uploadbyurl", {
      params: { url: imageUrl, hl: "id" },
      headers: baseHeaders,
      maxRedirects: 0,
      validateStatus: (s) => s >= 200 && s < 400,
      timeout: 20000,
    });
    cookies = mergeCookies(cookies, r.headers?.["set-cookie"]);
    startUrl = r.headers?.location || `https://lens.google.com/uploadbyurl?url=${encodeURIComponent(imageUrl)}&hl=id`;
  } else {
    let jpgBuf = buffer;
    try {
      jpgBuf = await sharp(buffer)
        .rotate()
        .resize(1600, 1600, { fit: "inside", withoutEnlargement: true })
        .jpeg({ quality: 88 })
        .toBuffer();
    } catch {}

    const form = new FormData();
    form.append("encoded_image", jpgBuf, { filename: "lens.jpg", contentType: "image/jpeg" });
    const r = await axios.post(`https://lens.google.com/v3/upload?stcs=${Date.now()}`, form, {
      headers: { ...baseHeaders, ...form.getHeaders() },
      maxRedirects: 0,
      maxBodyLength: Infinity,
      validateStatus: (s) => s >= 200 && s < 400,
      timeout: 25000,
    });
    cookies = mergeCookies(cookies, r.headers?.["set-cookie"]);
    startUrl = r.headers?.location || "";
    if (!startUrl) throw new Error(`Upload Google Lens gagal (HTTP ${r.status})`);
  }

  const targetUrl = applyUdm(startUrl, resultType);
  const page = await axios.get(targetUrl, {
    headers: {
      ...baseHeaders,
      ...(cookies.size ? { Cookie: cookieHeader(cookies) } : {}),
    },
    timeout: 25000,
    validateStatus: (s) => s >= 200 && s < 500,
  });

  const finalUrl = page.request?.res?.responseUrl || targetUrl;
  const html = typeof page.data === "string" ? page.data : String(page.data || "");
  const challenge = isChallengePage(html, finalUrl);
  if (challenge) {
    return { status: challenge, finalUrl, parsed: null };
  }

  return { status: "ok", finalUrl, parsed: parseLensHtml(html) };
}

function formatLensReply({ status, finalUrl, parsed }) {
  if (status === "captcha" || status === "enablejs") {
    const reason =
      status === "captcha"
        ? "Google meminta verifikasi captcha untuk permintaan otomatis dari server."
        : "Google meminta browser dengan JavaScript aktif untuk menampilkan hasil.";
    return (
      `🔍 *GOOGLE LENS*\n\n` +
      `⚠️ ${reason}\n` +
      `Buka tautan hasil langsung di browser:\n${finalUrl}`
    );
  }

  const sections = [`🔍 *HASIL GOOGLE LENS*`];
  const exact = parsed?.exact_matches || [];
  const visual = parsed?.visual_matches || [];
  const products = parsed?.products || [];
  const related = parsed?.related_searches || [];

  if (exact.length) {
    sections.push(
      `*🎯 Kecocokan Persis (${exact.length}):*\n` +
        exact
          .slice(0, 5)
          .map((it, i) => {
            const meta = [it.site, it.size, it.price].filter(Boolean).join(" • ");
            return `${i + 1}. *${it.title || it.site || "Sumber"}*${meta ? `\n   _${meta}_` : ""}${it.url ? `\n   ${it.url}` : ""}`;
          })
          .join("\n")
    );
  }

  if (visual.length) {
    sections.push(
      `*🖼️ Kecocokan Visual (${visual.length}):*\n` +
        visual
          .slice(0, 8)
          .map((it, i) => {
            const meta = [it.site, it.price].filter(Boolean).join(" • ");
            return `${i + 1}. *${it.title || it.site || "Hasil"}*${meta ? `\n   _${meta}_` : ""}${it.url ? `\n   ${it.url}` : ""}`;
          })
          .join("\n")
    );
  }

  if (products.length && !visual.some((v) => v.price)) {
    sections.push(
      `*🛒 Produk (${products.length}):*\n` +
        products
          .slice(0, 5)
          .map((it, i) => `${i + 1}. ${it.title} (*${it.price}*)${it.url ? `\n   ${it.url}` : ""}`)
          .join("\n")
    );
  }

  if (related.length) {
    sections.push(
      `*🔎 Pencarian Terkait:*\n` +
        related.slice(0, 5).map((r) => `• ${r.title}`).join("\n")
    );
  }

  if (!exact.length && !visual.length && !products.length) {
    sections.push("_Tidak ada kartu hasil yang ter-parse langsung dari HTML Google._");
  }

  sections.push(`🔗 *Link Google Lens:*\n${finalUrl}`);
  return sections.join("\n\n");
}

const lens = {
  cmd: ["lens", "googlelens"],
  category: "search",
  desc: "Cari gambar mirip, sumber asli, produk, dan harga lewat Google Lens",
  exec: async (m, { sock, query, command }) => {
    const tokens = (query || "").split(/\s+/).filter(Boolean);
    const urlArg = tokens.find((t) => /^https?:\/\//i.test(t)) || "";
    const modeArg = tokens.find((t) => TYPE_UDM[t.toLowerCase()])?.toLowerCase() || "all";

    const q = m.quoted || m;
    const mime = q.mimetype || q.msg?.mimetype || "";
    const mtype = q.type || q.mtype || "";
    const isVisual = /image/.test(mime) || mtype === "imageMessage" || mtype === "stickerMessage";

    if (!isVisual && !urlArg) {
      return m.reply(
        res.format(
          m.prefix,
          `${command} [visual|exact|products] [url]`,
          ["(kirim / reply gambar atau stiker)", `${command} exact`, `${command} https://contoh.com/foto.jpg`],
          "Upload gambar ke Google Lens lalu tampilkan kecocokan visual, kecocokan persis, harga, dan pencarian terkait.",
          "Pencarian Gambar Google Lens"
        )
      );
    }

    await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } }).catch(() => {});

    try {
      let buffer = null;
      if (isVisual && !urlArg) {
        buffer = await q.download?.();
        if (!buffer?.length) throw new Error("Gagal mengunduh gambar.");
      }

      const data = await queryGoogleLens({
        buffer,
        imageUrl: urlArg || undefined,
        resultType: modeArg,
      });

      await sock.sendMessage(m.from, {
        react: { text: data.status === "ok" ? "✅" : "⚠️", key: m.key },
      }).catch(() => {});
      return m.reply(formatLensReply(data));
    } catch (e) {
      console.error("[GOOGLE_LENS_ERR]", e.message);
      await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } }).catch(() => {});
      return m.reply(res.error(`Gagal memproses Google Lens: ${e.message}`));
    }
  },
};

export default lens;

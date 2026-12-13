const BASE_URL = "https://templateviral.web.id";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

function normalizeItem(item) {
  if (!item || !item.id) return null;
  const id = String(item.id);
  return {
    id,
    title: String(item.title || `Template #${id}`).trim(),
    app: item.app === "capcut" ? "capcut" : "alight-motion",
    appLabel: item.app === "capcut" ? "CapCut" : "Alight Motion",
    ratio: String(item.ratio || "9:16"),
    width: Number(item.width) || 0,
    height: Number(item.height) || 0,
    duration: Number(item.duration_s) ? Math.round(Number(item.duration_s) * 10) / 10 : 0,
    slots: Number(item.slots) || 0,
    tier: String(item.tier || "free"),
    hasPreview: Boolean(item.preview),
    url: `${BASE_URL}/t/${encodeURIComponent(id)}`,
    coverUrl: `${BASE_URL}/api/t/${encodeURIComponent(id)}/cover`,
    previewUrl: item.preview ? `${BASE_URL}/api/t/${encodeURIComponent(id)}/preview` : null,
  };
}

async function fetchJson(endpoint, init = {}, timeoutMs = 12000) {
  const resp = await fetch(`${BASE_URL}${endpoint}`, {
    ...init,
    headers: {
      "User-Agent": UA,
      Accept: "application/json",
      ...(init.headers || {}),
    },
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await resp.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {}
  if (!resp.ok) {
    throw new Error(data?.error || `HTTP ${resp.status} dari templateviral.web.id`);
  }
  return data;
}

/**
 * Mengambil daftar template terbaru dengan pagination.
 */
export async function templates(limit = 10, page = 1, app = "") {
  const safeLimit = Math.max(1, Math.min(30, Number(limit) || 10));
  const safePage = Math.max(1, Number(page) || 1);
  const offset = (safePage - 1) * safeLimit;

  const qs = new URLSearchParams({ limit: String(safeLimit) });
  if (offset > 0) qs.set("offset", String(offset));
  if (app === "capcut" || app === "alight-motion") qs.set("app", app);

  const data = await fetchJson(`/api/templates?${qs.toString()}`);
  const items = (Array.isArray(data?.items) ? data.items : []).map(normalizeItem).filter(Boolean);
  return {
    items,
    page: safePage,
    limit: safeLimit,
    hasNext: Boolean(data?.next),
    total: Number(data?.counts?.all) || items.length,
  };
}

/**
 * Mencari template berdasarkan kata kunci (judul, tren, lagu).
 */
export async function search(query, limit = 10, app = "") {
  const q = String(query || "").trim();
  if (!q) return templates(limit, 1, app);

  const safeLimit = Math.max(1, Math.min(30, Number(limit) || 10));
  const qs = new URLSearchParams({ q, limit: String(safeLimit) });
  if (app === "capcut" || app === "alight-motion") qs.set("app", app);

  const data = await fetchJson(`/api/templates?${qs.toString()}`);
  const items = (Array.isArray(data?.items) ? data.items : []).map(normalizeItem).filter(Boolean);
  return {
    query: q,
    items,
    total: items.length,
  };
}

/**
 * Mengambil informasi rinci satu template berdasarkan ID.
 */
export async function detail(id) {
  const cleanId = String(id || "").replace(/^#/, "").trim();
  if (!cleanId) throw new Error("ID template tidak valid.");

  const data = await fetchJson(`/api/t/${encodeURIComponent(cleanId)}`);
  const base = normalizeItem(data);
  if (!base) throw new Error(`Template #${cleanId} tidak ditemukan.`);

  return {
    ...base,
    author: data.author || null,
    songs: Array.isArray(data.songs) ? data.songs.filter(Boolean) : [],
    related: (Array.isArray(data.related) ? data.related : []).map(normalizeItem).filter(Boolean).slice(0, 5),
  };
}

/**
 * Mengambil daftar kategori/grup publik yang tersedia beserta jumlah template-nya.
 */
export async function groups() {
  const [allRes, amRes, ccRes] = await Promise.all([
    fetchJson("/api/templates?limit=1").catch(() => null),
    fetchJson("/api/templates?limit=1&app=alight-motion").catch(() => null),
    fetchJson("/api/templates?limit=1&app=capcut").catch(() => null),
  ]);

  const list = [
    {
      id: "all",
      name: "Semua Template",
      count: Number(allRes?.counts?.all) || 0,
      url: `${BASE_URL}/id`,
    },
    {
      id: "alight-motion",
      name: "Preset Alight Motion",
      count: Number(amRes?.counts?.all) || 0,
      url: `${BASE_URL}/id/alight-motion`,
    },
    {
      id: "capcut",
      name: "Template CapCut",
      count: Number(ccRes?.counts?.all) || 0,
      url: `${BASE_URL}/id/capcut`,
    },
  ];
  return list;
}

/**
 * Memproses tautan mentah (TikTok, YouTube, CapCut, Alight Motion) lewat endpoint resolve-link.
 */
export async function resolveLink(url) {
  const cleanUrl = String(url || "").trim();
  if (!/^https?:\/\//i.test(cleanUrl)) {
    throw new Error("Tautan tidak valid. Masukkan URL lengkap (https://...).");
  }

  const data = await fetchJson(
    "/api/resolve-link",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: cleanUrl }),
    },
    20000
  );

  const presets = (Array.isArray(data?.presets) ? data.presets : []).map((p) => {
    const id = p?.template || p?.id || null;
    return {
      id: id ? String(id) : null,
      title: p?.title || p?.name || (id ? `Template #${id}` : "Preset"),
      app: p?.app || "",
      url: id ? `${BASE_URL}/t/${encodeURIComponent(id)}` : p?.url || null,
      raw: p,
    };
  });

  return {
    sourceUrl: cleanUrl,
    presets,
    raw: data,
  };
}

export default {
  templates,
  search,
  detail,
  groups,
  resolveLink,
};

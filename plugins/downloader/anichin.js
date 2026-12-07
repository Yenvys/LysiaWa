import { res } from "../../src/response.js";
import { isCommandMessage } from "../../src/utils.js";
import {
  downloadAnichinMirror,
  fetchPosterJpegBuffer,
  getAnichinEpisode,
  getAnichinSeries,
  searchAnichin,
} from "../../src/scrape/anichin.js";

const SESSION_TTL_MS = 15 * 60 * 1000;
const anichinSessions = new Map();

function saveSession(msgId, data) {
  if (!msgId) return;
  const now = Date.now();
  for (const [k, v] of anichinSessions.entries()) {
    if (now - (v.createdAt || 0) > SESSION_TTL_MS) anichinSessions.delete(k);
  }
  anichinSessions.set(msgId, { ...data, createdAt: now });
}

function getSession(msgId) {
  if (!msgId) return null;
  const entry = anichinSessions.get(msgId);
  if (!entry) return null;
  if (Date.now() - entry.createdAt > SESSION_TTL_MS) {
    anichinSessions.delete(msgId);
    return null;
  }
  return entry;
}

function sanitizeFileName(name = "Anichin_Episode") {
  return (
    String(name || "Anichin_Episode")
      .replace(/[\\/:*?"<>|]/g, "")
      .replace(/\s+/g, "_")
      .slice(0, 75) || "Anichin_Episode"
  );
}

function extractQuality(raw = "") {
  const m = String(raw || "").match(/(?:^|\s)--?(360|480|720|1080)p?(?=\s|$)|\b(360|480|720|1080)p?\b/i);
  return m ? m[1] || m[2] : "720";
}

function normalizeEpisodeKey(val = "") {
  const s = String(val || "").trim().toLowerCase();
  if (/^\d+(?:\.\d+)?$/.test(s)) return String(Number(s));
  return s;
}

function formatFallbackLinks(ep) {
  const lines = [`*${ep.title}*`, `> Halaman: ${ep.url}`];
  if (ep.mirrors?.length) {
    lines.push("", "*Link Streaming (Mirror):*");
    for (const mirror of ep.mirrors.slice(0, 6)) {
      lines.push(`• ${mirror.label}: ${mirror.url}`);
    }
  }
  if (ep.downloads?.length) {
    lines.push("", "*Link Download:*");
    for (const grp of ep.downloads.slice(0, 4)) {
      const linkText = grp.links
        .slice(0, 3)
        .map((l) => `${l.label}: ${l.url}`)
        .join(" | ");
      lines.push(`• *${grp.quality}* — ${linkText}`);
    }
  }
  return lines.join("\n");
}

async function sendSeriesDetail(sock, m, seriesUrl) {
  const series = await getAnichinSeries(seriesUrl);
  const posterBuf = await fetchPosterJpegBuffer(series.thumbnail);

  const eps = series.episodes || [];
  const latestNum = eps[0]?.number || "-";
  const firstNum = eps[eps.length - 1]?.number || "-";
  const recentPreview = eps
    .slice(0, 5)
    .map((e) => `Ep ${e.number}`)
    .join(", ");

  const synopsisShort = series.synopsis
    ? series.synopsis.length > 420
      ? `${series.synopsis.slice(0, 420).trim()}...`
      : series.synopsis
    : "Tidak ada sinopsis.";

  const sampleEp = latestNum !== "-" ? latestNum : "1";
  const caption =
    `*${series.title}*\n` +
    (series.altTitle ? `_${series.altTitle}_\n` : "") +
    `\n` +
    `> *Rating:* ${series.rating}\n` +
    `> *Status:* ${series.status} (${series.type})\n` +
    `> *Studio:* ${series.studio}\n` +
    `> *Durasi:* ${series.duration}\n` +
    `> *Rilis:* ${series.released}\n` +
    (series.genres.length ? `> *Genre:* ${series.genres.join(", ")}\n` : "") +
    `> *Episode:* ${eps.length ? `${eps.length} ep (Ep ${firstNum} – ${latestNum})` : "Belum ada"}\n` +
    (recentPreview ? `> *Terbaru:* ${recentPreview}\n` : "") +
    `\n*Sinopsis:*\n${synopsisShort}\n\n` +
    (eps.length
      ? `*Download Episode (Dokumen MP4):*\n` +
      `> *Resolusi:* \`360p\` · \`480p\` · \`720p\` _(default)_ · \`1080p\`\n` +
      `> *Cara:* Reply pesan ini dengan \`<episode> -<resolusi>\`\n` +
      `> *Contoh:* \`${sampleEp}\`, \`${sampleEp} -720p\`, \`${sampleEp} -480p\``
      : `_Belum ada episode tersedia._`);

  const sent = posterBuf
    ? await sock.sendMessage(m.from, { image: posterBuf, caption }, { quoted: m })
    : await m.reply(caption);

  if (sent?.key?.id && eps.length) {
    saveSession(sent.key.id, {
      step: "series",
      series,
    });
  }
}

async function sendEpisodeDocument(sock, m, episodeUrl, quality = "720") {
  await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } });
  const waitMsg = await m.reply(`_Mengambil episode Anichin (${quality}p) dan menyiapkan dokumen MP4..._`);

  try {
    const ep = await getAnichinEpisode(episodeUrl);
    if (!ep.mirrors.length && !ep.downloads.length) {
      throw new Error("Server video atau link unduhan tidak ditemukan di halaman episode ini.");
    }

    let dl = null;
    try {
      dl = await downloadAnichinMirror(ep.mirrors, { quality, maxSizeMb: 350 });
    } catch (dlErr) {
      console.warn("[ANICHIN_DL_FALLBACK]", dlErr.message);
      await sock.sendMessage(m.from, { react: { text: "⚠️", key: m.key } });
      const fallbackText =
        `⚠️ *Unduhan langsung gagal:* ${dlErr.message}\n\n` +
        `Berikut tautan streaming & download alternatif:\n\n` +
        formatFallbackLinks(ep);
      return await sock.sendMessage(m.from, { text: fallbackText, edit: waitMsg.key }).catch(() => m.reply(fallbackText));
    }

    try {
      const fileName = `${sanitizeFileName(ep.title)}_${quality}p.mp4`;
      const caption =
        `*${ep.title}*\n` +
        `> *Kualitas:* ${quality}p\n` +
        `> *Ukuran:* ${dl.sizeMb.toFixed(1)} MB\n` +
        `> *Server:* ${dl.mirrorLabel}\n` +
        `> *Format:* Dokumen MP4`;

      await sock.sendMessage(
        m.from,
        { text: `_Mengunggah dokumen MP4 (${dl.sizeMb.toFixed(1)} MB)..._`, edit: waitMsg.key }
      ).catch(() => { });

      await sock.sendMessage(
        m.from,
        {
          document: { url: dl.filePath },
          mimetype: "video/mp4",
          fileName,
          caption,
        },
        { quoted: m }
      );

      const doneSummary =
        `✅ *ANICHIN EPISODE SELESAI DIUNDUH*\n\n` +
        `> *Episode:* ${ep.title}\n` +
        `> *Kualitas:* ${quality}p\n` +
        `> *Ukuran:* ${dl.sizeMb.toFixed(1)} MB\n` +
        `> *Server:* ${dl.mirrorLabel}\n` +
        `> *Sumber:* ${ep.url}`;

      await sock.sendMessage(m.from, { text: doneSummary, edit: waitMsg.key }).catch(() => { });
      await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
    } finally {
      dl.cleanup();
    }
  } catch (err) {
    console.error("[ANICHIN_EP_ERR]", err);
    await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
    const errText = res.error(`Gagal memproses episode Anichin: ${err.message}`);
    await sock.sendMessage(m.from, { text: errText, edit: waitMsg.key }).catch(() => m.reply(errText));
  }
}

const anichinPlugin = {
  cmd: ["anichin", "donghua", "anichindl"],
  category: "downloader",
  desc: "Cari donghua di anichin.moe, lihat detail poster, dan download episode sebagai dokumen MP4",
  exec: async (m, { sock, query, text, command }) => {
    const rawInput = (query || text || m.quoted?.text || m.quoted?.caption || "").trim();
    if (!rawInput) {
      return m.reply(
        res.format(
          m.prefix,
          command,
          ["swallowed star", "https://anichin.moe/swallowed-star/", "https://anichin.moe/swallowed-star-episode-253-subtitle-indonesia/ -720p"],
          "Cari judul donghua (reply nomor untuk lihat detail + poster, lalu reply `<episode> -<resolusi>` untuk download dokumen MP4).\nResolusi tersedia: `-360p`, `-480p`, `-720p` (default), `-1080p`.",
          "Anichin Donghua Search & Downloader"
        )
      );
    }

    const urlMatch = rawInput.match(/https?:\/\/(?:www\.)?anichin\.moe\/[^\s]+/i);
    if (urlMatch) {
      const targetUrl = urlMatch[0];
      const quality = extractQuality(rawInput.replace(targetUrl, ""));
      if (/episode/i.test(targetUrl) || command === "anichindl") {
        return sendEpisodeDocument(sock, m, targetUrl, quality);
      }

      await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } });
      try {
        await sendSeriesDetail(sock, m, targetUrl);
        await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
      } catch (err) {
        await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
        return m.reply(res.error(`Gagal mengambil detail Anichin: ${err.message}`));
      }
      return;
    }

    await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } });
    try {
      const results = await searchAnichin(rawInput, 10);
      if (!results.length) {
        await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
        return m.reply(res.empty(`Donghua "*${rawInput}*" tidak ditemukan di Anichin.`));
      }

      if (results.length === 1) {
        await sendSeriesDetail(sock, m, results[0].url);
        await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
        return;
      }

      const lines = results.map((item, idx) => {
        const meta = [item.type, item.status].filter(Boolean).join(" · ");
        return `*${idx + 1}.* ${item.title}${meta ? `\n     └ _${meta}_` : ""}`;
      });

      const listMsg =
        `*HASIL PENCARIAN ANICHIN*\n` +
        `> *Kata Kunci:* ${rawInput}\n` +
        `> *Ditemukan:* ${results.length} judul\n\n` +
        `${lines.join("\n\n")}\n\n` +
        `_Reply pesan ini dengan nomor (*1–${results.length}*) untuk melihat poster, detail & daftar episode._`;

      const sent = await m.reply(listMsg);
      if (sent?.key?.id) {
        saveSession(sent.key.id, { step: "search", results });
      }
      await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
    } catch (err) {
      console.error("[ANICHIN_SEARCH_ERR]", err);
      await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
      return m.reply(res.error(`Gagal mencari di Anichin: ${err.message}`));
    }
  },

  after: async (m, { sock, handler }) => {
    if (!m.quoted?.id) return;
    const session = getSession(m.quoted.id);
    if (!session) return;
    if (isCommandMessage(handler, m.body)) return;

    const replyText = (m.text || m.body || "").trim();
    if (!replyText) return;

    if (session.step === "search") {
      const match = replyText.match(/^(\d{1,2})$/);
      if (!match) return;
      const idx = parseInt(match[1], 10) - 1;
      const chosen = session.results?.[idx];
      if (!chosen) return m.reply(res.warn(`Pilih nomor antara 1 sampai ${session.results.length}.`));

      await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } });
      try {
        await sendSeriesDetail(sock, m, chosen.url);
        await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
      } catch (err) {
        await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
        await m.reply(res.error(`Gagal mengambil detail: ${err.message}`));
      }
      return;
    }

    if (session.step === "series") {
      const epMatch = replyText.match(/^(?:ep(?:isode)?\s*)?(movie|dl|\d+(?:\.\d+)?)(?:\s+--?(360|480|720|1080)p?|\s+(360|480|720|1080)p?)?$/i);
      if (!epMatch) return;
      const wantedRaw = epMatch[1].toLowerCase();
      const wantedKey = normalizeEpisodeKey(wantedRaw);
      const quality = epMatch[2] || epMatch[3] || "720";

      const episodes = session.series?.episodes || [];
      let found = episodes.find((e) => normalizeEpisodeKey(e.number) === wantedKey);
      if (!found && episodes.length === 1 && (wantedKey === "1" || wantedRaw === "movie" || wantedRaw === "dl")) {
        found = episodes[0];
      }
      if (!found) {
        const latest = episodes[0]?.number || "-";
        const first = episodes[episodes.length - 1]?.number || "-";
        return m.reply(res.empty(`Episode *${epMatch[1]}* tidak ditemukan (tersedia Ep ${first} – ${latest}).`));
      }

      return sendEpisodeDocument(sock, m, found.url, quality);
    }
  },
};

export default anichinPlugin;

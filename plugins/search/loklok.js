import axios from "axios";
import { res } from "../../src/response.js";
import { CINEMETA_URL, editWait } from "../../src/lib/streaming.js";

export const loklok = {
  cmd: ["loklok"],
  category: "search",
  desc: "Cari serial, film, dan daftar episode streaming",
  exec: async (m, { sock, args, text, command }) => {
    const sub = (args[0] || "").toLowerCase();

    if (!text) {
      return m.reply(
        res.format(
          m.prefix,
          command,
          "solo leveling",
          `Opsi episode:\n• ${m.prefix + command} ep <id> (Melihat daftar episode serial)\n• ${m.prefix + command} stream <id> [season] [episode] (Ambil link stream episode)`,
          "Loklok Series & Movies Explorer"
        )
      );
    }

    if (sub === "ep" || sub === "episode") {
      const rawTarget = args[1] || "";
      const targetId = (rawTarget.match(/tt\d+/i) || [rawTarget])[0];
      if (!targetId) {
        return m.reply(res.warn(`Format: \`${m.prefix + command} ep <id_serial>\` (contoh: tt21209876)`));
      }

      const waitMsg = await m.reply("_Memuat daftar episode..._");
      await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } });

      try {
        const { data } = await axios.get(`${CINEMETA_URL}/meta/series/${targetId}.json`, { timeout: 15000 });
        const meta = data?.meta;
        const videos = meta?.videos || [];

        if (!meta || videos.length === 0) {
          await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
          return editWait(sock, m, waitMsg, res.empty(`Daftar episode untuk serial dengan ID \`${targetId}\` tidak ditemukan.`));
        }

        let out = `*DAFTAR EPISODE: ${meta.name.toUpperCase()}*\n\n> *Total Episode:* ${videos.length}\n`;
        if (meta.imdbRating) out += `> *Rating:* ${meta.imdbRating}\n`;
        out += `\n*Daftar Episode:*\n`;

        const regularVideos = videos.filter((v) => (v.season || 0) > 0);
        const displayList = (regularVideos.length > 0 ? regularVideos : videos).slice(0, 8);

        displayList.forEach((v) => {
          const s = v.season ?? 1;
          const e = v.episode ?? v.number ?? 1;
          out += `• *S${s} E${e}:* ${v.name || `Episode ${e}`}\n`;
        });
        out += `\n_Putar episode dengan: \`${m.prefix + command} stream ${targetId} 1 1\`_`;

        await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
        return editWait(sock, m, waitMsg, out.trim());
      } catch (e) {
        console.error("[LOKLOK EPISODES ERROR]", e.message);
        await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
        return editWait(sock, m, waitMsg, res.error(`Gagal memuat episode serial: ${e.message}`));
      }
    }

    if (sub === "stream") {
      const rawTarget = args[1] || "";
      const targetId = (rawTarget.match(/tt\d+/i) || [rawTarget])[0];
      const season = parseInt(args[2], 10) || 1;
      const episode = parseInt(args[3], 10) || 1;

      if (!targetId) {
        return m.reply(res.warn(`Format: \`${m.prefix + command} stream <id_serial> [season] [episode]\``));
      }

      const waitMsg = await m.reply("_Menyiapkan server streaming..._");
      await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } });

      const streamIndo = `https://www.nontongo.win/embed/tv/${targetId}/${season}/${episode}`;
      const streamBackup = `https://vidsrc.cc/v2/embed/tv/${targetId}/${season}/${episode}`;

      const out =
        `*LINK STREAMING SERIAL*\n\n` +
        `> *IMDb ID:* \`${targetId}\`\n` +
        `> *Episode:* Season ${season} Episode ${episode}\n\n` +
        `*Pilihan Server Streaming:*\n` +
        `• *Server Utama (Sub Indo):*\n${streamIndo}\n\n` +
        `• *Server Cadangan (HD):*\n${streamBackup}\n\n` +
        `_Buka tautan di browser untuk menonton langsung._`;

      await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
      return editWait(sock, m, waitMsg, out.trim());
    }

    const searchQuery = text.trim();
    const waitMsg = await m.reply("_Sedang mencari serial / film..._");
    await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } });

    try {
      const [seriesRes, movieRes] = await Promise.allSettled([
        axios.get(`${CINEMETA_URL}/catalog/series/top/search=${encodeURIComponent(searchQuery)}.json`, { timeout: 12000 }),
        axios.get(`${CINEMETA_URL}/catalog/movie/top/search=${encodeURIComponent(searchQuery)}.json`, { timeout: 12000 }),
      ]);

      const seriesList = seriesRes.status === "fulfilled" ? seriesRes.value.data?.metas || [] : [];
      const movieList = movieRes.status === "fulfilled" ? movieRes.value.data?.metas || [] : [];
      const combined = [...seriesList, ...movieList];

      if (combined.length === 0) {
        await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
        return editWait(sock, m, waitMsg, res.empty(`Serial/Film "*${searchQuery}*" tidak ditemukan.`));
      }

      let out = `*HASIL PENCARIAN LOKLOK*\n\n> *Kata Kunci:* ${searchQuery}\n\n`;
      combined.slice(0, 7).forEach((item, idx) => {
        const typeLabel = item.type === "series" ? "Series" : "Movie";
        out += `*${idx + 1}. ${item.name}* (${item.releaseInfo || item.year || "-"})\n`;
        out += `   • Tipe: ${typeLabel}\n`;
        out += `   • ID: \`${item.id || item.imdb_id}\`\n\n`;
      });
      out += `_Ketik \`${m.prefix + command} ep <id>\` untuk melihat episode series atau \`${m.prefix}lk21 stream <id>\` untuk film._`;

      await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
      return editWait(sock, m, waitMsg, out.trim());
    } catch (e) {
      console.error("[LOKLOK SEARCH ERROR]", e.message);
      await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
      return editWait(sock, m, waitMsg, res.error(`Gagal mencari: ${e.message}`));
    }
  },
};

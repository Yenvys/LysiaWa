import axios from "axios";
import * as cheerio from "cheerio";
import { res } from "../../src/response.js";
import { STREAM_UA, editWait } from "../../src/lib/streaming.js";

export const iqiyi = {
  cmd: ["iqiyi", "iq"],
  category: "search",
  desc: "Cari drama, anime, dan film resmi di iQIYI",
  exec: async (m, { sock, text, command }) => {
    if (!text) {
      return m.reply(
        res.format(
          m.prefix,
          command,
          "love between fairy and devil",
          "Ketik judul drama atau anime yang ingin dicari di iQIYI.",
          "iQIYI Streaming Search"
        )
      );
    }

    const waitMsg = await m.reply("_Sedang mencari di iQIYI..._");
    await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } });

    try {
      const query = text.trim();
      const searchUrl = `https://www.iq.com/search?query=${encodeURIComponent(query)}`;
      const { data } = await axios.get(searchUrl, {
        headers: {
          "User-Agent": STREAM_UA,
          "Accept-Language": "id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7",
        },
        timeout: 15000,
      });

      const $ = cheerio.load(data);
      const nextDataRaw = $("#__NEXT_DATA__").html();
      let videos = [];

      if (nextDataRaw) {
        try {
          const nextJson = JSON.parse(nextDataRaw);
          videos = nextJson?.props?.initialState?.search?.result?.videos || [];
        } catch {}
      }

      if (!Array.isArray(videos) || videos.length === 0) {
        await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
        return editWait(sock, m, waitMsg, res.empty(`Konten "*${query}*" tidak ditemukan di iQIYI.`));
      }

      let out = `*HASIL PENCARIAN iQIYI*\n\n> *Kata Kunci:* ${query}\n\n`;
      const cleanTitle = (raw) => (raw || "").replace(/<[^>]+>/g, "").trim();

      videos.slice(0, 6).forEach((item, idx) => {
        const title = cleanTitle(item.name);
        const year = item.publishYear || "-";
        const tags = item.categoryTagMap?.TypeDy?.map((t) => t.name).join(", ") || "";
        const playUrl = item.albumUrl
          ? item.albumUrl.startsWith("//")
            ? `https:${item.albumUrl}`
            : item.albumUrl
          : `https://www.iq.com/search?query=${encodeURIComponent(title)}`;

        out += `*${idx + 1}. ${title}* (${year})\n`;
        if (tags) out += `   • Genre: ${tags}\n`;
        if (item.director) out += `   • Sutradara: ${cleanTitle(item.director)}\n`;
        out += `   • Tautan: ${playUrl}\n\n`;
      });

      out += `_Buka tautan untuk menonton langsung._`;

      await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
      return editWait(sock, m, waitMsg, out.trim());
    } catch (e) {
      console.error("[IQIYI ERROR]", e.message);
      await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
      return editWait(sock, m, waitMsg, res.error(`Gagal mencari di iQIYI: ${e.message}`));
    }
  },
};

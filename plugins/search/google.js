import axios from "axios";
import * as cheerio from "cheerio";
import { res } from "../../src/response.js";
import { SEARCH_UA } from "../../src/lib/googleSearch.js";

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

export default google;

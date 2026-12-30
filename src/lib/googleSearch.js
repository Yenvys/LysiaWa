import axios from "axios";
import * as cheerio from "cheerio";

export const SEARCH_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

export async function googleImageSearch(query) {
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

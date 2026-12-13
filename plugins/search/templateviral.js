import tv from "../../src/scrape/templateviral.js";
import { res } from "../../src/response.js";

function formatTemplateList(title, items, pfx, extraFooter = "") {
  if (!items.length) return res.empty("Tidak ada template yang cocok dengan pencarian tersebut.");
  const rows = items.map((it, i) => {
    const dur = it.duration ? `${it.duration}s` : "-";
    const slots = it.slots ? `${it.slots} foto` : "-";
    return `*${i + 1}. ${it.title}*\n> ID: \`${it.id}\` • ${it.appLabel} • ${it.ratio} • ${slots} • ${dur}\n> ${it.url}`;
  });
  return [
    `『 *${title}* 』`,
    "",
    rows.join("\n\n"),
    "",
    extraFooter || `_Preview video & detail: \`${pfx}template <ID>\` (contoh: \`${pfx}template ${items[0].id}\`)_`,
  ].join("\n");
}

async function fetchMediaBuf(url, maxBytes = 12 * 1024 * 1024) {
  if (!url) return null;
  try {
    const r = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" },
      signal: AbortSignal.timeout(15000),
    });
    if (!r.ok) return null;
    const buf = Buffer.from(await r.arrayBuffer());
    return buf.length > 0 && buf.length <= maxBytes ? buf : null;
  } catch {
    return null;
  }
}

export default {
  cmd: ["template", "tpl", "capcut", "am", "preset"],
  category: "search",
  desc: "Cari template CapCut & preset Alight Motion viral (terbaru, cari, detail preview, kategori, resolve link)",
  exec: async (m, { sock, args, query, command }) => {
    const pfx = m.prefix ?? ".";
    const cmd = (command || "template").toLowerCase();
    const forcedApp = cmd === "capcut" ? "capcut" : cmd === "am" ? "alight-motion" : "";
    const raw = String(query || args.join(" ") || "").trim();
    const sub = (args[0] || "").toLowerCase();

    await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } }).catch(() => {});

    try {
      // 1. Groups / Categories (`.template groups` / `.template kategori`)
      if (sub === "groups" || sub === "group" || sub === "kategori" || sub === "cat") {
        const list = await tv.groups();
        const lines = list.map((g) => `• *${g.name}* — ${g.count} template\n> ${g.url}`);
        await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } }).catch(() => {});
        return m.reply(
          [
            "『 *KATEGORI TEMPLATE VIRAL* 』",
            "",
            lines.join("\n\n"),
            "",
            `_Pakai \`${pfx}capcut\`, \`${pfx}am\`, atau \`${pfx}template <kata kunci>\` untuk mencari._`,
          ].join("\n")
        );
      }

      // 2. Resolve raw link (TikTok, YouTube, CapCut, Alight Motion)
      const urlMatch = raw.match(/https?:\/\/\S+/i);
      if (urlMatch || sub === "resolve" || sub === "link") {
        const targetUrl = urlMatch?.[0] || args[1] || "";
        if (!targetUrl) {
          await sock.sendMessage(m.from, { react: { text: "", key: m.key } }).catch(() => {});
          return m.reply(
            res.format(
              pfx,
              `${cmd} <link TikTok / YouTube / CapCut / AM>`,
              ["https://vt.tiktok.com/xxxx/"],
              "Mengekstrak preset/template dari tautan video agar siap dipakai di editor.",
              "Resolve Link Template Viral"
            )
          );
        }
        const resolved = await tv.resolveLink(targetUrl);
        await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } }).catch(() => {});
        if (!resolved.presets.length) {
          return m.reply(
            res.empty(
              "Tidak ditemukan preset CapCut/Alight Motion di dalam link tersebut (pastikan link video menyertakan link template/preset)."
            )
          );
        }
        const rows = resolved.presets.map(
          (p, i) => `*${i + 1}. ${p.title}*${p.id ? ` (ID: \`${p.id}\`)` : ""}\n> ${p.url || "-"}`
        );
        return m.reply(
          [
            "『 *HASIL RESOLVE LINK TEMPLATE* 』",
            "",
            rows.join("\n\n"),
            "",
            `_Buka link di atas untuk langsung ganti foto & export MP4 di browser._`,
          ].join("\n")
        );
      }

      // 3. Detail by ID (`.template 69`, `.template #69`, `.template detail 69`)
      const detailIdMatch =
        raw.match(/^#?(\d{1,6})$/) ||
        raw.match(/^(?:detail|info|get)\s+#?(\d{1,6})$/i);
      if (detailIdMatch) {
        const info = await tv.detail(detailIdMatch[1]);
        const caption = [
          `*${info.title}*`,
          `> • *ID:* \`${info.id}\` (${info.appLabel})`,
          `> • *Rasio:* ${info.ratio}${info.width && info.height ? ` (${info.width}x${info.height})` : ""}`,
          `> • *Slot Foto:* ${info.slots || "-"} • *Durasi:* ${info.duration ? `${info.duration}s` : "-"}`,
          info.songs.length ? `> • *Audio:* ${info.songs.join(", ")}` : null,
          `> • *Editor:* ${info.url}`,
          info.related.length
            ? `\n*Terkait:* ${info.related.slice(0, 3).map((r) => `\`${r.id}\` (${r.title.slice(0, 22)})`).join(" • ")}`
            : null,
        ]
          .filter(Boolean)
          .join("\n");

        const videoBuf = info.previewUrl ? await fetchMediaBuf(info.previewUrl) : null;
        if (videoBuf) {
          await sock.sendMessage(m.from, { video: videoBuf, mimetype: "video/mp4", caption }, { quoted: m });
        } else {
          const coverBuf = await fetchMediaBuf(info.coverUrl);
          if (coverBuf) {
            await sock.sendMessage(m.from, { image: coverBuf, caption }, { quoted: m });
          } else {
            await m.reply(caption);
          }
        }
        await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } }).catch(() => {});
        return;
      }

      // 4. Latest templates with pagination (`.template`, `.capcut`, `.am`, `.template page 2`, `.template p2`)
      const pageMatch = !raw ? [null, "1"] : raw.match(/^(?:p|page|hal|halaman)\s*(\d{1,3})$/i);
      if (pageMatch) {
        const page = Number(pageMatch[1]) || 1;
        const data = await tv.templates(6, page, forcedApp);
        const heading = forcedApp === "capcut"
          ? `TEMPLATE CAPCUT TERBARU (Hal. ${page})`
          : forcedApp === "alight-motion"
            ? `PRESET ALIGHT MOTION TERBARU (Hal. ${page})`
            : `TEMPLATE VIRAL TERBARU (Hal. ${page})`;
        const footer =
          `_Preview video: \`${pfx}template <ID>\` • Cari: \`${pfx}${cmd} <kata kunci>\` • Kategori: \`${pfx}template groups\`_` +
          (data.hasNext ? `\n_Halaman berikutnya: \`${pfx}${cmd} p${page + 1}\`_` : "");

        await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } }).catch(() => {});
        return m.reply(formatTemplateList(heading, data.items, pfx, footer));
      }

      // 5. Search by keyword (`.template jj`, `.capcut soft`, `.am hardtekk`)
      const found = await tv.search(raw, 6, forcedApp);
      const heading = `HASIL CARI TEMPLATE: "${raw}"`;
      await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } }).catch(() => {});
      return m.reply(formatTemplateList(heading, found.items, pfx));
    } catch (err) {
      console.error("[TEMPLATEVIRAL_ERR]", err);
      await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } }).catch(() => {});
      return m.reply(res.error(`Gagal memuat template: ${err?.message || err}`));
    }
  },
};

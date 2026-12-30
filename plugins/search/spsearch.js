import { res } from "../../src/response.js";
import { searchStickerPacks, getStickerPackDetails, downloadAndProcessPack } from "../../src/lib/stickerly.js";
import { sendCustomStickerPack } from "../../src/lib/stickerpack.js";

const stickerSessions = new Map();

async function sendStickerPackResult(sock, m, packDetails, metaFallback = {}) {
  const stickerBuffers = await downloadAndProcessPack(packDetails, { maxStickers: 60, concurrency: 5 });
  if (!stickerBuffers || stickerBuffers.length === 0) {
    await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } }).catch(() => {});
    return m.reply(res.error(`Gagal mengunduh atau mengonversi stiker dari pack *${packDetails.name || metaFallback.name}*.`));
  }

  await sendCustomStickerPack(sock, m.from, stickerBuffers, {
    name: packDetails.name || metaFallback.name,
    publisher: packDetails.author || metaFallback.author,
    quoted: m,
  });

  await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } }).catch(() => {});
}

const spsearch = {
  cmd: ["spsearch", "packsearch", "stickerly", "sps", "caristicker", "spacksearch"],
  category: "search",
  desc: "Mencari dan mengunduh sticker pack dari Sticker.ly secara interaktif",

  exec: async (m, { sock, args, query, command }) => {
    const q = String(query || args.join(" ") || "").trim();

    if (!q) {
      return m.reply(
        res.format(
          m.prefix,
          `${command} <kata kunci | link>`,
          ["kucing", "lucu", "https://sticker.ly/s/WTKUQD"],
          "• Bot akan mencari sticker pack di Sticker.ly\n" +
          "• Balas (reply) pesan hasil pencarian dengan nomor urut (1 - 10) untuk mengunduh sticker pack secara otomatis",
          "Mencari dan mengunduh sticker pack dari Sticker.ly"
        )
      );
    }

    let directPackId = null;
    if (q.includes("sticker.ly/s/")) {
      const parts = q.split("sticker.ly/s/")[1];
      directPackId = parts?.split(/[\/\?#\s]/)[0]?.trim().toUpperCase();
    }

    if (directPackId) {
      await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } }).catch(() => {});

      const packDetails = await getStickerPackDetails(directPackId).catch(() => null);
      if (!packDetails || (packDetails.stickers?.length === 0 && packDetails.resourceFiles?.length === 0)) {
        await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } }).catch(() => {});
        return m.reply(res.error(`Gagal menemukan sticker pack dengan ID/link *${directPackId}*.`));
      }

      await sock.sendMessage(
        m.from,
        { text: `📦 Menyiapkan dan mengunduh sticker pack *"${packDetails.name}"* (${packDetails.count} stiker) oleh *${packDetails.author}*...\nHarap tunggu sebentar ✨` },
        { quoted: m }
      );

      return sendStickerPackResult(sock, m, packDetails);
    }

    await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } }).catch(() => {});

    const packs = await searchStickerPacks(q, 10);
    if (!packs || packs.length === 0) {
      await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } }).catch(() => {});
      return m.reply(res.error(`Tidak ditemukan sticker pack dengan kata kunci *"${q}"* di Sticker.ly. Silakan coba kata kunci lain.`));
    }

    let listText = `📦 HASIL PENCARIAN STICKER.LY\n> Kata Kunci: ${q}\n> Ditemukan: ${packs.length} Sticker Pack\n\n`;
    packs.forEach((p, idx) => {
      const type = p.isAnimated ? "Animasi" : "Statis";
      const cleanName = (p.name || "Sticker Pack").replace(/\*/g, "").replace(/\s+/g, " ").trim();
      const cleanAuthor = (p.author || "Unknown").replace(/\*/g, "").replace(/\s+/g, " ").trim();
      listText += `*${idx + 1}. ${cleanName}*\n> • Author: ${cleanAuthor}\n> • Tipe: ${type} (${p.count} stiker)\n> • ID: ${p.id}\n\n`;
    });
    listText += `> ────────────────────────\n> Balas (reply) pesan ini dengan nomor pilihan (1 - ${packs.length}) untuk mengunduh sticker pack!\n> ⏱️ Sesi pemilihan berlaku selama 2 menit.`;

    const sent = await sock.sendMessage(m.from, { text: listText }, { quoted: m });

    if (stickerSessions.has(m.from)) {
      clearTimeout(stickerSessions.get(m.from).timeout);
    }

    const timeout = setTimeout(() => {
      stickerSessions.delete(m.from);
    }, 120000);

    stickerSessions.set(m.from, {
      messageId: sent?.key?.id,
      sender: m.sender,
      keyword: q,
      packs,
      timeout,
    });

    await sock.sendMessage(m.from, { react: { text: "🔍", key: m.key } }).catch(() => {});
  },

  after: async (m, { sock }) => {
    if (!stickerSessions.has(m.from)) return;
    const session = stickerSessions.get(m.from);

    const quotedId = m.quoted?.id || m.quoted?.key?.id;
    if (!quotedId || quotedId !== session.messageId) return;

    const choice = parseInt(String(m.body || "").trim(), 10);
    if (isNaN(choice) || choice < 1 || choice > session.packs.length) {
      return m.reply(res.warn(`Pilihan tidak valid! Balas dengan nomor urut antara *1 sampai ${session.packs.length}*.`));
    }

    clearTimeout(session.timeout);
    stickerSessions.delete(m.from);

    const selected = session.packs[choice - 1];
    await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } }).catch(() => {});

    await sock.sendMessage(
      m.from,
      { text: `📦 Menyiapkan dan mengunduh sticker pack *"${selected.name}"* (${selected.count} stiker) oleh *${selected.author}*...\nHarap tunggu sebentar, pack sedang diproses ✨` },
      { quoted: m }
    );

    try {
      let packDetails = await getStickerPackDetails(selected.id).catch(() => null);
      if (!packDetails || (!packDetails.stickers?.length && !packDetails.resourceFiles?.length)) {
        packDetails = selected;
      }
      await sendStickerPackResult(sock, m, packDetails, selected);
    } catch (err) {
      console.error("[STICKERLY DOWNLOAD ERROR]", err);
      await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } }).catch(() => {});
      return m.reply(res.error(`Terjadi kesalahan saat memproses sticker pack: ${err.message}`));
    }
  },
};

export default spsearch;

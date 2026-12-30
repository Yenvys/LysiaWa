import { res } from "../../src/response.js";
import { editPhoto, RATIOS } from "../../src/scrape/nanobanana.js";

const busy = new Set();

export default {
  cmd: ["nanobanana", "nano", "editfoto"],
  category: "media",
  desc: "Edit foto sesuai perintah teks dengan AI Nano Banana",
  exec: async (m, { sock, command }) => {
    const photo = [m, m.quoted].find((q) => q?.mimetype?.startsWith("image/") && q.mimetype !== "image/webp");
    const [, ratio, prompt] = (m.query || "").trim().match(/^(?:-r\s*(\S*)\s*)?([\s\S]*)$/);
    if (!photo || !prompt.trim() || (ratio && !RATIOS.includes(ratio))) {
      return m.reply(
        res.format(
          m.prefix,
          `${command} <perintah edit>`,
          ["ganti latarnya jadi pantai (kirim atau reply foto)", "-r 16:9 ubah jadi gaya anime"],
          `Rasio yang bisa dipilih: ${RATIOS.join(", ")}. Tanpa -r, ukurannya mengikuti foto asli.\nFoto dikirim ke unwatermark.ai, jangan untuk foto rahasia.`,
          "Edit foto dengan AI"
        )
      );
    }
    if (busy.has(m.sender)) return m.reply(res.warn("Edit foto kamu yang sebelumnya masih diproses."));

    busy.add(m.sender);
    await m.react("⏳").catch(() => {});
    try {
      const buffer = await photo.download();
      if (!buffer?.length) throw new Error("Gagal mengunduh foto dari WhatsApp.");
      const url = await editPhoto({ buffer, mime: photo.mimetype }, prompt.trim(), ratio);
      await sock.sendMessage(m.from, { image: { url }, caption: `♯ *NANO BANANA*\n> ${prompt.trim()}` }, { quoted: m });
      await m.react("✅").catch(() => {});
    } catch (err) {
      console.error("[NANOBANANA_ERR]", err);
      await m.react("❌").catch(() => {});
      await m.reply(res.error(err.message));
    } finally {
      busy.delete(m.sender);
    }
  },
};

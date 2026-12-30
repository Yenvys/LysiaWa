import axios from "axios";
import FormData from "form-data";
import sharp from "sharp";
import { res } from "../../src/response.js";

async function uploadMediaForLens(buffer) {
  let jpgBuf = buffer;
  try {
    jpgBuf = await sharp(buffer)
      .rotate()
      .resize(1600, 1600, { fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 88 })
      .toBuffer();
  } catch {}

  const uploaders = [
    async () => {
      const f = new globalThis.FormData();
      f.append("files[]", new Blob([jpgBuf], { type: "image/jpeg" }), "lens.jpg");
      const r = await globalThis.fetch("https://pone.rs/upload", { method: "POST", body: f, signal: AbortSignal.timeout(10000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const j = await r.json();
      const u = j?.files?.[0]?.url || j?.url;
      if (!/^https?:\/\//i.test(u || "")) throw new Error("no url");
      return u;
    },
    async () => {
      const f = new globalThis.FormData();
      f.append("files[]", new Blob([jpgBuf], { type: "image/jpeg" }), "lens.jpg");
      const r = await globalThis.fetch("https://qu.ax/upload.php", { method: "POST", body: f, signal: AbortSignal.timeout(10000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const j = await r.json();
      const u = j?.files?.[0]?.url;
      if (!/^https?:\/\//i.test(u || "")) throw new Error("no url");
      return u;
    },
    async () => {
      const form = new FormData();
      form.append("reqtype", "fileupload");
      form.append("time", "24h");
      form.append("fileToUpload", jpgBuf, { filename: "lens.jpg", contentType: "image/jpeg" });
      const { data } = await axios.post("https://litterbox.catbox.moe/resources/internals/api.php", form, {
        headers: form.getHeaders(),
        maxBodyLength: Infinity,
        timeout: 10000,
      });
      const out = String(data || "").trim();
      if (!/^https?:\/\//i.test(out)) throw new Error("no url");
      return out;
    },
  ];

  try {
    return await Promise.any(uploaders.map((fn) => fn()));
  } catch (err) {
    console.warn("[UPLOAD_LENS_ERR]", err?.errors?.map((e) => e.message).join(" | ") || err.message);
    return null;
  }
}

const lens = {
  cmd: ["lens", "googlelens"],
  category: "search",
  desc: "Buat tautan pencarian langsung Google Lens (Kecocokan Visual & Persis) tanpa API key.",
  exec: async (m, { sock, command }) => {
    const q = m.quoted || m;
    const mime = (q.msg || q).mimetype || "";
    const mtype = q.type || q.mtype || "";
    const isVisual = /image/.test(mime) || mtype === "imageMessage" || mtype === "stickerMessage";

    if (!isVisual) {
      return m.reply(
        res.format(
          m.prefix,
          command,
          "(kirim / reply gambar atau stiker)",
          "Bot otomatis unggah gambar lalu memberikan tautan Google Lens (Kecocokan Visual & Persis) yang siap diklik.",
          "Pencarian Gambar Langsung via Google Lens"
        )
      );
    }

    await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } });

    try {
      const buffer = await q.download?.();
      if (!buffer?.length) throw new Error("Gagal mengunduh gambar.");

      const imageUrl = await uploadMediaForLens(buffer);
      if (!imageUrl) {
        await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
        return m.reply(res.error("Gagal mengunggah gambar sementara untuk Google Lens."));
      }

      const encoded = encodeURIComponent(imageUrl);
      const visualUrl = `https://lens.google.com/uploadbyurl?url=${encoded}&hl=id&udm=44`;
      const exactUrl = `https://lens.google.com/uploadbyurl?url=${encoded}&hl=id&udm=48`;

      const text = [
        "*GOOGLE LENS*",
        "",
        `> *Kecocokan Visual:*`,
        visualUrl,
        "",
        `> *Kecocokan Persis:*`,
        exactUrl,
        "",
        `_Klik salah satu link di atas untuk langsung melihat semua gambar yang cocok (tautan aktif 24 jam)._`,
      ].join("\n");

      await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
      return await m.reply(text);
    } catch (e) {
      console.error("[GOOGLE_LENS_ERR]", e);
      await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
      return m.reply(res.error(`Gagal memproses Google Lens: ${e.message}`));
    }
  },
};

export default lens;

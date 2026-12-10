import { downloadContentFromMessage } from "baileys";
import { config } from "../../src/config.js";
import { res } from "../../src/response.js";
import { assertSafePublicUrl } from "../../src/utils.js";

const API_ENDPOINT = "https://api.izzxd.my.id/api/maker/auvalys-v2";
const PONE_UPLOAD = "https://pone.rs/upload";
const CATBOX_UPLOAD = "https://catbox.moe/user/api.php";

const DEFAULT_MODEL = "orbit";
const DEFAULT_RATIO = "9:16";
const DEFAULT_DURATION = 10;

const MAX_SONGS = 5;
const MAX_VIDEO_SIZE = 100 * 1024 * 1024;

function getImageSource(m) {
  const candidates = [m.quoted, m].filter(Boolean);
  for (const target of candidates) {
    const mime =
      target.mimetype ||
      target.msg?.mimetype ||
      target.message?.imageMessage?.mimetype ||
      "";
    const isImage =
      mime.startsWith("image/") ||
      target.type === "imageMessage" ||
      Boolean(target.msg?.imageMessage) ||
      Boolean(target.message?.imageMessage);
    if (isImage) return { target, mime: mime || "image/jpeg" };
  }
  return null;
}

async function downloadImageBuffer(target) {
  if (typeof target.download === "function") {
    const result = await target.download();
    if (Buffer.isBuffer(result) && result.length) return result;
    if (result instanceof Uint8Array && result.length) return Buffer.from(result);
  }

  const imgMsg =
    target.msg?.imageMessage ||
    target.message?.imageMessage ||
    target.msg;
  if (!imgMsg) throw new Error("Struktur pesan gambar tidak ditemukan.");

  const stream = await downloadContentFromMessage(imgMsg, "image");
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  const buffer = Buffer.concat(chunks);
  if (!buffer.length) throw new Error("Gagal mengunduh gambar.");
  return buffer;
}

async function uploadToPone(buffer, filename = "auvalys.jpg", mime = "image/jpeg") {
  const form = new FormData();
  form.append("files[]", new Blob([buffer], { type: mime }), filename);

  const response = await fetch(PONE_UPLOAD, {
    method: "POST",
    body: form,
    signal: AbortSignal.timeout(120000),
  });

  const body = await response.text();
  if (!response.ok) {
    throw new Error(`Pone.rs upload gagal: HTTP ${response.status}`);
  }

  let parsed;
  try {
    parsed = JSON.parse(body);
  } catch {
    parsed = body;
  }

  let url = "";
  if (typeof parsed === "string") {
    url = parsed.match(/https?:\/\/[^\s"'<>]+/)?.[0] || "";
  } else if (parsed && typeof parsed === "object") {
    const file = Array.isArray(parsed)
      ? parsed[0]
      : parsed.files?.[0] ||
        parsed.data?.[0] ||
        parsed.result?.[0] ||
        parsed.data ||
        parsed.result;

    if (typeof file === "string") {
      url = file;
    } else if (file && typeof file === "object") {
      url = file.url || file.direct_url || file.link || file.download_url || "";
    }
    if (!url && parsed.url) url = parsed.url;
  }

  if (!url || !/^https?:\/\//i.test(url)) {
    throw new Error(`Pone.rs tidak mengembalikan direct URL gambar.`);
  }
  return url;
}

async function uploadToCatbox(buffer, filename = "auvalys.jpg", mime = "image/jpeg") {
  const form = new FormData();
  form.append("reqtype", "fileupload");
  form.append("fileToUpload", new Blob([buffer], { type: mime }), filename);

  const response = await fetch(CATBOX_UPLOAD, {
    method: "POST",
    body: form,
    signal: AbortSignal.timeout(60000),
  });
  const text = (await response.text()).trim();
  if (!response.ok || !/^https?:\/\//i.test(text)) {
    throw new Error(`Catbox upload gagal: HTTP ${response.status}`);
  }
  return text;
}

async function uploadImage(buffer, filename, mime) {
  try {
    return await uploadToPone(buffer, filename, mime);
  } catch (poneErr) {
    console.warn("[AUVALYS_PONE_FALLBACK]", poneErr.message);
    return await uploadToCatbox(buffer, filename, mime);
  }
}

function findVideoUrl(data) {
  if (typeof data === "string") {
    return /^https?:\/\//i.test(data) ? data : "";
  }
  if (!data || typeof data !== "object") return "";

  const keys = ["url", "video", "video_url", "download", "download_url", "result", "data"];
  for (const key of keys) {
    if (data[key]) {
      const found = findVideoUrl(data[key]);
      if (found) return found;
    }
  }
  return "";
}

export function parseAuvalysInput(args = []) {
  let input = args.join(" ").trim();
  const params = {};
  const regex = /(\w+)=("[^"]*"|'[^']*'|\S+)/g;

  for (const match of input.matchAll(regex)) {
    params[match[1].toLowerCase()] = match[2].replace(/^["']|["']$/g, "");
  }

  input = input.replace(regex, " ").trim();
  const songs = input
    .split("|")
    .map((s) => s.trim())
    .filter(Boolean);

  return { params, songs };
}

const auvalys = {
  cmd: ["auvalysv2", "auvalys2", "auvalys"],
  category: "tools",
  desc: "Membuat video animasi musik Auvalys V2 dari gambar dengan lagu Spotify opsional",
  exec: async (m, { sock, args, command }) => {
    const pfx = m.prefix ?? ".";
    const apiKey = (process.env.IZZXD_API_KEY || config.izzxdApiKey || "").trim();

    if (!apiKey || apiKey === "isi sendiri apikeynya" || apiKey === "ISI_APIKEY_KAMU") {
      return m.reply(
        res.warn(
          "API Key Izzxd belum diatur!\n" +
          "> Tambahkan `IZZXD_API_KEY=<apikey_kamu>` di file `.env` (ambil dari api.izzxd.my.id)."
        )
      );
    }

    const { params, songs } = parseAuvalysInput(args);

    if (songs.length > MAX_SONGS) {
      return m.reply(res.warn(`Maksimal hanya ${MAX_SONGS} judul lagu!`));
    }

    let duration = DEFAULT_DURATION;
    if (params.duration !== undefined) {
      duration = Number(params.duration);
      if (!Number.isFinite(duration) || duration <= 0) {
        return m.reply(res.warn("Durasi harus berupa angka lebih dari 0."));
      }
    }

    let mediaUrl = params.media || "";
    if (mediaUrl) {
      try {
        mediaUrl = await assertSafePublicUrl(mediaUrl);
      } catch (e) {
        return m.reply(res.warn(`URL gambar tidak valid: ${e.message}`));
      }
    }

    let audioUrl = params.audio || "";
    if (audioUrl) {
      try {
        audioUrl = await assertSafePublicUrl(audioUrl);
      } catch (e) {
        return m.reply(res.warn(`URL audio tidak valid: ${e.message}`));
      }
    }

    const imageSource = !mediaUrl ? getImageSource(m) : null;
    if (!mediaUrl && !imageSource) {
      return m.reply(
        res.format(
          pfx,
          `${command} [lagu1 | lagu2] [opsi=nilai]`,
          [
            "Bahtera Cinta | Mangu",
            "model=orbit ratio=9:16 duration=12",
            "media=https://example.com/foto.jpg",
          ],
          "Kirim atau reply gambar terlebih dahulu, atau sertakan parameter `media=<url>`. Maksimal 5 judul lagu dipisahkan `|`.",
          "Auvalys V2 Video Maker"
        )
      );
    }

    await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } }).catch(() => {});

    try {
      if (!mediaUrl && imageSource) {
        const buffer = await downloadImageBuffer(imageSource.target);
        const ext = (imageSource.mime.split("/")[1] || "jpg").split(";")[0];
        mediaUrl = await uploadImage(buffer, `auvalys.${ext}`, imageSource.mime);
      }

      const model = params.model || DEFAULT_MODEL;
      const ratio = params.ratio || DEFAULT_RATIO;

      const query = new URLSearchParams();
      query.set("media", mediaUrl);
      for (let i = 0; i < songs.length; i++) {
        query.set(`spotify${i + 1}`, songs[i]);
      }
      query.set("model", model);
      query.set("ratio", ratio);
      query.set("duration", String(duration));
      query.set("apikey", apiKey);

      if (audioUrl) query.set("audio", audioUrl);
      if (params.audio_song) query.set("audio_song", params.audio_song);

      const songListText = songs.length
        ? songs.map((s, i) => `> ${i + 1}. ${s}`).join("\n")
        : "> Default API";

      const statusMsg = await m.reply(
        `✨ *AUVALYS V2 RENDERING*\n\n` +
        `🎵 *Musik:*\n${songListText}\n\n` +
        `> 🎬 *Model:* ${model}\n` +
        `> 📐 *Ratio:* ${ratio}\n` +
        `> ⏱️ *Durasi:* ${duration} detik\n\n` +
        `_Mohon tunggu, video sedang diproses..._`
      );

      const response = await fetch(`${API_ENDPOINT}?${query.toString()}`, {
        method: "GET",
        headers: { "User-Agent": `Mozilla/5.0 ${config.botName || "Lysia"}` },
        signal: AbortSignal.timeout(600000),
      });

      if (!response.ok) {
        const errText = await response.text();
        throw new Error(`API Error ${response.status}: ${errText.slice(0, 400)}`);
      }

      const contentType = response.headers.get("content-type") || "";
      let videoBuffer;

      if (contentType.includes("application/json") || contentType.includes("text/json")) {
        const result = await response.json();
        if (result.status === false || result.success === false) {
          throw new Error(result.message || result.msg || "API gagal memproses video.");
        }
        const rawVideoUrl = findVideoUrl(result);
        if (!rawVideoUrl) {
          throw new Error(result.message || result.msg || "URL video tidak ditemukan dalam respons API.");
        }
        const safeVideoUrl = await assertSafePublicUrl(rawVideoUrl);
        const videoResp = await fetch(safeVideoUrl, { signal: AbortSignal.timeout(600000) });
        if (!videoResp.ok) throw new Error("Gagal mengunduh video dari URL hasil API.");
        videoBuffer = Buffer.from(await videoResp.arrayBuffer());
      } else {
        videoBuffer = Buffer.from(await response.arrayBuffer());
      }

      if (!videoBuffer.length) throw new Error("Video hasil render kosong.");
      if (videoBuffer.length > MAX_VIDEO_SIZE) {
        throw new Error("Ukuran video melebihi batas 100 MB.");
      }

      await sock.sendMessage(
        m.from,
        {
          video: videoBuffer,
          mimetype: "video/mp4",
          fileName: "auvalys-v2.mp4",
          caption:
            `✨ *AUVALYS V2 VIDEO MAKER*\n\n` +
            `🎵 *Songs:*\n${songListText}\n\n` +
            `> 🎬 *Model:* ${model}\n` +
            `> 📐 *Ratio:* ${ratio}\n` +
            `> ⏱️ *Durasi:* ${duration} detik`,
        },
        { quoted: m }
      );

      if (statusMsg?.key) {
        await sock.sendMessage(m.from, { delete: statusMsg.key }).catch(() => {});
      }
      await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } }).catch(() => {});
    } catch (err) {
      console.error("[AUVALYS_V2_ERR]", err);
      await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } }).catch(() => {});
      return m.reply(res.error(`Gagal membuat video Auvalys V2: ${err.message || "Terjadi kesalahan."}`));
    }
  },
};

export default auvalys;

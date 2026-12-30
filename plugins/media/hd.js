import axios from "axios";
import * as cheerio from "cheerio";
import FormData from "form-data";
import sharp from "sharp";
import { res } from "../../src/response.js";
import swhd from "../../src/lib/swhd.js";
import { hdvid } from "./hdvid.js";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

async function getIloveImgConfig() {
  const { data } = await axios.get("https://www.iloveimg.com/upscale-image", {
    headers: { "User-Agent": USER_AGENT },
    timeout: 15000,
  });

  const $ = cheerio.load(data);
  let configJson = null;
  let taskId = null;

  $("script").each((_, el) => {
    const text = $(el).html() || "";
    if (text.includes("var ilovepdfConfig =")) {
      const jsonStr = text.split("var ilovepdfConfig =")[1].split(";\n")[0].split(";")[0];
      try {
        configJson = JSON.parse(jsonStr);
      } catch {}
    }
    const match = text.match(/ilovepdfConfig\.taskId\s*=\s*'([^']+)'/);
    if (match) taskId = match[1];
  });

  const csrf = $('meta[name="csrf-token"]').attr("content");
  if (!configJson || !taskId) throw new Error("Gagal mengekstrak konfigurasi iLoveIMG.");

  return {
    token: configJson.token,
    csrf,
    taskId,
    servers: configJson.servers || ["api1g", "api2g", "api8g", "api11g", "api21g", "api26g", "api27g"],
  };
}

async function uploadToIloveImg(server, headers, taskId, buffer) {
  const form = new FormData();
  form.append("name", "hd.jpg");
  form.append("chunk", "0");
  form.append("chunks", "1");
  form.append("task", taskId);
  form.append("preview", "1");
  form.append("file", buffer, { filename: "hd.jpg", contentType: "image/jpeg" });

  const { data } = await axios.post(`https://${server}.iloveimg.com/v1/upload`, form, {
    headers: { ...headers, ...form.getHeaders() },
    timeout: 30000,
  });
  return data;
}

async function upscaleImage(buffer, scale = 2) {
  let jpegBuffer;
  try {
    jpegBuffer = await sharp(buffer).flatten({ background: "#ffffff" }).jpeg({ quality: 95 }).toBuffer();
  } catch {
    jpegBuffer = buffer;
  }

  try {
    const { token, csrf, taskId, servers } = await getIloveImgConfig();
    const headers = {
      Authorization: `Bearer ${token}`,
      Origin: "https://www.iloveimg.com/",
      Cookie: `_csrf=${csrf}`,
      "User-Agent": USER_AGENT,
    };

    const candidates = [...servers].sort(() => 0.5 - Math.random()).slice(0, 3);
    let lastError;

    for (const server of candidates) {
      try {
        const upload = await uploadToIloveImg(server, headers, taskId, jpegBuffer);
        if (!upload?.server_filename) throw new Error("Upload gagal.");

        const form = new FormData();
        form.append("task", taskId);
        form.append("server_filename", upload.server_filename);
        form.append("scale", scale);

        const resData = await axios.post(`https://${server}.iloveimg.com/v1/upscale`, form, {
          headers: { ...headers, ...form.getHeaders() },
          responseType: "arraybuffer",
          timeout: 45000,
        });

        if (resData.data && resData.data.byteLength > 0) return Buffer.from(resData.data);
      } catch (err) {
        lastError = err;
      }
    }

    if (lastError) throw lastError;
  } catch (err) {
    const metadata = await sharp(jpegBuffer).metadata();
    const width = metadata.width ? Math.round(metadata.width * scale) : null;
    const height = metadata.height ? Math.round(metadata.height * scale) : null;
    if (width && height) {
      return await sharp(jpegBuffer)
        .resize(width, height, { kernel: sharp.kernel.lanczos3, fit: "fill" })
        .sharpen()
        .jpeg({ quality: 95 })
        .toBuffer();
    }
    throw err;
  }
}

const hdimg = {
  cmd: ["hd", "hdimg", "upscale", "remini", "enhance"],
  category: "media",
  desc: "Meningkatkan resolusi serta ketajaman foto",
  async exec(m, { sock, args, handler, command }) {
    const log = handler?.log || console;
    const q = m.quoted || m;
    const mime = (q.msg || q).mimetype || q.mimetype || "";

    if (!/image/.test(mime)) {
      return m.reply(
        res.format(
          m.prefix,
          command,
          ["(reply foto)", "4x (reply foto)"],
          "Kirim atau reply gambar yang ingin dipertajam.",
          "Image Upscaler & Enhancer"
        )
      );
    }

    const opt = (args[0] || "").toLowerCase().trim();
    const scale = ["4", "4x", "ultra", "high"].includes(opt) ? 4 : 2;

    await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } });

    try {
      const buffer = await q.download();
      if (!buffer?.length) throw new Error("Gagal mengunduh berkas gambar.");

      log.info?.(`[HDIMG] Upscale for ${m.sender} | Scale: ${scale}x`);
      const result = await upscaleImage(buffer, scale);

      await sock.sendMessage(
        m.from,
        {
          image: result,
          caption:
            `*IMAGE UPSCALED*\n\n` +
            `> *Rasio:* ${scale === 4 ? "4x (400% Ultra HD)" : "2x (200% HD)"}\n` +
            `> *Engine:* iLoveIMG / Lanczos Upscaler\n\n` +
            `_Gambar berhasil ditingkatkan kualitasnya._`,
        },
        { quoted: m }
      );

      await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
    } catch (e) {
      log.error?.("HD_EXEC_ERR", e.message);
      await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
      await m.reply(res.error(`Upscale Gagal: ${e.message || e}`));
    }
  },
};

const HD_VIDEO_CMDS = new Set(["hdvid", "enhancevid", "hdvideo"]);
const HD_DOC_CMDS = new Set(["swhd", "uphd", "hddoc"]);

const hd = {
  cmd: [
    "hd", "hdimg", "upscale", "remini", "enhance",
    "hdvid", "enhancevid", "hdvideo",
    "swhd", "uphd", "hddoc",
  ],
  category: "media",
  desc: "Upscale/HD foto atau video otomatis (tambah -doc untuk kirim dokumen tanpa kompresi)",
  async exec(m, ctx) {
    const cmd = String(ctx.command || "hd").toLowerCase();
    const args = ctx.args || [];
    const argStr = args.join(" ");

    if (HD_DOC_CMDS.has(cmd) || /(?:^|\s)(?:-doc|--doc|doc)(?:\s|$)/i.test(argStr) || /https?:\/\//i.test(argStr)) {
      const cleanedArgs = args.filter((a) => !/^(?:-doc|--doc|doc)$/i.test(a));
      const cleanedText = cleanedArgs.join(" ");
      return swhd.exec(m, { ...ctx, args: cleanedArgs, text: cleanedText, query: cleanedText });
    }

    if (HD_VIDEO_CMDS.has(cmd)) {
      return hdvid.exec(m, ctx);
    }

    const q = m.quoted || m;
    const mime = (q.msg || q).mimetype || q.mimetype || "";
    const mtype = q.type || q.mtype || "";
    const isVideo = /video/.test(mime) || mtype === "videoMessage";
    const isImage = /image/.test(mime) || mtype === "imageMessage";

    if (isVideo) {
      return hdvid.exec(m, ctx);
    }

    if (!isImage) {
      return m.reply(
        res.format(
          m.prefix,
          `${cmd} [4x|v1|v2|-doc]`,
          ["(reply foto)", "4x (reply foto)", "v1 (reply video)", "-doc (kirim dokumen anti pecah)"],
          "Auto-deteksi foto atau video. Alias lama .remini, .hdvid, dan .swhd tetap bisa dipakai langsung.",
          "HD Upscaler Foto & Video (3-in-1)"
        )
      );
    }

    return hdimg.exec(m, ctx);
  },
};

export default hd;

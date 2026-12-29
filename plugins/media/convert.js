import { createTemp, cleanup, enqueueHeavy, FFMPEG_LIMIT, toGif, toMp3, stickerToImage, convertToMp4 } from "../../src/helper.js";
import { downloadAudioStickerBuffers, resolveStickerAndAudioMeta } from "../../src/lib/audioSticker.js";
import { addExif } from "../../src/lib/webp.js";
import { config } from "../../src/config.js";
import { isUtf8 } from "node:buffer";
import fs from "node:fs";
import axios from "axios";
import FormData from "form-data";
import ffmpeg from "fluent-ffmpeg";
import ffmpegInstaller from "@ffmpeg-installer/ffmpeg";
import mimeTypes from "mime-types";
import sharp from "sharp";
import { convertWithConvertio, getConvertioQuota } from "../../src/lib/convertio.js";
import { res } from "../../src/response.js";
import { Tools } from "../../src/utils.js";
import efek from "../../src/lib/mediaFilter.js";
import { fotolive } from "./image-enhancer.js";

ffmpeg.setFfmpegPath(ffmpegInstaller?.path || "ffmpeg");

const GOTENBERG_CONVERT_URL = "https://demo.gotenberg.dev/forms/libreoffice/convert";
const GOTENBERG_URL_TO_PDF = "https://demo.gotenberg.dev/forms/chromium/convert/url";

async function uploadToCatbox(buffer, filename) {
  const form = new FormData();
  form.append("reqtype", "fileupload");
  form.append("fileToUpload", buffer, { filename });
  const { data } = await axios.post("https://catbox.moe/user/api.php", form, {
    headers: form.getHeaders(),
    timeout: 60000,
  });
  return data;
}

async function uploadToTmpfiles(buffer, filename) {
  const form = new FormData();
  form.append("file", buffer, { filename });
  const { data } = await axios.post("https://tmpfiles.org/api/v1/upload", form, {
    headers: form.getHeaders(),
    timeout: 60000,
  });
  return data?.data?.url ? data.data.url.replace("tmpfiles.org/", "tmpfiles.org/dl/") : null;
}

const EFEK_CMDS = new Set((efek.cmd || []).map((c) => c.toLowerCase()));
const FOTOLIVE_CMDS = new Set((fotolive.cmd || []).map((c) => c.toLowerCase()));

function inferInputFilename(q, mime = "") {
  const rawName = String(q?.msg?.fileName || q?.fileName || "").trim();
  if (rawName && rawName.includes(".")) return rawName;
  const cleanMime = String(mime || "").split(";")[0].trim().toLowerCase();
  const ext =
    mimeTypes.extension(cleanMime) ||
    (cleanMime.includes("wordprocessingml") ? "docx" : "") ||
    (cleanMime.includes("spreadsheetml") ? "xlsx" : "") ||
    (cleanMime.includes("presentationml") ? "pptx" : "") ||
    (cleanMime.includes("pdf") ? "pdf" : "") ||
    (cleanMime.includes("webp") ? "webp" : "") ||
    "bin";
  return `${rawName || `file_${Date.now()}`}.${ext}`;
}

async function runConvertioReply(m, sock, { q, mime, targetFormat, url = "" }) {
  await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } });
  try {
    let buffer = null;
    let filename = "";

    if (!url) {
      buffer = await q.download?.();
      if (!buffer || !buffer.length) throw new Error("Gagal mengunduh berkas media.");
      filename = inferInputFilename(q, mime);
    }

    const result = await convertWithConvertio({
      buffer,
      url,
      filename,
      mimeType: mime || "application/octet-stream",
      outputFormat: targetFormat,
    });

    const outMime = mimeTypes.lookup(result.targetFormat) || "application/octet-stream";
    const caption =
      `*♯ KONVERSI BERHASIL*\n` +
      `> Berkas : \`${result.fileName}\`\n` +
      `> Format : ${result.targetFormat.toUpperCase()}\n` +
      `> Ukuran : ${Tools.formatSize(result.outSize)}\n` +
      `> Engine : Convertio`;

    await sock.sendMessage(
      m.from,
      {
        document: result.buffer,
        mimetype: outMime,
        fileName: result.fileName,
        caption,
      },
      { quoted: m }
    );
    await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
  } catch (err) {
    console.error("[CONVERTIO_ERR]", err.message);
    await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
    return m.reply(res.error(`Gagal konversi ke *${targetFormat.toUpperCase()}*: ${err.message}`));
  }
}

export default {
  cmd: [
    "convert", "conv", "convertio", "topdf", "tomp3", "toimg", "tovideo", "togif", "totxt", "towav", "toogg", "tovn",
    ...(efek.cmd || []),
    ...(fotolive.cmd || []),
  ],
  category: "media",
  desc: "Konversi berkas/media (lokal & Convertio 300+ format), efek foto, dan Live Photo",

  exec: async (m, ctx) => {
    const { sock, args = [], command } = ctx;
    const usedCmd = String(command || "convert").toLowerCase();

    if (EFEK_CMDS.has(usedCmd)) return efek.exec(m, ctx);
    if (FOTOLIVE_CMDS.has(usedCmd)) return fotolive.exec(m, ctx);

    if (usedCmd === "convert" || usedCmd === "conv") {
      const subClean = String(args[0] || "").toLowerCase().replace(/^-+/, "");
      if (subClean && EFEK_CMDS.has(subClean)) {
        const restArgs = args.slice(1);
        const restText = restArgs.join(" ");
        return efek.exec(m, { ...ctx, command: subClean, args: restArgs, text: restText, query: restText });
      }
      if (subClean && FOTOLIVE_CMDS.has(subClean)) {
        const restArgs = args.slice(1);
        const restText = restArgs.join(" ");
        return fotolive.exec(m, { ...ctx, command: "fotolive", args: restArgs, text: restText, query: restText });
      }
    }
    const q = m.quoted || m;
    const audioStickerMeta = resolveStickerAndAudioMeta(q, m);
    const isAudioSticker = Boolean(audioStickerMeta?.isAudioSticker);
    const mime = (q.msg || q).mimetype || q.mimetype || (audioStickerMeta?.stickerMessage ? "image/webp" : "");

    let cachedAudioStickerData = null;
    const getAudioStickerData = async () => {
      if (!cachedAudioStickerData) {
        cachedAudioStickerData = await downloadAudioStickerBuffers(sock, q, m.from, m);
      }
      return cachedAudioStickerData;
    };
    const downloadVisualBuffer = async () => {
      if (audioStickerMeta?.stickerMessage) {
        const data = await getAudioStickerData();
        if (data?.stickerBuffer?.length) return data.stickerBuffer;
      }
      return await q.download?.();
    };
    const downloadAudioSource = async () => {
      if (isAudioSticker) {
        const data = await getAudioStickerData();
        if (!data?.audioBuffer?.length) throw new Error("Gagal mengunduh audio dari stiker audio.");
        const audMime = data.audioMessage?.mimetype || "audio/ogg";
        return { buffer: data.audioBuffer, ext: audMime.split("/")[1]?.split(";")[0] || "ogg" };
      }
      const buffer = await q.download?.();
      return { buffer, ext: mime.split("/")[1]?.split(";")[0] || "mp4" };
    };

    // Support direct command shortcuts like .topdf, .tomp3, .toimg, etc.
    let flag = (args[0] || "").toLowerCase();
    const isDirectConvertio = usedCmd === "convertio";
    if (command && !["convert", "conv", "convertio"].includes(usedCmd)) {
      flag = `-${usedCmd}`;
    }

    if (flag && !flag.startsWith("-")) {
      flag = `-${flag}`;
    }

    if (!flag) {
      if (isDirectConvertio) {
        return m.reply(
          res.format(
            m.prefix,
            `${command} <format> [url]`,
            [
              "docx (reply PDF / berkas lain ke Word)",
              "pptx (reply PDF ke PowerPoint)",
              "png (reply SVG / HEIC / PSD ke PNG)",
              "pdf https://example.com/file.md (konversi dari URL)",
              "quota (cek sisa kuota harian Convertio)",
            ],
            "Mendukung 300+ format via Convertio (dokumen, gambar, audio, arsip, ebook). Kuota gratis dihitung per IP server.",
            "Konversi Universal (Convertio)"
          )
        );
      }
      return m.reply(
        res.format(
          m.prefix,
          `${command} <opsi / format>`,
          [
            "-topdf (Word/Excel/PPT/Gambar ke PDF)",
            "-toimg (Stiker WebP ke Gambar PNG)",
            "-tojpg (Stiker/Gambar ke JPG)",
            "-towebp (Gambar ke Stiker WebP)",
            "-tomp4 (Video/GIF/Stiker ke MP4)",
            "-togif (Video/Stiker ke GIF animasi)",
            "-tomp3 (Video/Voice ke Audio MP3)",
            "-towav (Audio/Video ke Audio WAV)",
            "-tovn (Audio ke Voice Note PTT)",
            "-totxt (Ekstrak isi teks dokumen)",
            "-tourl (Upload media ke tautan URL)",
            "docx (atau format lain: pptx/xlsx/svg/epub/flac via Convertio)",
            "quota (cek sisa kuota harian Convertio)",
            "-fotolive (Video pendek ke Live Photo)",
            "-blur 20 (Efek blur foto 1-100)",
            "-pixel 20 (Efek pixelate / -8bit)",
            "-sketsa warna (Sketsa pensil / warna)",
          ],
          `Reply berkas/media target sebelum menjalankan perintah. Shortcut lama seperti \`.topdf\`, \`.tomp3\`, \`.convertio\`, \`.blur\`, \`.pixel\`, \`.sketsa\`, dan \`.fotolive\` tetap jalan.`,
          "Konversi Media, Universal Convertio, Efek Foto & Live Photo"
        )
      );
    }

    // Cek kuota harian Convertio (.conv quota / .convertio quota)
    if (["-quota", "-kuota", "-convertioquota"].includes(flag)) {
      await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } });
      try {
        const quota = await getConvertioQuota();
        await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
        return m.reply(
          `*♯ KUOTA CONVERTIO*\n` +
            `> Paket : ${quota.plan}\n` +
            `> Sisa Menit/Hari : ${quota.dayMinutesLeft ?? "-"}\n` +
            `> Maks. Berkas : ${quota.maxFileSizeMB} MB (batas bot: 100 MB)\n` +
            `> Concurrency : ${quota.concurrency ?? "-"}`
        );
      } catch (err) {
        await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
        return m.reply(res.error(`Gagal mengecek kuota Convertio: ${err.message}`));
      }
    }

    // Khusus konversi URL Web ke PDF (.topdf https://example.com)
    const inlineUrl = args.find((a) => /^https?:\/\/\S+$/i.test(a)) || "";
    const urlMatch = (m.query || args[0] || "").trim().match(/^https?:\/\/\S+$/i);
    if (!isDirectConvertio && ["-topdf", "-pdf"].includes(flag) && (urlMatch || inlineUrl)) {
      const targetUrl = urlMatch ? urlMatch[0] : inlineUrl;
      await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } });
      try {
        const form = new FormData();
        form.append("url", targetUrl);
        const resData = await axios.post(GOTENBERG_URL_TO_PDF, form, {
          headers: form.getHeaders(),
          responseType: "arraybuffer",
          timeout: 45000,
        });

        await sock.sendMessage(
          m.from,
          {
            document: Buffer.from(resData.data),
            mimetype: "application/pdf",
            fileName: "webpage.pdf",
            caption: "_Konversi halaman web ke PDF berhasil (webpage.pdf)_",
          },
          { quoted: m }
        );
        await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
        return;
      } catch (err) {
        console.error("[CONV_WEB_PDF_ERR]", err.message);
        await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
        return m.reply(res.error(`Gagal mengonversi web ke PDF: ${err.message}`));
      }
    }

    // Direct .convertio <format> [url] (atau .conv -to <format> [url])
    if (isDirectConvertio || flag === "-to") {
      const fmtToken = isDirectConvertio ? args[0] : args[1];
      const targetExt = String(fmtToken || "").toLowerCase().replace(/^[-.]+/, "").replace(/^to(?=[a-z0-9]{2,6}$)/, "");
      if (!/^[a-z0-9]{2,6}$/.test(targetExt)) {
        return m.reply(res.warn(`Format tujuan "${fmtToken || ""}" tidak valid. Contoh: \`${m.prefix ?? "."}${command} docx\``));
      }
      if (!mime && !inlineUrl) {
        return m.reply(res.noMedia("berkas dokumen/media atau sertakan URL berkas untuk dikonversi"));
      }
      return runConvertioReply(m, sock, { q, mime, targetFormat: targetExt, url: mime ? "" : inlineUrl });
    }

    if (!mime && !inlineUrl) {
      return m.reply(res.noMedia("berkas dokumen atau media target konversi"));
    }

    switch (flag) {
      // 1. Dokumen (Word, Excel, PPT, Txt, Gambar) ke PDF
      case "-topdf":
      case "-pdf": {
        await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } });
        try {
          const buffer = await q.download?.();
          if (!buffer || !buffer.length) {
            throw new Error("Gagal mengunduh berkas.");
          }

          const docName = q.msg?.fileName || q.fileName || "";
          let originalName = docName || "document";

          if (!originalName.includes(".")) {
            let ext = "docx";
            if (/image\/(jpeg|jpg)/i.test(mime)) ext = "jpg";
            else if (/image\/png/i.test(mime)) ext = "png";
            else if (/image\/webp/i.test(mime)) ext = "webp";
            else if (/sheet|excel/i.test(mime)) ext = "xlsx";
            else if (/presentation|powerpoint/i.test(mime)) ext = "pptx";
            else if (/text\/plain/i.test(mime)) ext = "txt";
            else if (/text\/csv/i.test(mime)) ext = "csv";
            else if (/rtf/i.test(mime)) ext = "rtf";
            else if (/html/i.test(mime)) ext = "html";
            originalName = `${originalName}.${ext}`;
          }

          let pdfBuffer;
          let engineLabel = "";
          try {
            const form = new FormData();
            form.append("files", buffer, { filename: originalName });
            const resData = await axios.post(GOTENBERG_CONVERT_URL, form, {
              headers: form.getHeaders(),
              responseType: "arraybuffer",
              timeout: 60000,
            });
            pdfBuffer = Buffer.from(resData.data);
          } catch (gotErr) {
            console.warn("[CONV_PDF_GOTENBERG_FALLBACK]", gotErr.message);
            const fallback = await convertWithConvertio({
              buffer,
              filename: originalName,
              mimeType: mime,
              outputFormat: "pdf",
            });
            pdfBuffer = fallback.buffer;
            engineLabel = " via Convertio";
          }

          const baseName = originalName.replace(/\.[^/.]+$/, "");
          const pdfName = `${baseName}.pdf`;

          await sock.sendMessage(
            m.from,
            {
              document: pdfBuffer,
              mimetype: "application/pdf",
              fileName: pdfName,
              caption: `_Konversi ke PDF berhasil (${pdfName})${engineLabel}_`,
            },
            { quoted: m }
          );
          await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
        } catch (e) {
          console.error("[CONV_PDF_ERR]", e.message);
          await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
          return m.reply(res.error(`Gagal mengonversi ke PDF: ${e.response?.statusText || e.message}`));
        }
        break;
      }

      // 2. Video / GIF / Stiker / Stiker Audio ke MP4
      case "-tomp4":
      case "-tovideo": {
        if (!/video|gif|webp|sticker/.test(mime) && !isAudioSticker) {
          return m.reply(res.warn("Target harus berupa video, gif, stiker animasi, atau stiker audio."));
        }
        await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } });

        if (/webp|sticker/.test(mime) || isAudioSticker) {
          const tmpVisual = createTemp(isAudioSticker && !audioStickerMeta?.isAnimated ? "png" : "gif");
          const tmpAudio = isAudioSticker ? createTemp("ogg") : null;
          const tmpOut = createTemp("mp4");
          try {
            const buffer = await downloadVisualBuffer();
            if (!buffer?.length) throw new Error("Gagal mengunduh media stiker.");

            if (isAudioSticker) {
              const audSrc = await downloadAudioSource();
              fs.writeFileSync(tmpAudio, audSrc.buffer);

              if (audioStickerMeta?.isAnimated) {
                const gifBuffer = await sharp(buffer, { animated: true }).gif().toBuffer();
                fs.writeFileSync(tmpVisual, gifBuffer);
                await enqueueHeavy(() => new Promise((resolve, reject) => {
                  ffmpeg(FFMPEG_LIMIT)
                    .input(tmpVisual)
                    .inputOptions(["-stream_loop", "-1"])
                    .input(tmpAudio)
                    .outputOptions([
                      "-vf",
                      "scale=480:trunc(ow/a/2)*2:flags=lanczos",
                      "-c:v",
                      "libx264",
                      "-pix_fmt",
                      "yuv420p",
                      "-c:a",
                      "aac",
                      "-b:a",
                      "128k",
                      "-shortest",
                      "-movflags",
                      "+faststart",
                    ])
                    .toFormat("mp4")
                    .on("end", resolve)
                    .on("error", reject)
                    .save(tmpOut);
                }));
              } else {
                const pngBuffer = await sharp(buffer).png().toBuffer();
                fs.writeFileSync(tmpVisual, pngBuffer);
                await enqueueHeavy(() => new Promise((resolve, reject) => {
                  ffmpeg(FFMPEG_LIMIT)
                    .input(tmpVisual)
                    .inputOptions(["-loop", "1"])
                    .input(tmpAudio)
                    .outputOptions([
                      "-vf",
                      "scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=black",
                      "-c:v",
                      "libx264",
                      "-tune",
                      "stillimage",
                      "-pix_fmt",
                      "yuv420p",
                      "-c:a",
                      "aac",
                      "-b:a",
                      "128k",
                      "-shortest",
                      "-movflags",
                      "+faststart",
                    ])
                    .toFormat("mp4")
                    .on("end", resolve)
                    .on("error", reject)
                    .save(tmpOut);
                }));
              }
            } else {
              const gifBuffer = await sharp(buffer, { animated: true }).gif().toBuffer();
              fs.writeFileSync(tmpVisual, gifBuffer);

              await enqueueHeavy(() => new Promise((resolve, reject) => {
                ffmpeg(tmpVisual, FFMPEG_LIMIT)
                  .outputOptions(["-vf", "scale=480:trunc(ow/a/2)*2:flags=lanczos", "-pix_fmt", "yuv420p", "-movflags", "+faststart"])
                  .toFormat("mp4")
                  .on("end", resolve)
                  .on("error", reject)
                  .save(tmpOut);
              }));
            }

            await sock.sendMessage(m.from, { video: fs.readFileSync(tmpOut), mimetype: "video/mp4" }, { quoted: m });
            await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
          } catch (e) {
            console.error("[CONV_MP4_ERR]", e);
            await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
            await m.reply(res.error);
          } finally {
            cleanup(tmpVisual, tmpAudio, tmpOut);
          }
        } else {
          try {
            const buffer = await q.download?.();
            const mp4Buffer = await convertToMp4(buffer);
            await sock.sendMessage(m.from, { video: mp4Buffer }, { quoted: m });
            await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
          } catch (e) {
            console.error("[CONV_MP4_ERR]", e);
            await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
            await m.reply(res.error);
          }
        }
        break;
      }

      // 3. Video / Stiker ke GIF
      case "-togif": {
        if (!/video|webp|sticker/.test(mime)) {
          return m.reply(res.warn("Target harus berupa video atau stiker animasi untuk diubah ke GIF."));
        }
        await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } });

        if (/webp|sticker/.test(mime)) {
          const tmpIn = createTemp("gif");
          const tmpOut = tmpIn.replace(".gif", "_out.mp4");
          try {
            const buffer = await downloadVisualBuffer();
            const gifBuffer = await sharp(buffer, { animated: true }).gif().toBuffer();
            fs.writeFileSync(tmpIn, gifBuffer);

            await enqueueHeavy(() => new Promise((resolve, reject) => {
              ffmpeg(tmpIn, FFMPEG_LIMIT)
                .outputOptions(["-vf", "scale=480:-1:flags=lanczos,fps=12", "-loop", "0", "-pix_fmt", "yuv420p"])
                .toFormat("mp4")
                .on("end", resolve)
                .on("error", reject)
                .save(tmpOut);
            }));

            await sock.sendMessage(m.from, { video: fs.readFileSync(tmpOut), gifPlayback: true }, { quoted: m });
            await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
          } catch (e) {
            console.error("[CONV_GIF_ERR]", e);
            await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
            await m.reply(res.error);
          } finally {
            cleanup(tmpIn, tmpOut);
          }
        } else {
          const tmpIn = createTemp("mp4");
          const tmpOut = tmpIn.replace(".mp4", "_out.mp4");
          try {
            const buffer = await q.download?.();
            fs.writeFileSync(tmpIn, buffer);
            await toGif(tmpIn, tmpOut);

            await sock.sendMessage(m.from, { video: fs.readFileSync(tmpOut), gifPlayback: true }, { quoted: m });
            await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
          } catch (e) {
            console.error("[CONV_GIF_ERR]", e);
            await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
            await m.reply(res.error);
          } finally {
            cleanup(tmpIn, tmpOut);
          }
        }
        break;
      }

      // 4. Stiker / WebP ke Gambar PNG
      case "-toimg":
      case "-toimage":
      case "-topng": {
        if (!/webp|sticker/.test(mime)) {
          return m.reply(res.warn("Target harus berupa stiker WebP untuk diubah menjadi gambar PNG."));
        }
        await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } });
        try {
          const buffer = await downloadVisualBuffer();
          const imageBuffer = await stickerToImage(buffer);
          await sock.sendMessage(m.from, { image: imageBuffer, mimetype: "image/png" }, { quoted: m });
          await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
        } catch (e) {
          console.error("[CONV_IMG_ERR]", e);
          await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
          await m.reply(res.error);
        }
        break;
      }

      // 5. Stiker / PNG ke Gambar JPG
      case "-tojpg":
      case "-tojpeg": {
        if (!/image|webp|sticker/.test(mime)) {
          return m.reply(res.warn("Target harus berupa stiker atau gambar untuk diubah ke format JPG."));
        }
        await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } });
        try {
          const buffer = await downloadVisualBuffer();
          const jpgBuffer = await sharp(buffer).jpeg({ quality: 90 }).toBuffer();
          await sock.sendMessage(m.from, { image: jpgBuffer, mimetype: "image/jpeg" }, { quoted: m });
          await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
        } catch (e) {
          console.error("[CONV_JPG_ERR]", e);
          await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
          await m.reply(res.error);
        }
        break;
      }

      // 6. Gambar ke Stiker WebP
      case "-towebp":
      case "-tosticker": {
        if (!/image/.test(mime)) {
          return m.reply(res.warn("Target harus berupa gambar untuk diubah ke stiker WebP."));
        }
        await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } });
        try {
          const buffer = await q.download?.();
          const webpBuffer = await sharp(buffer)
            .resize(512, 512, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
            .webp({ quality: 90 })
            .toBuffer();
          const stamped = await addExif(
            webpBuffer,
            config.stickerPackName || "~",
            config.stickerAuthor || "Lysia"
          ).catch(() => webpBuffer);
          await sock.sendMessage(m.from, { sticker: stamped }, { quoted: m });
          await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
        } catch (e) {
          console.error("[CONV_WEBP_ERR]", e);
          await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
          await m.reply(res.error);
        }
        break;
      }

      // 7. Video / Voice / Audio / Stiker Audio ke Audio MP3
      case "-tomp3":
      case "-toaudio": {
        if (!/video|audio/.test(mime) && !isAudioSticker) {
          return m.reply(res.warn("Target harus berupa video, rekaman suara, atau stiker audio untuk diubah menjadi audio MP3."));
        }
        await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } });

        let tmpIn = null;
        const tmpOut = createTemp("mp3");
        try {
          const { buffer, ext } = await downloadAudioSource();
          tmpIn = createTemp(ext);
          fs.writeFileSync(tmpIn, buffer);
          await toMp3(tmpIn, tmpOut);

          await sock.sendMessage(
            m.from,
            { audio: fs.readFileSync(tmpOut), mimetype: "audio/mpeg", fileName: "audio.mp3" },
            { quoted: m }
          );
          await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
        } catch (e) {
          console.error("[CONV_MP3_ERR]", e);
          await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
          await m.reply(res.error);
        } finally {
          cleanup(tmpIn, tmpOut);
        }
        break;
      }

      // 8. Audio / Video / Stiker Audio ke Audio WAV
      case "-towav": {
        if (!/video|audio/.test(mime) && !isAudioSticker) {
          return m.reply(res.warn("Target harus berupa video, audio, atau stiker audio untuk diubah menjadi WAV."));
        }
        await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } });

        let tmpIn = null;
        const tmpOut = createTemp("wav");
        try {
          const { buffer, ext } = await downloadAudioSource();
          tmpIn = createTemp(ext);
          fs.writeFileSync(tmpIn, buffer);

          await new Promise((resolve, reject) => {
            ffmpeg(tmpIn)
              .toFormat("wav")
              .on("end", resolve)
              .on("error", reject)
              .save(tmpOut);
          });

          await sock.sendMessage(
            m.from,
            { document: fs.readFileSync(tmpOut), mimetype: "audio/wav", fileName: "audio.wav" },
            { quoted: m }
          );
          await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
        } catch (e) {
          console.error("[CONV_WAV_ERR]", e);
          await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
          await m.reply(res.error);
        } finally {
          cleanup(tmpIn, tmpOut);
        }
        break;
      }

      // 9. Audio / Video / Stiker Audio ke Voice Note OGG Opus (PTT)
      case "-toogg":
      case "-tovn": {
        if (!/video|audio/.test(mime) && !isAudioSticker) {
          return m.reply(res.warn("Target harus berupa video, rekaman audio, atau stiker audio untuk dijadikan Voice Note."));
        }
        await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } });

        let tmpIn = null;
        const tmpOut = createTemp("opus");
        try {
          const { buffer, ext } = await downloadAudioSource();
          tmpIn = createTemp(ext);
          fs.writeFileSync(tmpIn, buffer);

          await new Promise((resolve, reject) => {
            ffmpeg(tmpIn)
              .audioCodec("libopus")
              .toFormat("ogg")
              .outputOptions(["-avoid_negative_ts", "make_zero"])
              .on("end", resolve)
              .on("error", reject)
              .save(tmpOut);
          });

          await sock.sendMessage(
            m.from,
            { audio: fs.readFileSync(tmpOut), mimetype: "audio/ogg; codecs=opus", ptt: true },
            { quoted: m }
          );
          await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
        } catch (e) {
          console.error("[CONV_VN_ERR]", e);
          await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
          await m.reply(res.error);
        } finally {
          cleanup(tmpIn, tmpOut);
        }
        break;
      }

      // 10. Ekstrak Isi Teks Dokumen
      case "-totxt":
      case "-totext": {
        await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } });
        try {
          const buffer = await q.download?.();
          if (!buffer || !buffer.length) throw new Error("Gagal mengunduh berkas.");

          if (!isUtf8(buffer) || buffer.includes(0) || buffer.toString("latin1", 0, 5) === "%PDF-") {
            throw new Error("Hanya berkas teks (misalnya .txt, .csv, .json) yang bisa dibaca, bukan PDF, Word, atau gambar.");
          }

          let extractedText = buffer.toString("utf-8");
          if (extractedText.length > 3000) {
            extractedText = extractedText.slice(0, 3000) + "\n\n_... (teks dipotong karena batas panjang pesan)_";
          }
          await m.reply(`*ISI DOKUMEN TEKS:*\n\n${extractedText}`);
          await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
        } catch (e) {
          console.error("[CONV_TXT_ERR]", e.message);
          await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
          return m.reply(res.error(`Gagal membaca isi teks: ${e.message}`));
        }
        break;
      }

      // 11. Upload Media ke URL
      case "-tourl":
      case "-tolink": {
        await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } });
        try {
          const buffer = await downloadVisualBuffer();
          const extMap = {
            "image/jpeg": "jpg",
            "image/png": "png",
            "image/webp": "webp",
            "image/gif": "gif",
            video: "mp4",
            "audio/mpeg": "mp3",
            "audio/ogg": "ogg",
            audio: "mp3",
            pdf: "pdf",
          };
          const ext =
            Object.keys(extMap).find((k) => mime.includes(k))
              ? extMap[Object.keys(extMap).find((k) => mime.includes(k))]
              : "bin";
          const filename = `upload_${Date.now()}.${ext}`;

          let url;
          try {
            url = await uploadToCatbox(buffer, filename);
          } catch {
            url = await uploadToTmpfiles(buffer, filename);
          }

          if (!url) {
            await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
            return m.reply(res.error("Gagal mengunggah media ke server."));
          }

          await m.reply(res.success(`*Upload Berhasil*\n> ${url}`));
          await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
        } catch (e) {
          console.error("[CONV_URL_ERR]", e);
          await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
          await m.reply(res.error);
        }
        break;
      }

      default: {
        // Universal fallback via Convertio untuk 300+ format (misal .conv docx, .conv pptx, .conv svg, .conv flac, .conv epub)
        const targetExt = flag.replace(/^-+/, "").replace(/^to(?=[a-z0-9]{2,6}$)/, "");
        if (/^[a-z0-9]{2,6}$/.test(targetExt)) {
          return runConvertioReply(m, sock, { q, mime, targetFormat: targetExt, url: mime ? "" : inlineUrl });
        }
        return m.reply(
          res.warn(
            `Opsi flag "${flag}" tidak valid! Ketik *${m.prefix ?? "."}${command}* untuk melihat panduan opsi konversi.`
          )
        );
      }
    }
  },
};

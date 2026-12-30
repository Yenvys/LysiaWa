import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { res } from "../../src/response.js";
import { Tools } from "../../src/utils.js";
import { execFileAsync, runFfmpeg } from "../../src/lib/ffmpeg.js";

const formatDuration = (seconds) => {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m ? `${m}m ` : ""}${s}s`;
};

const stabilize = {
  cmd: ["stabilize", "stabilvid", "stabilin", "stabil", "stabi", "vidstab"],
  category: "media",
  desc: "Menstabilkan video yang goyang/shaky menggunakan analisis pergerakan frame FFmpeg",
  exec: async (m, { sock, args, command }) => {
    const q = m.quoted || m;
    const mime = (q.msg || q).mimetype || q.mimetype || "";

    if (!/video/.test(mime)) {
      return m.reply(
        res.format(
          m.prefix,
          `${command} [ringan|sedang|kuat|tripod]`,
          ["ringan", "sedang", "kuat", "tripod"],
          "Balas / reply video yang ingin distabilkan gerakannya.",
          "Video Stabilizer - FFmpeg Natural Motion Smoothing"
        )
      );
    }

    const opt = (args[0] || "sedang").toLowerCase();
    let smoothing = 10, shakiness = 5, accuracy = 15, maxshift = 30, maxangle = 0.03, zoom = 3, isTripod = false, presetName = "Sedang (Default)";

    if (opt === "ringan" || opt === "low") {
      smoothing = 6; shakiness = 4; accuracy = 10; maxshift = 15; maxangle = 0.015; zoom = 2; presetName = "Ringan (Subtle)";
    } else if (opt === "kuat" || opt === "high" || opt === "hard") {
      smoothing = 20; shakiness = 8; accuracy = 15; maxshift = 40; maxangle = 0.05; zoom = 5; presetName = "Kuat (Aggressive)";
    } else if (opt === "tripod" || opt === "diam" || opt === "lock") {
      isTripod = true; smoothing = 30; shakiness = 8; accuracy = 15; maxshift = 40; maxangle = 0.05; zoom = 6; presetName = "Tripod (Static Lock)";
    }

    await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } });

    const id = `${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
    const tmpDir = os.tmpdir();
    const tmpIn = path.join(tmpDir, `stab_in_${id}.mp4`);
    const trfFile = path.join(tmpDir, `stab_trf_${id}.trf`);
    const tmpOut = path.join(tmpDir, `stab_out_${id}.mp4`);

    try {
      const media = await q.download();
      if (!media || !Buffer.isBuffer(media)) throw new Error("Gagal mengunduh video.");

      if (media.length > 50 * 1024 * 1024) {
        return m.reply(res.warn("Ukuran video terlalu besar! Maksimal ukuran adalah 50 MB."));
      }

      await fsp.writeFile(tmpIn, media);

      let duration = 0;
      try {
        const probeRes = await execFileAsync("ffprobe", [
          "-v", "quiet", "-print_format", "json", "-show_format", "-show_streams", tmpIn,
        ]).catch(() => null);

        if (probeRes?.stdout) {
          const probeData = JSON.parse(probeRes.stdout || "{}");
          duration = parseFloat(
            probeData.format?.duration ||
            (probeData.streams || []).find((s) => s.codec_type === "video")?.duration ||
            0
          );
        }
      } catch {}

      if (duration > 120) {
        return m.reply(res.warn(`Durasi video terlalu panjang (${formatDuration(duration)})! Maksimal 2 menit.`));
      }

      const escapedTrf = trfFile.replace(/\\/g, "/").replace(/:/g, "\\:").replace(/'/g, "\\'");

      await runFfmpeg([
        "-y", "-loglevel", "error", "-i", tmpIn,
        "-vf", `vidstabdetect=stepsize=6:shakiness=${shakiness}:accuracy=${accuracy}:result='${escapedTrf}'`,
        "-f", "null", "-",
      ], { maxBuffer: 10 * 1024 * 1024, timeout: 180000 });

      if (!fs.existsSync(trfFile)) {
        await runFfmpeg([
          "-y", "-loglevel", "error", "-i", tmpIn,
          "-vf", "deshake=edge=mirror",
          "-c:v", "libx264", "-preset", "fast", "-crf", "22", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k",
          tmpOut,
        ], { maxBuffer: 10 * 1024 * 1024, timeout: 180000 });
      } else {
        const transformFilter = isTripod
          ? `vidstabtransform=input='${escapedTrf}':tripod=1:crop=keep:optzoom=0:zoom=${zoom}:interpol=bilinear`
          : `vidstabtransform=input='${escapedTrf}':smoothing=${smoothing}:optalgo=gauss:maxshift=${maxshift}:maxangle=${maxangle}:crop=keep:optzoom=0:zoom=${zoom}:interpol=bilinear`;

        await runFfmpeg([
          "-y", "-loglevel", "error", "-i", tmpIn,
          "-vf", transformFilter,
          "-c:v", "libx264", "-preset", "fast", "-crf", "22", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k",
          tmpOut,
        ], { maxBuffer: 10 * 1024 * 1024, timeout: 180000 });
      }

      if (!fs.existsSync(tmpOut) || fs.statSync(tmpOut).size === 0) {
        throw new Error("Hasil video stabilisasi kosong atau tidak terbentuk.");
      }

      const outBuffer = await fsp.readFile(tmpOut);
      const caption =
        `*VIDEO STABILIZER*\n\n` +
        `> *Mode:* ${presetName}\n` +
        `> *Smoothing:* ${isTripod ? "Tripod" : smoothing}\n` +
        `> *Zoom Crop:* ${zoom}%\n` +
        (duration > 0 ? `> *Durasi:* ${formatDuration(duration)}\n` : "") +
        `> *Ukuran:* ${Tools.formatSize(media.length)} ➔ ${Tools.formatSize(outBuffer.length)}\n\n` +
        `_Video berhasil distabilkan._`;

      await sock.sendMessage(m.from, { video: outBuffer, mimetype: "video/mp4", caption }, { quoted: m });
      await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
    } catch (err) {
      console.error("[STABILIZE ERROR]", err);
      await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
      return m.reply(res.error(`Gagal menstabilkan video: ${err.message}`));
    } finally {
      if (fs.existsSync(tmpIn)) await fsp.unlink(tmpIn).catch(() => {});
      if (fs.existsSync(trfFile)) await fsp.unlink(trfFile).catch(() => {});
      if (fs.existsSync(tmpOut)) await fsp.unlink(tmpOut).catch(() => {});
    }
  },
};

export default stabilize;

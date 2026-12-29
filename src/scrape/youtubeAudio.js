import fs from "node:fs";
import { OmDownloader } from "../omdown.js";
import ytMusic from "./ytmusic.js";
import { ytDlpDownload } from "./ytdlp.js";

const MAX_AUDIO_BYTES = 25 * 1024 * 1024;
const omDownloader = new OmDownloader();

async function fromOmDownloader(url) {
  const data = await omDownloader.resolve(url);
  const format = data.formats?.find((f) => f.kind === "audio" && f.dl);
  if (!format) return null;
  return { title: data.title, buffer: await omDownloader.downloadBuffer(format.dl, { cookies: data.sessionCookies }) };
}

const fromYtMusic = (url) => ytMusic.download(url, { format: "mp3", buffer: true });

async function fromYtDlp(url) {
  const dl = await ytDlpDownload(url, "mp3");
  try {
    return { title: dl.title, buffer: fs.readFileSync(dl.filePath) };
  } finally {
    dl.cleanup();
  }
}

export async function downloadYoutubeAudio(url) {
  if (!url) throw new Error("URL lagu tidak ditemukan.");
  for (const source of [fromOmDownloader, fromYtMusic, fromYtDlp]) {
    try {
      const audio = await source(url);
      // Di bawah 4 KB biasanya halaman galat, bukan lagu.
      if (audio?.buffer?.length > 4096 && audio.buffer.length <= MAX_AUDIO_BYTES) return audio;
    } catch (err) {
      console.warn(`[YT_AUDIO] ${source.name}:`, err.message);
    }
  }
  throw new Error("Gagal mengambil audio dari YouTube. Silakan coba beberapa saat lagi.");
}

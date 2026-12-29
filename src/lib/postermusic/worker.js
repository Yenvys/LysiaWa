import { parentPort, workerData } from "node:worker_threads";
import { renderMode1Float } from "./mode1-float.js";
import { renderMode2Widget } from "./mode2-widget.js";
import { renderMode3Typo } from "./mode3-typo.js";
import { renderMode4Orbit } from "./mode4-orbit.js";

const RENDERERS = { 1: renderMode1Float, 2: renderMode2Widget, 3: renderMode3Typo, 4: renderMode4Orbit };
const { mode, options } = workerData;
const { photoBuffer, videoBuffer } = options;

const result = await RENDERERS[mode]({
  ...options,
  // Buffer berubah jadi Uint8Array saat dikirim antar jalur.
  photoBuffer: photoBuffer && Buffer.from(photoBuffer),
  videoBuffer: videoBuffer && Buffer.from(videoBuffer),
  onProgress: (progress) => parentPort.postMessage({ progress }),
});

// Gambar sampul di dalam data lagu tidak bisa dikirim antar jalur, dan pemanggil hanya perlu judulnya.
const brief = ({ title, artist }) => ({ title, artist });
parentPort.postMessage({
  result: { ...result, tracks: result.tracks.map(brief), audioTrack: result.audioTrack && brief(result.audioTrack) },
});

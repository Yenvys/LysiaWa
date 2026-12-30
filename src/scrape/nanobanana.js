// Edit foto dengan Nano Banana di unwatermark.ai, tanpa login. Asalnya scraper "Nano Banana AI Image Editor".
// Credit: XvnSynC (t.me/luyatiem)
import crypto from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import undici from "undici";
import { buildHeaders } from "./unwatermark.js";

const API = "https://api.unwatermark.ai/api/web/v1/photo-editor-nano-banana";
const PROXY_LIST = "https://api.ikyyxd.my.id/v2l/proxy-free/ikyy-xsample";
const MAX_PROXIES = 5;
const SCAN_BATCH = 5;
const POLL_MS = 3000;
const JOB_TIMEOUT_MS = 5 * 60 * 1000;
const FREE_LIMIT_CODES = [300017, 300021];
const PROCESSING_CODES = [100000, 300000, 300006];

export const RATIOS = ["1:1", "3:2", "2:3", "4:3", "3:4", "16:9", "9:16"];

const lastUsed = new Map(); // ip:port -> kapan terakhir dipakai, supaya IP-nya bergantian

const apiMessage = ({ message }) => (typeof message === "string" ? message : message?.id || message?.en);

async function loadProxies() {
  const response = await undici.fetch(PROXY_LIST, { signal: AbortSignal.timeout(20000) });
  const list = await response.json();
  return list
    .map((line) => String(line).trim().match(/^([^:/\s]+:\d{1,5}):([^:\s]+:.+)$/))
    .filter(Boolean)
    .map(([, endpoint, login]) => ({ endpoint, login, order: Math.random() }))
    .sort((a, b) => a.order - b.order);
}

const drop = (pool, isDead) => pool.splice(0, pool.length, ...pool.filter((proxy) => !isDead(proxy)));

// Mencoba beberapa proxy sekaligus dan memakai yang paling cepat menjawab. Yang gagal dikeluarkan dari pool.
async function raceProxies(pool, batch) {
  const lost = new AbortController();
  const attempts = batch.map(async (proxy) => {
    const agent = new undici.ProxyAgent({
      uri: `http://${proxy.endpoint}`,
      token: `Basic ${Buffer.from(proxy.login).toString("base64")}`,
    });
    try {
      const { status } = await undici.fetch(new URL(API).origin, {
        method: "HEAD",
        redirect: "manual",
        dispatcher: agent,
        signal: AbortSignal.any([lost.signal, AbortSignal.timeout(6000)]),
      });
      if (status >= 500 || [403, 408, 429].includes(status)) throw new Error(`HTTP ${status}`);
      return { proxy, agent };
    } catch (err) {
      agent.destroy().catch(() => {});
      if (!lost.signal.aborted) {
        // 402: akun proxy-nya habis kuota. 407: akun itu tidak berlaku di IP ini. Selain itu, IP-nya yang mati.
        const refused = err.cause?.cause?.message?.match(/\((\d+)\)/)?.[1];
        drop(pool, ({ endpoint, login }) => {
          if (refused === "402") return login === proxy.login;
          return endpoint === proxy.endpoint && (refused !== "407" || login === proxy.login);
        });
      }
      throw err;
    }
  });
  const winner = await Promise.any(attempts).catch(() => null);
  lost.abort();
  for (const attempt of attempts) {
    attempt.then((other) => other !== winner && other.agent.destroy()).catch(() => {});
  }
  return winner;
}

async function openProxy(pool) {
  while (pool.length) {
    const byAge = [...pool].sort((a, b) => (lastUsed.get(a.endpoint) ?? 0) - (lastUsed.get(b.endpoint) ?? 0));
    const onePerIp = byAge.filter((proxy, i) => byAge.findIndex((p) => p.endpoint === proxy.endpoint) === i);
    const winner = await raceProxies(pool, onePerIp.slice(0, SCAN_BATCH));
    if (!winner) continue;
    lastUsed.set(winner.proxy.endpoint, Date.now());
    drop(pool, ({ endpoint }) => endpoint === winner.proxy.endpoint); // percobaan berikutnya pasti IP lain
    return winner.agent;
  }
  return null;
}

async function createJob(form, headers) {
  // FormData bawaan Node tidak dikenali paket undici, jadi dikemas dulu menjadi byte.
  const packed = new Response(form);
  const request = {
    method: "POST",
    headers: { ...headers, "Content-Type": packed.headers.get("content-type") },
    body: Buffer.from(await packed.arrayBuffer()),
  };

  let pool;
  let limited = false;
  let reason = "";
  for (let attempt = 0; attempt <= MAX_PROXIES; attempt++) {
    let agent; // percobaan pertama lewat koneksi bot sendiri
    if (attempt) {
      pool ??= await loadProxies().catch(() => []);
      agent = await openProxy(pool);
      if (!agent) break;
    }
    const data = await undici
      .fetch(`${API}/create-job`, { ...request, dispatcher: agent, signal: AbortSignal.timeout(60000) })
      .then((response) => response.json())
      .catch((err) => ({ message: err.message }));
    agent?.destroy().catch(() => {});
    if (data.result?.job_id) return data.result.job_id;
    reason = apiMessage(data) || "ditolak tanpa alasan";
    if (FREE_LIMIT_CODES.includes(data.code)) limited = true;
    else if (data.code) throw new Error(reason); // fotonya atau perintahnya yang ditolak, ganti IP tidak menolong
  }
  throw new Error(
    limited ? "Jatah edit gratis Nano Banana sedang habis. Coba lagi beberapa jam lagi." : `Nano Banana tidak bisa dihubungi: ${reason}`
  );
}

/** Mengembalikan tautan gambar hasil edit. */
export async function editPhoto({ buffer, mime }, prompt, ratio = "match_input_image") {
  const headers = buildHeaders(`dev_${crypto.randomBytes(12).toString("hex")}`);
  const form = new FormData();
  form.append("target_images", new Blob([buffer], { type: mime }), `image.${mime === "image/png" ? "png" : "jpg"}`);
  form.append("prompt", prompt);
  form.append("ratio", ratio);
  const jobId = await createJob(form, headers);

  const deadline = Date.now() + JOB_TIMEOUT_MS;
  while (Date.now() < deadline) {
    // Satu pengecekan yang gagal tidak membatalkan edit yang sudah memotong jatah.
    const data = await undici
      .fetch(`${API}/get-job/${encodeURIComponent(jobId)}`, { headers, signal: AbortSignal.timeout(20000) })
      .then((response) => response.json())
      .catch(() => null);
    const url = [data?.result?.output_url].flat()[0];
    if (data?.result?.status === 1 && url) return url;
    if (data && !PROCESSING_CODES.includes(data.code)) throw new Error(apiMessage(data) || "Foto gagal diedit.");
    await sleep(POLL_MS);
  }
  throw new Error("Hasil edit tidak kunjung selesai. Coba lagi nanti.");
}

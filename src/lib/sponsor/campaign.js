import fs from "node:fs";
import path from "node:path";
import DATA_PATHS from "../../paths.js";
import { renderTemplate } from "./contacts.js";

const LOGS_DIR = DATA_PATHS.sponsorLogsDir;

const current = {
  id: null,
  status: "idle", // idle | running | paused | completed | stopped
  dryRun: false,
  startedAt: 0,
  finishedAt: 0,
  totalJobs: 0,
  completedJobs: 0,
  successCount: 0,
  failedCount: 0,
  skippedCount: 0,
  currentAction: "Siap memulai kampanye.",
  nextSendInSec: 0,
  logFile: "",
  waMessage: "",
  entries: [],
};

let cancelRequested = false;
let pauseRequested = false;

function randInt(min, max) {
  const lo = Math.max(1, Math.floor(Number(min) || 1));
  const hi = Math.max(lo, Math.floor(Number(max) || lo));
  return Math.floor(Math.random() * (hi - lo + 1)) + lo;
}

function saveCampaignLog() {
  if (!current.logFile) return;
  try {
    fs.mkdirSync(LOGS_DIR, { recursive: true });
    const tmpPath = `${current.logFile}.tmp`;
    fs.writeFileSync(
      tmpPath,
      JSON.stringify(
        {
          id: current.id,
          status: current.status,
          dryRun: current.dryRun,
          startedAt: current.startedAt,
          finishedAt: current.finishedAt,
          totalJobs: current.totalJobs,
          completedJobs: current.completedJobs,
          successCount: current.successCount,
          failedCount: current.failedCount,
          skippedCount: current.skippedCount,
          waMessage: current.waMessage,
          entries: current.entries,
        },
        null,
        2
      )
    );
    fs.renameSync(tmpPath, current.logFile);
  } catch (err) {
    console.error("[SPONSOR_LOG_ERR]", err.message);
  }
}

// Kampanye terakhir terputus karena bot mati: kontak yang sudah terkirim jangan dikirimi dua kali.
function loadSentBeforeCrash(waMessage) {
  try {
    const files = fs.readdirSync(LOGS_DIR).filter((f) => /^cmp_\d+\.json$/.test(f)).sort().reverse();
    for (const file of files) {
      const log = JSON.parse(fs.readFileSync(path.join(LOGS_DIR, file), "utf-8"));
      if (log.dryRun) continue;
      const interrupted = ["running", "paused"].includes(log.status) && log.waMessage === waMessage;
      return interrupted ? log.entries.filter((e) => e.status === "sent") : [];
    }
  } catch (err) {
    if (err.code !== "ENOENT") console.error("[SPONSOR_RESUME_ERR]", err.message);
  }
  return [];
}

async function waitInterruptible(totalMs, labelPrefix) {
  const endAt = Date.now() + totalMs;
  while (Date.now() < endAt) {
    if (cancelRequested) return false;
    if (pauseRequested) {
      current.status = "paused";
      current.currentAction = "Kampanye dijeda sementara.";
      while (pauseRequested && !cancelRequested) {
        await new Promise((r) => setTimeout(r, 250));
      }
      if (cancelRequested) return false;
      current.status = "running";
      return true;
    }
    const remSec = Math.max(0, Math.ceil((endAt - Date.now()) / 1000));
    current.nextSendInSec = remSec;
    current.currentAction = `${labelPrefix} (${remSec} detik)...`;
    await new Promise((r) => setTimeout(r, Math.min(350, Math.max(50, endAt - Date.now()))));
  }
  current.nextSendInSec = 0;
  return !cancelRequested;
}

async function sendSponsorMessage(getSock, { phone, text, attachment = null }) {
  const sock = typeof getSock === "function" ? getSock() : getSock;
  if (!sock?.user?.id) throw new Error("Koneksi WhatsApp belum siap.");

  const jid = `${phone}@s.whatsapp.net`;
  const [check] = await sock.onWhatsApp(jid);
  if (!check?.exists) throw new Error("Nomor tidak terdaftar di WhatsApp.");
  const targetJid = check.jid || jid;

  if (attachment?.buffer?.length) {
    const mime = attachment.mimetype || "application/octet-stream";
    if (mime.startsWith("image/")) {
      await sock.sendMessage(targetJid, {
        image: attachment.buffer,
        caption: text || "",
        mimetype: mime,
      });
    } else {
      await sock.sendMessage(targetJid, {
        document: attachment.buffer,
        fileName: attachment.fileName || "proposal.pdf",
        mimetype: mime,
        caption: text || "",
      });
    }
  } else {
    await sock.sendMessage(targetJid, { text: text || "" });
  }

  return targetJid;
}

export function getCampaignState() {
  return {
    id: current.id,
    status: current.status,
    dryRun: current.dryRun,
    startedAt: current.startedAt,
    finishedAt: current.finishedAt,
    totalJobs: current.totalJobs,
    completedJobs: current.completedJobs,
    successCount: current.successCount,
    failedCount: current.failedCount,
    skippedCount: current.skippedCount,
    currentAction: current.currentAction,
    nextSendInSec: current.nextSendInSec,
    entries: current.entries.slice(-150).reverse(),
  };
}

export function exportCampaignCsv() {
  const header = "No,WhatsApp,Nama,Perusahaan,Status,Keterangan,Waktu\n";
  const escape = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const rows = current.entries.map((e, idx) =>
    [idx + 1, e.target, e.nama, e.perusahaan, e.status, e.message, new Date(e.at).toISOString()]
      .map(escape)
      .join(",")
  );
  return header + rows.join("\n");
}

export function pauseCampaign() {
  if (current.status !== "running") return false;
  pauseRequested = true;
  current.status = "paused";
  current.currentAction = "Kampanye dijeda sementara.";
  return true;
}

export function resumeCampaign() {
  if (current.status !== "paused") return false;
  pauseRequested = false;
  current.status = "running";
  current.currentAction = "Melanjutkan pengiriman...";
  return true;
}

export function stopCampaign() {
  if (!["running", "paused"].includes(current.status)) return false;
  cancelRequested = true;
  pauseRequested = false;
  current.currentAction = "Menghentikan kampanye...";
  return true;
}

export function startCampaign({
  getSock,
  contacts = [],
  waMessage = "",
  attachment = null,
  dryRun = false,
  waDelayMinSec = Number(process.env.WA_DELAY_MIN_SEC || 12),
  waDelayMaxSec = Number(process.env.WA_DELAY_MAX_SEC || 25),
  waBatchSize = Number(process.env.WA_BATCH_SIZE || 20),
  waBatchPauseSec = Number(process.env.WA_BATCH_PAUSE_SEC || 120),
  onFinish = null,
}) {
  if (["running", "paused"].includes(current.status)) {
    throw new Error("Masih ada kampanye yang sedang berjalan. Hentikan dulu sebelum memulai yang baru.");
  }

  const reachable = contacts.filter((c) => c.whatsapp);
  if (!reachable.length) {
    throw new Error("Tidak ada nomor WhatsApp valid pada daftar kontak.");
  }

  const alreadySent = dryRun ? [] : loadSentBeforeCrash(waMessage);
  const sentTargets = new Set(alreadySent.map((e) => e.target));
  const jobs = reachable
    .filter((c) => !sentTargets.has(c.whatsapp))
    .map((c) => ({ target: c.whatsapp, contact: c }));

  const id = `cmp_${Date.now()}`;
  cancelRequested = false;
  pauseRequested = false;

  current.id = id;
  current.status = "running";
  current.dryRun = Boolean(dryRun);
  current.startedAt = Date.now();
  current.finishedAt = 0;
  current.totalJobs = jobs.length;
  current.completedJobs = 0;
  current.successCount = 0;
  current.failedCount = 0;
  current.skippedCount = reachable.length - jobs.length;
  current.currentAction = "Memulai antrean pengiriman...";
  current.nextSendInSec = 0;
  current.logFile = path.join(LOGS_DIR, `${id}.json`);
  current.waMessage = waMessage;
  current.entries = alreadySent;

  saveCampaignLog();

  void (async () => {
    let waSentSinceBatch = 0;

    for (let i = 0; i < jobs.length; i++) {
      if (cancelRequested) break;

      while (pauseRequested && !cancelRequested) {
        current.status = "paused";
        current.currentAction = "Kampanye dijeda sementara.";
        await new Promise((r) => setTimeout(r, 250));
      }
      if (cancelRequested) break;

      const { contact, target } = jobs[i];
      current.currentAction = `[${i + 1}/${jobs.length}] Mengirim WA ke ${target}...`;

      try {
        const text = renderTemplate(waMessage, contact);
        if (dryRun) {
          current.entries.push({
            index: i + 1,
            target,
            nama: contact.nama,
            perusahaan: contact.perusahaan,
            status: "dry_run",
            message: `Simulasi OK (${text.slice(0, 60)}...)`,
            at: Date.now(),
          });
          current.successCount++;
        } else {
          await sendSponsorMessage(getSock, { phone: target, text, attachment });
          current.entries.push({
            index: i + 1,
            target,
            nama: contact.nama,
            perusahaan: contact.perusahaan,
            status: "sent",
            message: attachment ? `Terkirim + lampiran (${attachment.fileName})` : "Terkirim",
            at: Date.now(),
          });
          current.successCount++;
        }
        waSentSinceBatch++;
      } catch (err) {
        current.failedCount++;
        current.entries.push({
          index: i + 1,
          target,
          nama: contact.nama,
          perusahaan: contact.perusahaan,
          status: "failed",
          message: err?.message || String(err),
          at: Date.now(),
        });
      }

      current.completedJobs = i + 1;
      saveCampaignLog();

      if (i < jobs.length - 1 && !cancelRequested) {
        if (dryRun) {
          const ok = await waitInterruptible(250, "Simulasi berikutnya");
          if (!ok) break;
        } else {
          const batchLimit = Math.max(5, Math.floor(Number(waBatchSize) || 20));
          if (waSentSinceBatch >= batchLimit) {
            waSentSinceBatch = 0;
            const pauseSec = Math.max(30, Math.floor(Number(waBatchPauseSec) || 120));
            const ok = await waitInterruptible(pauseSec * 1000, `Istirahat batch (${batchLimit} WA terkirim)`);
            if (!ok) break;
          } else {
            const delaySec = randInt(Math.max(5, waDelayMinSec), Math.max(8, waDelayMaxSec));
            const ok = await waitInterruptible(delaySec * 1000, "Jeda aman WhatsApp");
            if (!ok) break;
          }
        }
      }
    }

    current.finishedAt = Date.now();
    current.nextSendInSec = 0;
    current.status = cancelRequested ? "stopped" : "completed";
    current.currentAction = cancelRequested
      ? `Kampanye dihentikan (${current.completedJobs}/${current.totalJobs}).`
      : `Selesai! ${current.successCount} berhasil, ${current.failedCount} gagal.`;
    saveCampaignLog();

    if (typeof onFinish === "function") {
      try {
        await onFinish(getCampaignState());
      } catch (err) {
        console.error("[SPONSOR_FINISH_CB_ERR]", err?.message || err);
      }
    }
  })();

  return getCampaignState();
}

import { res } from "../../src/response.js";
import {
  exportCampaignCsv,
  getCampaignState,
  pauseCampaign,
  resumeCampaign,
  startCampaign,
  stopCampaign,
} from "../../src/lib/sponsor/campaign.js";
import { getConfig, isSponsorAuthorized, loadAttachmentForSend } from "../../src/lib/sponsor/store.js";
import { denySponsor, splitFirstToken } from "../../src/lib/sponsor/command.js";

const CONFIRM_TTL_MS = 60_000;

const pendingConfirmations = new Map(); // chatJid -> { expiresAt }

function validateCampaignReady(cfg, sock, pfx, { dryRun = false } = {}) {
  if (!cfg.contacts.length) {
    return `Daftar kontak masih kosong. Tambah dulu lewat \`${pfx}spkontak <nomor>\` atau kirim berkas \`.csv\`.`;
  }
  if (!cfg.waMessage.trim()) {
    return `Pesan WhatsApp belum diisi. Set dulu pakai \`${pfx}spkonten pesan <isi pesan>\`.`;
  }
  if (!dryRun && !sock?.user?.id) {
    return "Koneksi WhatsApp belum siap.";
  }
  if (cfg.attachment && !loadAttachmentForSend()) {
    return `Berkas lampiran tidak ditemukan di disk. Kirim ulang dengan \`${pfx}spkonten lampiran\` atau jalankan \`${pfx}spkonten lampiran hapus\`.`;
  }
  return null;
}

async function sendCampaignCsv(sock, chatJid, caption, quoted = null) {
  const cmp = getCampaignState();
  if (!cmp.entries.length && cmp.status === "idle") {
    await sock.sendMessage(
      chatJid,
      { text: res.empty("Belum ada riwayat log kampanye sponsor.") },
      quoted ? { quoted } : undefined
    );
    return;
  }
  const csv = exportCampaignCsv();
  const fileName = `sponsor_log_${cmp.id || Date.now()}.csv`;
  await sock.sendMessage(
    chatJid,
    {
      document: Buffer.from(csv, "utf-8"),
      fileName,
      mimetype: "text/csv",
      caption,
    },
    quoted ? { quoted } : undefined
  );
}

function launchFromStore(replyJid, { sock, handler, dryRun = false }) {
  const cfg = getConfig();
  const attachment = loadAttachmentForSend();
  const getSock = () => handler?.sock || sock;

  return startCampaign({
    getSock,
    contacts: cfg.contacts,
    waMessage: cfg.waMessage,
    attachment,
    dryRun,
    waDelayMinSec: cfg.delays.waDelayMinSec,
    waDelayMaxSec: cfg.delays.waDelayMaxSec,
    waBatchSize: cfg.delays.waBatchSize,
    waBatchPauseSec: cfg.delays.waBatchPauseSec,
    onFinish: async (finalState) => {
      const label = finalState.dryRun ? "SIMULASI (DRY-RUN)" : "KAMPANYE SPONSOR";
      const summary = [
        `*♯ ${label} ${finalState.status === "stopped" ? "DIHENTIKAN" : "SELESAI"}*`,
        `> Selesai : ${finalState.completedJobs}/${finalState.totalJobs}`,
        `> Berhasil : ${finalState.successCount}`,
        `> Gagal : ${finalState.failedCount}`,
        `> Info : ${finalState.currentAction}`,
      ].join("\n");

      const liveSock = getSock();
      if (!liveSock) return;
      try {
        await sendCampaignCsv(liveSock, replyJid, summary);
      } catch (err) {
        console.error("[SPONSOR_NOTIFY_FINISH_ERR]", err?.message || err);
        try {
          await liveSock.sendMessage(replyJid, { text: summary });
        } catch { }
      }
    },
  });
}

// 4. .spblast — Eksekusi & Kontrol Kampanye (dryrun, mulai, konfirmasi, batal, pause, resume, stop, log)
const BLAST_DIRECT_ACTION = {
  spdryrun: "dryrun",
  dryrun: "dryrun",
  simulasi: "dryrun",
  spmulai: "mulai",
  spkirim: "mulai",
  spkonfirmasi: "konfirmasi",
  spbatal: "batal",
  sppause: "pause",
  spresume: "resume",
  spstop: "stop",
  splog: "log",
};

const spblast = {
  cmd: [
    "spblast",
    "spdryrun",
    "dryrun",
    "simulasi",
    "spmulai",
    "spkirim",
    "spkonfirmasi",
    "spbatal",
    "sppause",
    "spresume",
    "spstop",
    "splog",
  ],
  category: "sponsor",
  desc: "Jalankan simulasi, mulai/konfirmasi, jeda, hentikan, atau unduh laporan CSV kampanye sponsor",
  exec: async (m, { sock, handler, query, command }) => {
    if (!isSponsorAuthorized(m)) return denySponsor(m);

    const pfx = m.prefix ?? ".";
    const action = BLAST_DIRECT_ACTION[command] || splitFirstToken(query).head;

    if (action === "dryrun" || action === "simulasi") {
      const cfg = getConfig();
      const errMsg = validateCampaignReady(cfg, sock, pfx, { dryRun: true });
      if (errMsg) return m.reply(res.warn(errMsg));

      try {
        const cmp = launchFromStore(m.from, { sock, handler, dryRun: true });
        return m.reply(
          res.success(
            `Simulasi (Dry-Run) dimulai untuk *${cmp.totalJobs} kontak WA*.\n> Ringkasan & berkas CSV akan dikirim otomatis saat selesai.`
          )
        );
      } catch (err) {
        return m.reply(res.error(err?.message || "Gagal memulai simulasi."));
      }
    }

    if (action === "mulai" || action === "kirim" || action === "start") {
      const cmp = getCampaignState();
      if (["running", "paused"].includes(cmp.status)) {
        return m.reply(res.warn(`Masih ada kampanye berjalan. Gunakan \`${pfx}sponsor\`, \`${pfx}spblast pause\`, atau \`${pfx}spblast stop\`.`));
      }
      const cfg = getConfig();
      const errMsg = validateCampaignReady(cfg, sock, pfx, { dryRun: false });
      if (errMsg) return m.reply(res.warn(errMsg));

      pendingConfirmations.set(m.from, { expiresAt: Date.now() + CONFIRM_TTL_MS });

      return m.reply(
        [
          "*♯ KONFIRMASI KAMPANYE SPONSOR*",
          `> Target : ${cfg.contacts.length} kontak WhatsApp`,
          `> Lampiran : ${cfg.attachment ? cfg.attachment.fileName : "Tidak ada"}`,
          `> Jeda WA : ${cfg.delays.waDelayMinSec}–${cfg.delays.waDelayMaxSec} dtk (batch ${cfg.delays.waBatchSize} / ${cfg.delays.waBatchPauseSec} dtk)`,
          "",
          `_Balas \`${pfx}spblast konfirmasi\` dalam 60 detik untuk mulai mengirim, atau \`${pfx}spblast batal\` untuk membatalkan._`,
        ].join("\n")
      );
    }

    if (action === "konfirmasi" || action === "confirm") {
      const pending = pendingConfirmations.get(m.from);
      if (!pending || pending.expiresAt < Date.now()) {
        pendingConfirmations.delete(m.from);
        return m.reply(res.warn(`Tidak ada permintaan yang menunggu konfirmasi (atau sudah kedaluwarsa). Ketik \`${pfx}spblast mulai\` lagi.`));
      }
      pendingConfirmations.delete(m.from);

      const cfg = getConfig();
      const errMsg = validateCampaignReady(cfg, sock, pfx, { dryRun: false });
      if (errMsg) return m.reply(res.warn(errMsg));

      try {
        const cmp = launchFromStore(m.from, { sock, handler, dryRun: false });
        return m.reply(
          res.success(
            `Pengiriman bertahap dimulai untuk *${cmp.totalJobs} kontak WA*!\n` +
            (cmp.skippedCount ? `> Kampanye terputus dilanjutkan: ${cmp.skippedCount} kontak yang sudah terkirim dilewati.\n` : "") +
            `> Pantau dengan \`${pfx}sponsor\`, jeda dengan \`${pfx}spblast pause\`, atau hentikan dengan \`${pfx}spblast stop\`.`
          )
        );
      } catch (err) {
        return m.reply(res.error(err?.message || "Gagal memulai kampanye."));
      }
    }

    if (action === "batal" || action === "cancel") {
      if (pendingConfirmations.delete(m.from)) {
        return m.reply(res.success("Permintaan pengiriman kampanye sponsor dibatalkan."));
      }
      return m.reply(res.warn("Tidak ada permintaan yang sedang menunggu konfirmasi."));
    }

    if (action === "pause" || action === "jeda") {
      const ok = pauseCampaign();
      return m.reply(
        ok
          ? res.success(`Kampanye dijeda sementara. Ketik \`${pfx}spblast resume\` untuk melanjutkan atau \`${pfx}spblast stop\` untuk menghentikan.`)
          : res.warn("Tidak ada kampanye berjalan untuk dijeda.")
      );
    }

    if (action === "resume" || action === "lanjut") {
      const ok = resumeCampaign();
      return m.reply(ok ? res.success("Kampanye sponsor dilanjutkan!") : res.warn("Tidak ada kampanye yang sedang dijeda."));
    }

    if (action === "stop" || action === "hentikan") {
      const ok = stopCampaign();
      return m.reply(
        ok
          ? res.success("Menghentikan kampanye sponsor... ringkasan & berkas CSV akan dikirim sebentar lagi.")
          : res.warn("Tidak ada kampanye yang sedang berjalan.")
      );
    }

    if (action === "log" || action === "laporan" || action === "export") {
      await m.react("⏳").catch(() => { });
      try {
        await sendCampaignCsv(sock, m.from, "*♯ LAPORAN KAMPANYE SPONSOR (CSV)*", m);
        await m.react("✅").catch(() => { });
      } catch (err) {
        await m.react("❌").catch(() => { });
        return m.reply(res.error(`Gagal mengirim laporan CSV: ${err?.message || err}`));
      }
      return;
    }

    const cmp = getCampaignState();
    return m.reply(
      res.format(
        pfx,
        "spblast <aksi>",
        [
          "dryrun (simulasi tanpa kirim WA sungguhan)",
          "mulai (persiapan & minta konfirmasi kirim)",
          "konfirmasi (mulai pengiriman bertahap)",
          "batal (batalkan konfirmasi)",
          "pause (jeda sementara kampanye)",
          "resume (lanjutkan kampanye dijeda)",
          "stop (hentikan & kirim laporan CSV)",
          "log (unduh CSV laporan terakhir)",
        ],
        `Status saat ini: *${cmp.status.toUpperCase()}* (${cmp.completedJobs}/${cmp.totalJobs}).`,
        "Eksekusi & Kontrol Kampanye Sponsor"
      )
    );
  },
};

export default spblast;

import { res } from "../../src/response.js";
import {
  exportCampaignCsv,
  getCampaignState,
  pauseCampaign,
  resumeCampaign,
  startCampaign,
  stopCampaign,
} from "../../src/lib/sponsor/campaign.js";
import {
  getConfig,
  isSponsorAuthorized,
  loadAttachmentForSend,
} from "../../src/lib/sponsor/store.js";

const CONFIRM_TTL_MS = 60_000;
const pendingConfirmations = new Map(); // chatJid -> { expiresAt }

const denySponsor = (m) => m.reply(res.owner("Fitur sponsor khusus Owner atau Admin Sponsor terdaftar."));

function validateCampaignReady(cfg, sock, pfx, { dryRun = false } = {}) {
  if (!cfg.contacts.length) {
    return `Daftar kontak masih kosong. Tambah dulu lewat \`${pfx}spkontak <nomor>\` atau kirim berkas \`.csv\`.`;
  }
  if (!cfg.waMessage.trim()) {
    return `Pesan WhatsApp belum diisi. Set dulu pakai \`${pfx}sppesan <isi pesan>\`.`;
  }
  if (!dryRun && !sock?.user?.id) {
    return "Koneksi WhatsApp belum siap.";
  }
  if (cfg.attachment && !loadAttachmentForSend()) {
    return `Berkas lampiran tidak ditemukan di disk. Kirim ulang dengan \`${pfx}splampiran\` atau jalankan \`${pfx}splampiran hapus\`.`;
  }
  return null;
}

async function sendCampaignCsv(sock, chatJid, caption, quoted = null) {
  const cmp = getCampaignState();
  if (!cmp.entries.length && cmp.status === "idle") {
    await sock.sendMessage(chatJid, { text: res.empty("Belum ada riwayat log kampanye sponsor.") }, quoted ? { quoted } : undefined);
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
        } catch {}
      }
    },
  });
}

const spdryrun = {
  cmd: ["spdryrun", "dryrun", "simulasi"],
  category: "sponsor",
  desc: "Jalankan simulasi pengiriman kampanye sponsor tanpa mengirim pesan WA sungguhan",
  exec: async (m, { sock, handler }) => {
    if (!isSponsorAuthorized(m)) return denySponsor(m);

    const pfx = m.prefix ?? ".";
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
  },
};

const spmulai = {
  cmd: ["spmulai", "spkirim"],
  category: "sponsor",
  desc: "Mulai pengiriman kampanye sponsor bertahap (membutuhkan konfirmasi)",
  exec: async (m, { sock }) => {
    if (!isSponsorAuthorized(m)) return denySponsor(m);

    const pfx = m.prefix ?? ".";
    const cmp = getCampaignState();
    if (["running", "paused"].includes(cmp.status)) {
      return m.reply(res.warn(`Masih ada kampanye yang sedang berjalan. Gunakan \`${pfx}spstatus\`, \`${pfx}sppause\`, atau \`${pfx}spstop\`.`));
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
        `_Balas \`${pfx}spkonfirmasi\` dalam 60 detik untuk mulai mengirim, atau \`${pfx}spbatal\` untuk membatalkan._`,
      ].join("\n")
    );
  },
};

const spkonfirmasi = {
  cmd: ["spkonfirmasi", "spconfirm"],
  category: "sponsor",
  desc: "Konfirmasi dan jalankan pengiriman kampanye sponsor yang sedang menunggu",
  exec: async (m, { sock, handler }) => {
    if (!isSponsorAuthorized(m)) return denySponsor(m);

    const pfx = m.prefix ?? ".";
    const pending = pendingConfirmations.get(m.from);
    if (!pending || pending.expiresAt < Date.now()) {
      pendingConfirmations.delete(m.from);
      return m.reply(res.warn(`Tidak ada permintaan yang menunggu konfirmasi (atau sudah kedaluwarsa). Ketik \`${pfx}spmulai\` lagi.`));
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
            `> Pantau dengan \`${pfx}spstatus\`, jeda dengan \`${pfx}sppause\`, atau hentikan dengan \`${pfx}spstop\`.`
        )
      );
    } catch (err) {
      return m.reply(res.error(err?.message || "Gagal memulai kampanye."));
    }
  },
};

const spbatal = {
  cmd: ["spbatal", "spcancel"],
  category: "sponsor",
  desc: "Batalkan permintaan konfirmasi kampanye sponsor",
  exec: async (m) => {
    if (!isSponsorAuthorized(m)) return denySponsor(m);
    if (pendingConfirmations.delete(m.from)) {
      return m.reply(res.success("Permintaan pengiriman kampanye sponsor dibatalkan."));
    }
    return m.reply(res.warn("Tidak ada permintaan yang sedang menunggu konfirmasi."));
  },
};

const sppause = {
  cmd: ["sppause"],
  category: "sponsor",
  desc: "Jeda sementara kampanye sponsor yang sedang berjalan",
  exec: async (m) => {
    if (!isSponsorAuthorized(m)) return denySponsor(m);
    const pfx = m.prefix ?? ".";
    const ok = pauseCampaign();
    return m.reply(
      ok
        ? res.success(`Kampanye dijeda sementara. Ketik \`${pfx}spresume\` untuk melanjutkan atau \`${pfx}spstop\` untuk menghentikan.`)
        : res.warn("Tidak ada kampanye berjalan untuk dijeda.")
    );
  },
};

const spresume = {
  cmd: ["spresume", "splanjut"],
  category: "sponsor",
  desc: "Lanjutkan kampanye sponsor yang sedang dijeda",
  exec: async (m) => {
    if (!isSponsorAuthorized(m)) return denySponsor(m);
    const ok = resumeCampaign();
    return m.reply(ok ? res.success("Kampanye sponsor dilanjutkan!") : res.warn("Tidak ada kampanye yang sedang dijeda."));
  },
};

const spstop = {
  cmd: ["spstop", "sphentikan"],
  category: "sponsor",
  desc: "Hentikan kampanye sponsor yang sedang berjalan dan kirim laporan CSV",
  exec: async (m) => {
    if (!isSponsorAuthorized(m)) return denySponsor(m);
    const ok = stopCampaign();
    return m.reply(
      ok
        ? res.success("Menghentikan kampanye sponsor... ringkasan & berkas CSV akan dikirim sebentar lagi.")
        : res.warn("Tidak ada kampanye yang sedang berjalan.")
    );
  },
};

const splog = {
  cmd: ["splog", "splaporan", "spexport"],
  category: "sponsor",
  desc: "Unduh berkas CSV laporan hasil kampanye sponsor terakhir",
  exec: async (m, { sock }) => {
    if (!isSponsorAuthorized(m)) return denySponsor(m);
    await m.react("⏳").catch(() => {});
    try {
      await sendCampaignCsv(sock, m.from, "*♯ LAPORAN KAMPANYE SPONSOR (CSV)*", m);
      await m.react("✅").catch(() => {});
    } catch (err) {
      await m.react("❌").catch(() => {});
      return m.reply(res.error(`Gagal mengirim laporan CSV: ${err?.message || err}`));
    }
  },
};

export default [spdryrun, spmulai, spkonfirmasi, spbatal, sppause, spresume, spstop, splog];

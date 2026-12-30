import { res } from "../../src/response.js";
import { normJid, Tools } from "../../src/utils.js";
import { renderTemplate } from "../../src/lib/sponsor/contacts.js";
import { getCampaignState } from "../../src/lib/sponsor/campaign.js";
import {
  addAdminNumber,
  getConfig,
  getEnvAdminNumbers,
  isSponsorAuthorized,
  removeAdminNumber,
  saveConfig,
} from "../../src/lib/sponsor/store.js";
import { denySponsor, splitFirstToken } from "../../src/lib/sponsor/command.js";

// 1. .sponsor — Dashboard, Config, Preview, Delay, Batch & Admin
const SPONSOR_DIRECT_SUB = {
  spconfig: "config",
  sppreview: "preview",
  spdelay: "delay",
  spjeda: "delay",
  spbatch: "batch",
  spadmin: "admin",
};

const sponsor = {
  cmd: ["sponsor", "spstatus", "spconfig", "sppreview", "spdelay", "spjeda", "spbatch", "spadmin"],
  category: "sponsor",
  desc: "Dashboard status, config, preview pesan, jeda aman, batch, dan admin sponsor",
  exec: async (m, { sock, query, command }) => {
    if (!isSponsorAuthorized(m)) return denySponsor(m);

    const pfx = m.prefix ?? ".";
    const direct = SPONSOR_DIRECT_SUB[command];
    let sub = direct || "";
    let rest = (query || "").trim();

    if (!direct && rest) {
      const split = splitFirstToken(rest);
      sub = split.head;
      rest = split.rest;
    }

    const cfg = getConfig();
    const botNum = normJid(sock?.user?.id) || "-";

    if (!sub || sub === "status") {
      const cmp = getCampaignState();
      return m.reply(
        [
          "*♯ STATUS SPONSOR OUTREACH*",
          `> WhatsApp : ${sock?.user?.id ? `Terhubung (${botNum})` : "Belum terhubung"}`,
          `> Kontak WA : ${cfg.contacts.length} unik`,
          `> Pesan : ${cfg.waMessage ? `Terisi (${cfg.waMessage.length} karakter)` : "Belum diisi"}`,
          `> Lampiran : ${cfg.attachment ? `${cfg.attachment.fileName} (${Tools.formatSize(cfg.attachment.size)})` : "Tidak ada"}`,
          `> Jeda / Batch : ${cfg.delays.waDelayMinSec}–${cfg.delays.waDelayMaxSec} dtk / tiap ${cfg.delays.waBatchSize} (${cfg.delays.waBatchPauseSec} dtk)`,
          "",
          "*♯ KAMPANYE*",
          `> Status : ${cmp.status.toUpperCase()}${cmp.dryRun ? " (DRY-RUN)" : ""}`,
          `> Progres : ${cmp.completedJobs}/${cmp.totalJobs} (Sukses: ${cmp.successCount} • Gagal: ${cmp.failedCount})`,
          `> Info : ${cmp.currentAction}`,
          "",
          `_Opsi: \`${pfx}sponsor config\`, \`preview\`, \`delay <min> <max>\`, \`batch <jml> <dtk>\`, \`admin\`, \`help\`._`,
        ].join("\n")
      );
    }

    if (sub === "config" || sub === "setting" || sub === "settings") {
      const envAdmins = getEnvAdminNumbers();
      const waAdmins = cfg.adminNumbers || [];
      return m.reply(
        [
          "*♯ KONFIGURASI SPONSOR*",
          "",
          "*Jeda Aman*",
          `> Jeda WA : ${cfg.delays.waDelayMinSec}–${cfg.delays.waDelayMaxSec} detik`,
          `> Batch WA : tiap ${cfg.delays.waBatchSize} pesan istirahat ${cfg.delays.waBatchPauseSec} detik`,
          "",
          "*Pesan & Lampiran*",
          `> Pesan WA : ${cfg.waMessage ? `Terisi (${cfg.waMessage.length} karakter)` : "Belum diisi"}`,
          `> Lampiran : ${cfg.attachment ? `${cfg.attachment.fileName} (${Tools.formatSize(cfg.attachment.size)})` : "Tidak ada"}`,
          `> Total Kontak : ${cfg.contacts.length} unik`,
          "",
          "*Akses Admin Sponsor*",
          `> Nomor Bot : ${botNum}`,
          `> Admin (.env) : ${envAdmins.length ? envAdmins.join(", ") : "-"}`,
          `> Admin (WA) : ${waAdmins.length ? waAdmins.join(", ") : "-"}`,
        ].join("\n")
      );
    }

    if (sub === "preview") {
      const sample = cfg.contacts[0] || {
        nama: "Budi Santoso",
        perusahaan: "PT Maju Bersama",
        whatsapp: "6281234567890",
      };
      const isDummy = !cfg.contacts.length;
      const previewWa = renderTemplate(cfg.waMessage || "(Pesan WA belum diisi)", sample);
      const lines = [
        "*♯ PREVIEW PESAN SPONSOR*",
        `> Sampel : ${isDummy ? "Data contoh" : `Kontak #1 (${sample.nama || sample.perusahaan || sample.whatsapp})`}`,
        `> Lampiran : ${cfg.attachment ? `${cfg.attachment.fileName} (${Tools.formatSize(cfg.attachment.size)})` : "Tidak ada"}`,
        "",
        previewWa,
      ];
      if (!cfg.waMessage) lines.push("", `_Tip: Set pesan dulu dengan \`${pfx}spkonten pesan <isi pesan>\`._`);
      return m.reply(lines.join("\n"));
    }

    if (sub === "delay" || sub === "jeda") {
      if (!rest) {
        return m.reply(
          `*♯ PENGATURAN JEDA WA*\n` +
          `> Jeda acak : *${cfg.delays.waDelayMinSec}–${cfg.delays.waDelayMaxSec} detik*\n\n` +
          `_Tip: Ubah dengan \`${pfx}sponsor delay <min> <max>\` (contoh: \`${pfx}sponsor delay 12 25\`)._`
        );
      }
      const tokens = rest.split(/\s+/).filter((t) => !["wa", "whatsapp"].includes(t.toLowerCase()));
      const minSec = Math.floor(Number(tokens[0]));
      const maxSec = Math.floor(Number(tokens[1]));
      if (!minSec || !maxSec || minSec < 5 || maxSec < minSec) {
        return m.reply(
          res.format(
            pfx,
            "sponsor delay <min> <max>",
            "delay 12 25",
            "Jeda WA minimal 5 detik dan nilai `max` harus >= `min`.",
            "Atur Jeda Aman WhatsApp"
          )
        );
      }
      saveConfig((state) => {
        state.delays.waDelayMinSec = minSec;
        state.delays.waDelayMaxSec = maxSec;
        return state;
      });
      return m.reply(res.success(`Jeda aman WhatsApp diubah menjadi *${minSec}–${maxSec} detik*.`));
    }

    if (sub === "batch") {
      if (!rest) {
        return m.reply(
          `*♯ PENGATURAN BATCH WA*\n` +
          `> Setiap *${cfg.delays.waBatchSize} pesan WA*, istirahat *${cfg.delays.waBatchPauseSec} detik*.\n\n` +
          `_Tip: Ubah dengan \`${pfx}sponsor batch <jumlah> <istirahatDetik>\` (contoh: \`${pfx}sponsor batch 20 120\`)._`
        );
      }
      const [sizeRaw, pauseRaw] = rest.split(/\s+/);
      const size = Math.floor(Number(sizeRaw));
      const pauseSec = Math.floor(Number(pauseRaw));
      if (!size || size < 5 || !pauseSec || pauseSec < 30) {
        return m.reply(
          res.format(
            pfx,
            "sponsor batch <jumlah> <istirahatDetik>",
            "batch 20 120",
            "Batch minimal 5 pesan dan istirahat minimal 30 detik.",
            "Atur Cooldown Batch WhatsApp"
          )
        );
      }
      saveConfig((state) => {
        state.delays.waBatchSize = size;
        state.delays.waBatchPauseSec = pauseSec;
        return state;
      });
      return m.reply(res.success(`Batch WA diubah: tiap *${size} pesan*, istirahat *${pauseSec} detik*.`));
    }

    if (sub === "admin") {
      const { head: act, rest: targetRaw } = splitFirstToken(rest);
      if (!act) {
        const envAdmins = getEnvAdminNumbers();
        const waAdmins = cfg.adminNumbers || [];
        return m.reply(
          [
            "*♯ DAFTAR ADMIN SPONSOR*",
            `> Nomor Bot : ${botNum}`,
            `> Admin (.env) : ${envAdmins.length ? envAdmins.join(", ") : "-"}`,
            `> Admin (WA) : ${waAdmins.length ? waAdmins.join(", ") : "-"}`,
            "",
            `_Tip: Owner dapat mengubah dengan \`${pfx}sponsor admin tambah 628xxx\` atau \`${pfx}sponsor admin hapus 628xxx\`._`,
          ].join("\n")
        );
      }
      if (!m.isOwner) {
        return m.reply(res.owner("Menambah atau menghapus Admin Sponsor hanya dapat dilakukan oleh Owner bot."));
      }
      try {
        if (act === "tambah" || act === "add") {
          if (!targetRaw) {
            return m.reply(
              res.format(pfx, "sponsor admin tambah <nomor>", "admin tambah 6281234567890", "Gunakan format 628xxx atau 08xxx.", "Tambah Admin Sponsor")
            );
          }
          const phone = addAdminNumber(targetRaw);
          return m.reply(res.success(`Nomor *${phone}* ditambahkan sebagai Admin Sponsor.`));
        }
        if (act === "hapus" || act === "del" || act === "remove") {
          if (!targetRaw) {
            return m.reply(
              res.format(pfx, "sponsor admin hapus <nomor>", "admin hapus 6281234567890", "Hapus nomor dari daftar Admin Sponsor WA.", "Hapus Admin Sponsor")
            );
          }
          const out = removeAdminNumber(targetRaw);
          if (out.stillInEnv) {
            return m.reply(
              res.warn(
                `Nomor *${out.phone}* ${out.removed ? "dihapus dari config WA, tetapi " : ""}masih terdaftar di \`.env\` (\`SPONSOR_ADMIN_NUMBERS\` / \`ADMIN_NUMBERS\`).`
              )
            );
          }
          return m.reply(
            out.removed
              ? res.success(`Nomor *${out.phone}* dihapus dari daftar Admin Sponsor.`)
              : res.warn(`Nomor *${out.phone}* tidak ada di daftar Admin Sponsor WA.`)
          );
        }
      } catch (err) {
        return m.reply(res.error(err?.message || "Gagal memperbarui Admin Sponsor."));
      }
    }

    return m.reply(
      res.format(
        pfx,
        "sponsor [opsi]",
        [
          "(ringkasan status & progres)",
          "config (lihat semua pengaturan)",
          "preview (cek render pesan)",
          "delay 12 25 (jeda acak WA dalam detik)",
          "batch 20 120 (istirahat per batch)",
          "admin tambah 628xxx (kelola admin sponsor)",
        ],
        "Kelola kontak lewat `.spkontak`, pesan/lampiran lewat `.spkonten`, dan kirim kampanye lewat `.spblast`.",
        "Panel Kontrol Sponsor Outreach"
      )
    );
  },
};

export default sponsor;

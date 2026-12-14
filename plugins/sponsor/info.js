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
} from "../../src/lib/sponsor/store.js";

const denySponsor = (m) => m.reply(res.owner("Fitur sponsor khusus Owner atau Admin Sponsor terdaftar."));

const spstatus = {
  cmd: ["spstatus", "sponsor", "sponsorstatus"],
  category: "sponsor",
  desc: "Lihat ringkasan status bot, kontak, pesan, lampiran, dan progres kampanye sponsor",
  exec: async (m, { sock }) => {
    if (!isSponsorAuthorized(m)) return denySponsor(m);

    const pfx = m.prefix ?? ".";
    const cfg = getConfig();
    const cmp = getCampaignState();
    const botNum = normJid(sock?.user?.id) || "-";

    const lines = [
      "*♯ STATUS SPONSOR OUTREACH*",
      `> WhatsApp : ${sock?.user?.id ? `Terhubung (${botNum})` : "Belum terhubung"}`,
      `> Kontak WA : ${cfg.contacts.length} unik`,
      `> Pesan : ${cfg.waMessage ? `Terisi (${cfg.waMessage.length} karakter)` : "Belum diisi"}`,
      `> Lampiran : ${cfg.attachment ? `${cfg.attachment.fileName} (${Tools.formatSize(cfg.attachment.size)})` : "Tidak ada"}`,
      "",
      "*♯ KAMPANYE*",
      `> Status : ${cmp.status.toUpperCase()}${cmp.dryRun ? " (DRY-RUN)" : ""}`,
      `> Progres : ${cmp.completedJobs}/${cmp.totalJobs} (Sukses: ${cmp.successCount} • Gagal: ${cmp.failedCount})`,
      `> Info : ${cmp.currentAction}`,
      "",
      `_Tip: Ketik \`${pfx}menu sponsor\` untuk melihat semua perintah sponsor._`,
    ];

    return m.reply(lines.join("\n"));
  },
};

const spconfig = {
  cmd: ["spconfig", "sponsorconfig"],
  category: "sponsor",
  desc: "Lihat semua pengaturan jeda aman, pesan, lampiran, dan akses admin sponsor",
  exec: async (m, { sock }) => {
    if (!isSponsorAuthorized(m)) return denySponsor(m);

    const cfg = getConfig();
    const envAdmins = getEnvAdminNumbers();
    const waAdmins = cfg.adminNumbers || [];
    const botNum = normJid(sock?.user?.id) || "-";

    const lines = [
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
    ];

    return m.reply(lines.join("\n"));
  },
};

const sppreview = {
  cmd: ["sppreview", "preview"],
  category: "sponsor",
  desc: "Cek hasil render template pesan sponsor ({{sapaan}}, {{nama}}, {{perusahaan}})",
  exec: async (m) => {
    if (!isSponsorAuthorized(m)) return denySponsor(m);

    const pfx = m.prefix ?? ".";
    const cfg = getConfig();
    const sample = cfg.contacts[0] || {
      nama: "Budi Santoso",
      perusahaan: "PT Maju Bersama",
      whatsapp: "6281234567890",
    };
    const isDummy = !cfg.contacts.length;
    const previewWa = renderTemplate(cfg.waMessage || "(Pesan WA belum diisi)", sample);

    const lines = [
      `*♯ PREVIEW PESAN SPONSOR*`,
      `> Sampel : ${isDummy ? "Data contoh" : `Kontak #1 (${sample.nama || sample.perusahaan || sample.whatsapp})`}`,
      `> Lampiran : ${cfg.attachment ? `${cfg.attachment.fileName} (${Tools.formatSize(cfg.attachment.size)})` : "Tidak ada"}`,
      "",
      previewWa,
    ];

    if (!cfg.waMessage) {
      lines.push("", `_Tip: Set isi pesan dulu dengan \`${pfx}sppesan <isi pesan>\`._`);
    }

    return m.reply(lines.join("\n"));
  },
};

const spadmin = {
  cmd: ["spadmin"],
  category: "sponsor",
  desc: "Lihat atau kelola nomor admin tambahan untuk fitur sponsor",
  exec: async (m, { sock, args, command }) => {
    if (!isSponsorAuthorized(m)) return denySponsor(m);

    const pfx = m.prefix ?? ".";
    const sub = (args[0] || "").toLowerCase();
    const targetRaw = (args[1] || "").trim();

    if (!sub) {
      const envAdmins = getEnvAdminNumbers();
      const waAdmins = getConfig().adminNumbers || [];
      const botNum = normJid(sock?.user?.id) || "-";

      return m.reply(
        [
          "*♯ DAFTAR ADMIN SPONSOR*",
          `> Nomor Bot : ${botNum}`,
          `> Admin (.env) : ${envAdmins.length ? envAdmins.join(", ") : "-"}`,
          `> Admin (WA) : ${waAdmins.length ? waAdmins.join(", ") : "-"}`,
          "",
          `_Tip: Owner dapat mengubah daftar dengan \`${pfx}${command} tambah 628xxx\` atau \`${pfx}${command} hapus 628xxx\`._`,
        ].join("\n")
      );
    }

    if (!m.isOwner) {
      return m.reply(res.owner("Menambah atau menghapus Admin Sponsor hanya dapat dilakukan oleh Owner bot."));
    }

    try {
      if (sub === "tambah" || sub === "add") {
        if (!targetRaw) {
          return m.reply(
            res.format(
              pfx,
              `${command} tambah <nomor>`,
              "tambah 6281234567890",
              "Gunakan format nomor 628xxx atau 08xxx.",
              "Tambah Nomor Admin Sponsor"
            )
          );
        }
        const phone = addAdminNumber(targetRaw);
        return m.reply(res.success(`Nomor *${phone}* ditambahkan sebagai Admin Sponsor.`));
      }

      if (sub === "hapus" || sub === "del" || sub === "remove") {
        if (!targetRaw) {
          return m.reply(
            res.format(
              pfx,
              `${command} hapus <nomor>`,
              "hapus 6281234567890",
              "Menghapus nomor dari daftar Admin Sponsor di config WA.",
              "Hapus Nomor Admin Sponsor"
            )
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

      return m.reply(
        res.format(
          pfx,
          `${command} [tambah|hapus] <nomor>`,
          ["(lihat daftar admin)", "tambah 6281234567890 (tambah admin)", "hapus 6281234567890 (hapus admin)"],
          "Hanya Owner bot yang dapat menambah atau menghapus Admin Sponsor.",
          "Kelola Admin Sponsor"
        )
      );
    } catch (err) {
      return m.reply(res.error(err?.message || "Gagal memperbarui Admin Sponsor."));
    }
  },
};

export default [spstatus, spconfig, sppreview, spadmin];

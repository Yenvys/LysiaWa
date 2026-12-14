import { res } from "../../src/response.js";
import { getActiveSock } from "../../src/client.js";
import { getQuotedText, normJid, Tools } from "../../src/utils.js";
import { parseContactsInput, parseVcardContacts, renderTemplate } from "../../src/lib/sponsor/contacts.js";
import {
  exportCampaignCsv,
  getCampaignState,
  pauseCampaign,
  resumeCampaign,
  startCampaign,
  stopCampaign,
} from "../../src/lib/sponsor/campaign.js";
import {
  addAdminNumber,
  clearAttachmentFile,
  clearStoredContacts,
  getConfig,
  getEnvAdminNumbers,
  isSponsorAuthorized,
  loadAttachmentForSend,
  removeAdminNumber,
  removeStoredContact,
  saveAttachmentFile,
  saveConfig,
  setStoredContacts,
} from "../../src/lib/sponsor/store.js";

const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;
const MAX_CONTACTS_FILE_BYTES = 10 * 1024 * 1024;
const CONFIRM_TTL_MS = 60_000;

const pendingConfirmations = new Map(); // chatJid -> { expiresAt }

const denySponsor = (m) => m.reply(res.owner("Fitur sponsor khusus Owner atau Admin Sponsor terdaftar."));

function splitFirstToken(text = "") {
  const trimmed = String(text || "").trim();
  if (!trimmed) return { head: "", rest: "" };
  const idx = trimmed.search(/\s/);
  if (idx === -1) return { head: trimmed.toLowerCase(), rest: "" };
  return {
    head: trimmed.slice(0, idx).toLowerCase(),
    rest: trimmed.slice(idx).trim(),
  };
}

function extractMediaFromNode(node) {
  if (!node) return null;
  if (node.type === "documentMessage") {
    const doc = node.msg || node.message?.documentMessage || {};
    return {
      kind: "document",
      fileName: doc.fileName || "dokumen.pdf",
      mimetype: doc.mimetype || node.mimetype || "application/octet-stream",
      fileLength: Number(doc.fileLength || 0),
      download: () => node.download(),
    };
  }
  if (node.type === "imageMessage") {
    const img = node.msg || node.message?.imageMessage || {};
    const mime = img.mimetype || node.mimetype || "image/jpeg";
    const ext = mime.includes("png") ? "png" : mime.includes("webp") ? "webp" : "jpg";
    return {
      kind: "image",
      fileName: `lampiran.${ext}`,
      mimetype: mime,
      fileLength: Number(img.fileLength || 0),
      download: () => node.download(),
    };
  }
  return null;
}

const getMediaCandidate = (m) => extractMediaFromNode(m) || extractMediaFromNode(m.quoted);

function getQuotedVcards(m) {
  const q = m?.quoted;
  if (!q) return [];
  const vcards = [];
  const contactVcard = q.message?.contactMessage?.vcard || (q.type === "contactMessage" ? q.msg?.vcard : "");
  if (contactVcard) vcards.push(contactVcard);

  const list = q.message?.contactsArrayMessage?.contacts || (q.type === "contactsArrayMessage" ? q.msg?.contacts : null);
  if (Array.isArray(list)) {
    for (const c of list) {
      if (c?.vcard) vcards.push(c.vcard);
    }
  }
  return vcards;
}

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
  const getSock = () => getActiveSock() || handler?.sock || sock;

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
      const failedNotes = (finalState.entries || [])
        .filter((e) => e.status === "failed")
        .slice(0, 3)
        .map((e) => `> Gagal (${e.target}) : ${e.message}`);

      const summary = [
        `*♯ ${label} ${finalState.status === "stopped" ? "DIHENTIKAN" : "SELESAI"}*`,
        `> Selesai : ${finalState.completedJobs}/${finalState.totalJobs}`,
        `> Berhasil : ${finalState.successCount}`,
        `> Gagal : ${finalState.failedCount}`,
        `> Info : ${finalState.currentAction}`,
        ...failedNotes,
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

// 2. .spkontak — Kelola Kontak WA (teks, CSV/TXT, reply teks, reply vCard)
const spkontak = {
  cmd: ["spkontak", "kontak"],
  category: "sponsor",
  desc: "Tambah, ganti, lihat, atau hapus daftar kontak WA sponsor",
  exec: async (m, { query, command }) => {
    if (!isSponsorAuthorized(m)) return denySponsor(m);

    const pfx = m.prefix ?? ".";
    const arg = (query || "").trim();
    const lower = arg.toLowerCase();

    if (/^(hapus|clear|reset)(\s+|$)/i.test(arg)) {
      const rest = arg.replace(/^(hapus|clear|reset)\s*/i, "").trim();
      if (!rest || ["semua", "all"].includes(rest.toLowerCase())) {
        clearStoredContacts();
        return m.reply(res.success("Semua daftar kontak sponsor berhasil dikosongkan."));
      }
      const { removed, total } = removeStoredContact(rest);
      if (!removed) {
        return m.reply(
          res.warn(`Kontak \`${rest}\` tidak ditemukan. Cek nomor urut di \`${pfx}${command} lihat\` lalu ketik \`${pfx}${command} hapus <no urut>\`.`)
        );
      }
      const label = [removed.nama, removed.perusahaan, removed.whatsapp].filter(Boolean).join(" • ");
      return m.reply(res.success(`Kontak dihapus: ${label}\n> Sisa kontak tersimpan: *${total}*.`));
    }

    const media = getMediaCandidate(m);
    const quotedText = getQuotedText(m).trim();
    const quotedVcards = getQuotedVcards(m);

    if (lower === "lihat" || lower === "list" || (!arg && !media && !quotedText && !quotedVcards.length)) {
      const contacts = getConfig().contacts;
      if (!contacts.length) {
        return m.reply(
          res.format(
            pfx,
            `${command} <nomor / opsi>`,
            [
              "08123456789, 085611112222 (tambah banyak nomor)",
              "ganti 08123456789 (timpa seluruh daftar)",
              "lihat (preview kontak tersimpan)",
              "hapus 1 (hapus kontak #1 atau hapus semua)",
            ],
            "Bisa juga kirim berkas `.csv`/`.txt` dengan caption `.spkontak`, atau reply pesan daftar nomor / kartu kontak WA.",
            "Kelola Daftar Kontak Sponsor"
          )
        );
      }
      const sample = contacts.slice(0, 15).map((c, idx) => {
        const label = [c.nama, c.perusahaan].filter(Boolean).join(" — ") || "(Tanpa nama)";
        return `> ${idx + 1}. ${label}\n>    WA: \`${c.whatsapp}\``;
      });
      const more = contacts.length > 15 ? `\n\n_...dan ${contacts.length - 15} kontak lainnya._` : "";
      return m.reply(
        `*♯ KONTAK SPONSOR (${contacts.length} unik)*\n${sample.join("\n")}${more}\n\n_Tip: Gunakan \`${pfx}${command} hapus <no urut|semua>\` untuk menghapus kontak._`
      );
    }

    let append = true;
    let textPayload = arg;
    if (/^(ganti|replace|set)\b/i.test(arg)) {
      append = false;
      textPayload = arg.replace(/^(ganti|replace|set)\s*/i, "").trim();
    } else if (/^(tambah|add)\b/i.test(arg)) {
      append = true;
      textPayload = arg.replace(/^(tambah|add)\s*/i, "").trim();
    }

    try {
      let parsed = [];
      if (!textPayload && quotedVcards.length) {
        parsed = parseVcardContacts(quotedVcards);
      } else {
        let rawContactsText = textPayload;
        if (!rawContactsText) {
          if (media && media.kind === "document") {
            if (media.fileLength > MAX_CONTACTS_FILE_BYTES) {
              return m.reply(res.tooLarge("Berkas kontak terlalu besar (maksimal 10 MB)."));
            }
            await m.react("⏳").catch(() => {});
            const buf = await media.download();
            if (!buf?.length) {
              await m.react("❌").catch(() => {});
              return m.reply(res.error("Gagal mengunduh berkas kontak."));
            }
            rawContactsText = buf.toString("utf-8");
          } else {
            rawContactsText = quotedText;
          }
        }

        if (!rawContactsText.trim()) {
          return m.reply(
            res.warn(
              `Tidak ada data kontak ditemukan. Kirim berkas \`.csv\`/\`.txt\` dengan caption \`${pfx}${command}\`, reply pesan/kartu kontak, atau tempel daftar nomor langsung.`
            )
          );
        }

        parsed = parseContactsInput(rawContactsText);
      }

      if (!parsed.length) {
        await m.react("❌").catch(() => {});
        return m.reply(res.warn("Tidak ada nomor WhatsApp valid pada input tersebut. Cek kembali format nomornya."));
      }

      const saved = setStoredContacts(parsed, { append });
      await m.react("✅").catch(() => {});
      return m.reply(
        res.success(
          `${append ? "Kontak berhasil ditambahkan!" : "Daftar kontak berhasil diganti!"}\n` +
            `> Baru ditambahkan : ${saved.added} kontak (dari ${parsed.length} terbaca)\n` +
            `> Total tersimpan : *${saved.total} kontak WA*\n` +
            `> Cek daftar dengan \`${pfx}${command} lihat\` atau preview dengan \`${pfx}sponsor preview\`.`
        )
      );
    } catch (err) {
      await m.react("❌").catch(() => {});
      return m.reply(res.error(`Gagal memproses kontak: ${err?.message || err}`));
    }
  },
};

// 3. .spkonten — Atur Template Pesan & Lampiran Proposal
async function handleSaveAttachment(m, media) {
  if (media.fileLength > MAX_ATTACHMENT_BYTES) {
    return m.reply(res.tooLarge("Ukuran lampiran melebihi batas maksimal 25 MB."));
  }
  await m.react("⏳").catch(() => {});
  try {
    const buffer = await media.download();
    if (!buffer?.length) {
      await m.react("❌").catch(() => {});
      return m.reply(res.error("Gagal mengunduh berkas lampiran."));
    }
    if (buffer.length > MAX_ATTACHMENT_BYTES) {
      await m.react("❌").catch(() => {});
      return m.reply(res.tooLarge("Ukuran lampiran melebihi batas maksimal 25 MB."));
    }
    const saved = saveAttachmentFile({
      buffer,
      fileName: media.fileName,
      mimetype: media.mimetype,
    });
    await m.react("✅").catch(() => {});
    return m.reply(
      res.success(
        `Lampiran sponsor berhasil disimpan!\n` +
          `> Berkas : ${saved.fileName}\n` +
          `> Tipe : ${saved.mimetype}\n` +
          `> Ukuran : ${Tools.formatSize(saved.size)}`
      )
    );
  } catch (err) {
    await m.react("❌").catch(() => {});
    return m.reply(res.error(`Gagal menyimpan lampiran: ${err?.message || err}`));
  }
}

const spkonten = {
  cmd: ["spkonten", "sppesan", "splampiran", "lampiran", "proposal"],
  category: "sponsor",
  desc: "Atur template pesan WhatsApp dan lampiran PDF/gambar untuk kampanye sponsor",
  exec: async (m, { query, command }) => {
    if (!isSponsorAuthorized(m)) return denySponsor(m);

    const pfx = m.prefix ?? ".";
    const raw = (query || "").trim();
    const media = getMediaCandidate(m);
    const quotedText = getQuotedText(m).trim();

    let mode = "";
    let rest = raw;

    if (command === "sppesan") {
      mode = "pesan";
    } else if (["splampiran", "lampiran", "proposal"].includes(command)) {
      mode = "lampiran";
    } else if (raw) {
      const { head, rest: tail } = splitFirstToken(raw);
      if (["pesan", "msg", "teks"].includes(head)) {
        mode = "pesan";
        rest = tail;
      } else if (["lampiran", "attach", "attachment", "proposal", "file"].includes(head)) {
        mode = "lampiran";
        rest = tail;
      } else if (head === "lihat" || head === "view") {
        mode = "lihat";
      } else {
        mode = "pesan";
      }
    } else if (media) {
      mode = "lampiran";
    } else if (quotedText) {
      mode = "pesan";
    } else {
      mode = "lihat";
    }

    if (mode === "lampiran") {
      const lower = rest.toLowerCase();
      if (["hapus", "clear", "none"].includes(lower)) {
        clearAttachmentFile();
        return m.reply(res.success("Lampiran aktif sponsor telah dihapus."));
      }
      if (!media) {
        const cur = getConfig().attachment;
        if (!cur) {
          return m.reply(
            res.format(
              pfx,
              "spkonten lampiran [hapus]",
              ["lampiran (kirim/reply PDF atau gambar)", "lampiran hapus (lepas lampiran aktif)"],
              "Kirim PDF/dokumen/gambar dengan caption `.spkonten` atau reply media (maks. 25 MB).",
              "Atur Lampiran Proposal Sponsor"
            )
          );
        }
        return m.reply(
          `*♯ LAMPIRAN SPONSOR AKTIF*\n` +
            `> Berkas : ${cur.fileName}\n` +
            `> Tipe : ${cur.mimetype}\n` +
            `> Ukuran : ${Tools.formatSize(cur.size)}\n\n` +
            `_Tip: Ketik \`${pfx}spkonten lampiran hapus\` untuk melepas lampiran._`
        );
      }
      return handleSaveAttachment(m, media);
    }

    if (mode === "pesan") {
      if (["hapus", "clear", "reset"].includes(rest.toLowerCase()) && !quotedText) {
        saveConfig((cfg) => {
          cfg.waMessage = "";
          return cfg;
        });
        return m.reply(res.success("Template pesan sponsor berhasil dikosongkan."));
      }
      const nextText = rest || quotedText;
      if (!nextText) {
        const cur = getConfig().waMessage;
        if (!cur) {
          return m.reply(
            res.format(
              pfx,
              "spkonten pesan <teks>",
              "pesan Halo {{sapaan}}, kami ingin mengajukan proposal ke {{perusahaan}}.",
              "Bisa multi-baris atau reply pesan teks. Variabel: `{{sapaan}}`, `{{nama}}`, `{{perusahaan}}`, `{{whatsapp}}`.",
              "Atur Template Pesan Sponsor"
            )
          );
        }
        return m.reply(
          `*♯ PESAN SPONSOR SAAT INI*\n\n${cur}\n\n_Tip: Ubah dengan \`${pfx}spkonten pesan <teks baru>\` atau reply pesan teks._`
        );
      }
      saveConfig((cfg) => {
        cfg.waMessage = nextText;
        return cfg;
      });
      return m.reply(
        res.success(
          `Pesan WhatsApp sponsor berhasil disimpan (*${nextText.length} karakter*).\n> Ketik \`${pfx}sponsor preview\` untuk melihat hasil render.`
        )
      );
    }

    // mode === "lihat"
    const cfg = getConfig();
    if (!cfg.waMessage && !cfg.attachment) {
      return m.reply(
        res.format(
          pfx,
          "spkonten <pesan / lampiran>",
          [
            "pesan Halo {{sapaan}}, proposal untuk {{perusahaan}} (set teks pesan)",
            "lampiran (kirim/reply PDF atau gambar)",
            "lampiran hapus (lepas lampiran aktif)",
          ],
          "Bisa langsung kirim/reply PDF atau gambar dengan caption `.spkonten`, atau reply teks. Variabel: `{{sapaan}}`, `{{nama}}`, `{{perusahaan}}`, `{{whatsapp}}`.",
          "Kelola Pesan & Lampiran Sponsor"
        )
      );
    }

    return m.reply(
      [
        "*♯ KONTEN SPONSOR AKTIF*",
        `> Lampiran : ${cfg.attachment ? `${cfg.attachment.fileName} (${Tools.formatSize(cfg.attachment.size)})` : "Tidak ada"}`,
        `> Pesan : ${cfg.waMessage ? `${cfg.waMessage.length} karakter` : "Belum diisi"}`,
        ...(cfg.waMessage ? ["", cfg.waMessage] : []),
        "",
        `_Tip: Ubah pesan dengan \`${pfx}spkonten pesan <teks>\`, pasang file dengan kirim/reply media + \`${pfx}spkonten\`, atau \`${pfx}spkonten lampiran hapus\`._`,
      ].join("\n")
    );
  },
};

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
    const confirmKey = normJid(m.sender) || m.from;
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

      pendingConfirmations.set(confirmKey, { expiresAt: Date.now() + CONFIRM_TTL_MS });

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
      const pending = pendingConfirmations.get(confirmKey);
      if (!pending || pending.expiresAt < Date.now()) {
        pendingConfirmations.delete(confirmKey);
        return m.reply(res.warn(`Tidak ada permintaan yang menunggu konfirmasi (atau sudah kedaluwarsa). Ketik \`${pfx}spblast mulai\` lagi.`));
      }
      pendingConfirmations.delete(confirmKey);

      const cfg = getConfig();
      const errMsg = validateCampaignReady(cfg, sock, pfx, { dryRun: false });
      if (errMsg) return m.reply(res.warn(errMsg));

      try {
        const cmp = launchFromStore(m.from, { sock, handler, dryRun: false });
        return m.reply(
          res.success(
            `Pengiriman bertahap dimulai untuk *${cmp.totalJobs} kontak WA*!\n` +
              `> Pantau dengan \`${pfx}sponsor\`, jeda dengan \`${pfx}spblast pause\`, atau hentikan dengan \`${pfx}spblast stop\`.`
          )
        );
      } catch (err) {
        return m.reply(res.error(err?.message || "Gagal memulai kampanye."));
      }
    }

    if (action === "batal" || action === "cancel") {
      if (pendingConfirmations.delete(confirmKey)) {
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
      await m.react("⏳").catch(() => {});
      try {
        await sendCampaignCsv(sock, m.from, "*♯ LAPORAN KAMPANYE SPONSOR (CSV)*", m);
        await m.react("✅").catch(() => {});
      } catch (err) {
        await m.react("❌").catch(() => {});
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

export default [sponsor, spkontak, spkonten, spblast];

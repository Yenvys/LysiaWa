import { res } from "../../src/response.js";
import { getQuotedText, Tools } from "../../src/utils.js";
import { parseContactsInput, parseVcardContacts } from "../../src/lib/sponsor/contacts.js";
import {
  clearAttachmentFile,
  clearStoredContacts,
  getConfig,
  isSponsorAuthorized,
  removeStoredContact,
  saveAttachmentFile,
  saveConfig,
  setStoredContacts,
} from "../../src/lib/sponsor/store.js";

const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;
const MAX_CONTACTS_FILE_BYTES = 10 * 1024 * 1024;

const denySponsor = (m) => m.reply(res.owner("Fitur sponsor khusus Owner atau Admin Sponsor terdaftar."));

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

function getMediaCandidate(m) {
  return extractMediaFromNode(m) || extractMediaFromNode(m.quoted);
}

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

const spkontak = {
  cmd: ["spkontak", "kontak", "spcontacts"],
  category: "sponsor",
  desc: "Tambah, ganti, lihat, atau hapus daftar kontak WhatsApp untuk kampanye sponsor",
  exec: async (m, { query, command }) => {
    if (!isSponsorAuthorized(m)) return denySponsor(m);

    const pfx = m.prefix ?? ".";
    const arg = (query || "").trim();
    const lower = arg.toLowerCase();

    // Hapus kontak (semua atau per nomor urut / nomor WA)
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

    // Lihat daftar kontak (atau format penggunaan jika masih kosong)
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

    // Default: append (tambah). Gunakan `ganti` / `replace` / `set` untuk timpa semua.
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
            `> Cek daftar dengan \`${pfx}${command} lihat\` atau preview dengan \`${pfx}sppreview\`.`
        )
      );
    } catch (err) {
      await m.react("❌").catch(() => {});
      return m.reply(res.error(`Gagal memproses kontak: ${err?.message || err}`));
    }
  },
};

const sppesan = {
  cmd: ["sppesan", "spmsg"],
  category: "sponsor",
  desc: "Lihat atau atur template pesan WhatsApp untuk kampanye sponsor",
  exec: async (m, { query, command }) => {
    if (!isSponsorAuthorized(m)) return denySponsor(m);

    const pfx = m.prefix ?? ".";
    const nextText = (query || "").trim() || getQuotedText(m).trim();

    if (!nextText) {
      const cur = getConfig().waMessage;
      if (!cur) {
        return m.reply(
          res.format(
            pfx,
            `${command} <teks pesan>`,
            ["Halo {{sapaan}}, kami dari panitia ingin mengajukan proposal sponsorship ke {{perusahaan}}."],
            "Bisa multi-baris atau reply pesan teks. Variabel tersedia: `{{sapaan}}`, `{{nama}}`, `{{perusahaan}}`, `{{whatsapp}}`.",
            "Atur Template Pesan Sponsor"
          )
        );
      }
      return m.reply(
        `*♯ PESAN SPONSOR SAAT INI*\n\n${cur}\n\n_Tip: Ubah dengan \`${pfx}${command} <teks baru>\` atau reply pesan teks dengan \`${pfx}${command}\`._`
      );
    }

    saveConfig((cfg) => {
      cfg.waMessage = nextText;
      return cfg;
    });

    return m.reply(
      res.success(
        `Pesan WhatsApp sponsor berhasil disimpan (*${nextText.length} karakter*).\n> Ketik \`${pfx}sppreview\` untuk melihat hasil render.`
      )
    );
  },
};

const splampiran = {
  cmd: ["splampiran", "lampiran", "proposal", "spattach"],
  category: "sponsor",
  desc: "Pasang, lihat, atau hapus lampiran PDF/gambar untuk kampanye sponsor",
  exec: async (m, { query, command }) => {
    if (!isSponsorAuthorized(m)) return denySponsor(m);

    const pfx = m.prefix ?? ".";
    const lower = (query || "").trim().toLowerCase();

    if (["hapus", "clear", "none"].includes(lower)) {
      clearAttachmentFile();
      return m.reply(res.success("Lampiran aktif sponsor telah dihapus."));
    }

    const media = getMediaCandidate(m);
    if (!media) {
      const current = getConfig().attachment;
      if (!current) {
        return m.reply(
          res.format(
            pfx,
            `${command} [hapus]`,
            ["(kirim/reply PDF atau gambar)", "hapus (lepas lampiran aktif)"],
            "Kirim berkas PDF/dokumen/gambar dengan caption `.splampiran`, atau reply media dengan `.splampiran` (maks. 25 MB).",
            "Atur Lampiran Proposal Sponsor"
          )
        );
      }
      return m.reply(
        `*♯ LAMPIRAN SPONSOR AKTIF*\n` +
          `> Berkas : ${current.fileName}\n` +
          `> Tipe : ${current.mimetype}\n` +
          `> Ukuran : ${Tools.formatSize(current.size)}\n\n` +
          `_Tip: Ketik \`${pfx}${command} hapus\` untuk melepas lampiran._`
      );
    }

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
  },
};

const spdelay = {
  cmd: ["spdelay", "spjeda"],
  category: "sponsor",
  desc: "Lihat atau atur jeda acak antar pesan WhatsApp sponsor (detik)",
  exec: async (m, { query, command }) => {
    if (!isSponsorAuthorized(m)) return denySponsor(m);

    const pfx = m.prefix ?? ".";
    const arg = (query || "").trim();

    if (!arg) {
      const d = getConfig().delays;
      return m.reply(
        `*♯ PENGATURAN JEDA WA*\n` +
          `> Jeda acak : *${d.waDelayMinSec}–${d.waDelayMaxSec} detik*\n\n` +
          `_Tip: Ubah dengan \`${pfx}${command} <min> <max>\` (contoh: \`${pfx}${command} 12 25\`)._`
      );
    }

    const tokens = arg.split(/\s+/).filter((t) => !["wa", "whatsapp"].includes(t.toLowerCase()));
    const minSec = Math.floor(Number(tokens[0]));
    const maxSec = Math.floor(Number(tokens[1]));
    if (!minSec || !maxSec || minSec < 5 || maxSec < minSec) {
      return m.reply(
        res.format(
          pfx,
          `${command} <min> <max>`,
          "12 25",
          "Jeda WA minimal 5 detik dan nilai `max` harus lebih besar atau sama dengan `min`.",
          "Atur Jeda Aman WhatsApp"
        )
      );
    }

    saveConfig((cfg) => {
      cfg.delays.waDelayMinSec = minSec;
      cfg.delays.waDelayMaxSec = maxSec;
      return cfg;
    });

    return m.reply(res.success(`Jeda aman WhatsApp diubah menjadi *${minSec}–${maxSec} detik*.`));
  },
};

const spbatch = {
  cmd: ["spbatch"],
  category: "sponsor",
  desc: "Lihat atau atur cooldown istirahat per batch pengiriman WA sponsor",
  exec: async (m, { query, command }) => {
    if (!isSponsorAuthorized(m)) return denySponsor(m);

    const pfx = m.prefix ?? ".";
    const arg = (query || "").trim();

    if (!arg) {
      const d = getConfig().delays;
      return m.reply(
        `*♯ PENGATURAN BATCH WA*\n` +
          `> Setiap *${d.waBatchSize} pesan WA*, istirahat *${d.waBatchPauseSec} detik*.\n\n` +
          `_Tip: Ubah dengan \`${pfx}${command} <jumlah> <istirahatDetik>\` (contoh: \`${pfx}${command} 20 120\`)._`
      );
    }

    const [sizeRaw, pauseRaw] = arg.split(/\s+/);
    const size = Math.floor(Number(sizeRaw));
    const pauseSec = Math.floor(Number(pauseRaw));
    if (!size || size < 5 || !pauseSec || pauseSec < 30) {
      return m.reply(
        res.format(
          pfx,
          `${command} <jumlah> <istirahatDetik>`,
          "20 120",
          "Batch minimal 5 pesan dan waktu istirahat minimal 30 detik.",
          "Atur Cooldown Batch WhatsApp"
        )
      );
    }

    saveConfig((cfg) => {
      cfg.delays.waBatchSize = size;
      cfg.delays.waBatchPauseSec = pauseSec;
      return cfg;
    });

    return m.reply(res.success(`Batch WA diubah: tiap *${size} pesan*, istirahat *${pauseSec} detik*.`));
  },
};

export default [spkontak, sppesan, splampiran, spdelay, spbatch];

import { res } from "../../src/response.js";
import { getQuotedText } from "../../src/utils.js";
import { parseContactsInput, parseVcardContacts } from "../../src/lib/sponsor/contacts.js";
import {
  clearStoredContacts,
  getConfig,
  isSponsorAuthorized,
  removeStoredContact,
  setStoredContacts,
} from "../../src/lib/sponsor/store.js";
import { denySponsor, getMediaCandidate } from "../../src/lib/sponsor/command.js";

const MAX_CONTACTS_FILE_BYTES = 10 * 1024 * 1024;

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
            await m.react("⏳").catch(() => { });
            const buf = await media.download();
            if (!buf?.length) {
              await m.react("❌").catch(() => { });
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
        await m.react("❌").catch(() => { });
        return m.reply(res.warn("Tidak ada nomor WhatsApp valid pada input tersebut. Cek kembali format nomornya."));
      }

      const saved = setStoredContacts(parsed, { append });
      await m.react("✅").catch(() => { });
      return m.reply(
        res.success(
          `${append ? "Kontak berhasil ditambahkan!" : "Daftar kontak berhasil diganti!"}\n` +
          `> Baru ditambahkan : ${saved.added} kontak (dari ${parsed.length} terbaca)\n` +
          `> Total tersimpan : *${saved.total} kontak WA*\n` +
          `> Cek daftar dengan \`${pfx}${command} lihat\` atau preview dengan \`${pfx}sponsor preview\`.`
        )
      );
    } catch (err) {
      await m.react("❌").catch(() => { });
      return m.reply(res.error(`Gagal memproses kontak: ${err?.message || err}`));
    }
  },
};

export default spkontak;

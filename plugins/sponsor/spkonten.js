import { res } from "../../src/response.js";
import { getQuotedText, Tools } from "../../src/utils.js";
import {
  clearAttachmentFile,
  getConfig,
  isSponsorAuthorized,
  saveAttachmentFile,
  saveConfig,
} from "../../src/lib/sponsor/store.js";
import { denySponsor, splitFirstToken, getMediaCandidate } from "../../src/lib/sponsor/command.js";

const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;

// 3. .spkonten — Atur Template Pesan & Lampiran Proposal
async function handleSaveAttachment(m, media) {
  if (media.fileLength > MAX_ATTACHMENT_BYTES) {
    return m.reply(res.tooLarge("Ukuran lampiran melebihi batas maksimal 25 MB."));
  }
  await m.react("⏳").catch(() => { });
  try {
    const buffer = await media.download();
    if (!buffer?.length) {
      await m.react("❌").catch(() => { });
      return m.reply(res.error("Gagal mengunduh berkas lampiran."));
    }
    if (buffer.length > MAX_ATTACHMENT_BYTES) {
      await m.react("❌").catch(() => { });
      return m.reply(res.tooLarge("Ukuran lampiran melebihi batas maksimal 25 MB."));
    }
    const saved = saveAttachmentFile({
      buffer,
      fileName: media.fileName,
      mimetype: media.mimetype,
    });
    await m.react("✅").catch(() => { });
    return m.reply(
      res.success(
        `Lampiran sponsor berhasil disimpan!\n` +
        `> Berkas : ${saved.fileName}\n` +
        `> Tipe : ${saved.mimetype}\n` +
        `> Ukuran : ${Tools.formatSize(saved.size)}`
      )
    );
  } catch (err) {
    await m.react("❌").catch(() => { });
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

export default spkonten;

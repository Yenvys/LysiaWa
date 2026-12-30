import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import mime from "mime-types";
import { getMedia } from "../../src/helper.js";
import { res } from "../../src/response.js";
import { deleteNote, getNote, listNotes, saveNote } from "../../src/database.js";
import { getQuotedText } from "../../src/utils.js";
import DATA_PATHS from "../../src/paths.js";
import { canManage } from "../../src/utils.js";

const NOTES_MEDIA_DIR = DATA_PATHS.notesMediaDir;

function removeMediaFile(filePath) {
  if (!filePath) return;
  try {
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch {}
}

function sendSavedNoteMediaType(mimeType = "") {
  if (mimeType.startsWith("image/")) return "image";
  if (mimeType.startsWith("video/")) return "video";
  if (mimeType.startsWith("audio/")) return "audio";
  return "document";
}

const note = {
  cmd: ["note", "notes", "catatan", "simpan"],
  category: "tools",
  desc: "Vault catatan cepat pribadi & grup (simpan teks, link, foto, atau dokumen)",
  exec: async (m, { sock, args, query, command }) => {
    const sub = (args[0] || "").toLowerCase();
    const raw = (query || args.join(" ") || "").trim();

    if (!raw || sub === "list" || sub === "daftar") {
      const rows = listNotes(m.from);
      if (!rows.length) {
        return m.reply(
          res.empty(
            `Belum ada catatan tersimpan di chat ini.\n` +
              `Simpan pakai: *${m.prefix}${command} save <nama> <isi>* (atau reply foto/teks).`
          )
        );
      }

      const lines = rows.map((r) => {
        const badge = r.media_path ? "📎 " : "📝 ";
        const preview = r.content ? ` — ${r.content.replace(/\s+/g, " ").slice(0, 45)}` : "";
        return `• ${badge}*${r.name}*${preview}`;
      });
      return m.reply(
        `*DAFTAR CATATAN (${rows.length})*\n\n${lines.join("\n")}\n\n` +
          `_Buka: ${m.prefix}${command} <nama> | Hapus: ${m.prefix}${command} del <nama>_`
      );
    }

    if (sub === "del" || sub === "hapus" || sub === "delete") {
      const targetName = args.slice(1).join(" ").trim();
      if (!targetName) return m.reply(res.format(m.prefix, `${command} del <nama>`, "rek"));

      const existing = getNote(m.from, targetName);
      if (!existing) return m.reply(res.empty(`Catatan *"${targetName}"* tidak ditemukan.`));
      if (!canManage(m, existing.created_by)) return m.reply(res.warn("Hanya pembuat catatan, admin, atau owner yang bisa menghapusnya."));

      removeMediaFile(existing.media_path);
      deleteNote(m.from, targetName);
      await m.react("🗑️");
      return m.reply(res.success(`Catatan *${existing.name}* berhasil dihapus.`));
    }

    // Mode Save: `.note save <nama> <isi>`, `.note add ...`, `.note set ...`, atau `.note <nama> | <isi>`
    const pipeMatch = raw.match(/^([^\s|]+)\s*\|\s*([\s\S]+)$/);
    const isSaveSub = ["save", "add", "set", "simpan"].includes(sub);

    if (isSaveSub || pipeMatch) {
      let noteName = "";
      let noteText = "";

      if (isSaveSub) {
        noteName = (args[1] || "").trim();
        noteText = args.slice(2).join(" ").trim();
      } else {
        noteName = pipeMatch[1].trim();
        noteText = pipeMatch[2].trim();
      }

      if (!noteName) {
        return m.reply(
          res.format(
            m.prefix,
            `${command} save <nama> <isi>`,
            ["rek BCA 1234567890 a/n Kamu", "qris (sambil reply gambar QRIS)"],
            "Nama catatan 1 kata (tanpa spasi)."
          )
        );
      }

      const old = getNote(m.from, noteName);
      if (old && !canManage(m, old.created_by)) {
        return m.reply(res.warn(`Catatan *${old.name}* sudah ada. Hanya pembuatnya, admin, atau owner yang bisa menimpanya.`));
      }

      const q = m.quoted || m;
      const qMime = (q.msg || q).mimetype || q.mimetype || "";
      const hasMedia = /image|video|audio|application|document/i.test(qMime);
      if (!noteText) noteText = getQuotedText(m);

      let mediaPath = "";
      let mediaMime = "";

      if (hasMedia) {
        const { mime: fetchedMime, buffer } = await getMedia(m);
        if (buffer?.length) {
          fs.mkdirSync(NOTES_MEDIA_DIR, { recursive: true });
          const cleanMime = (fetchedMime || qMime).split(";")[0] || "application/octet-stream";
          const ext = mime.extension(cleanMime) || "bin";
          const fileName = `${Date.now()}_${crypto.randomBytes(4).toString("hex")}.${ext}`;
          mediaPath = path.join(NOTES_MEDIA_DIR, fileName);
          mediaMime = cleanMime;
          fs.writeFileSync(mediaPath, buffer);
        }
      }

      if (!noteText && !mediaPath) {
        return m.reply(res.warn("Isi teks atau reply pesan/media yang ingin disimpan!"));
      }

      if (old?.media_path) removeMediaFile(old.media_path);

      saveNote({
        scopeJid: m.from,
        name: noteName,
        content: noteText || "",
        mediaPath,
        mediaMime,
        createdBy: m.sender,
      });

      await m.react("📌");
      return m.reply(
        res.success(
          `Catatan *${noteName.toLowerCase()}* tersimpan!\n` +
            `Panggil kapan aja pakai: \`${m.prefix}${command} ${noteName.toLowerCase()}\``
        )
      );
    }

    // Mode Get: `.note <nama>` atau `.note get <nama>`
    const lookupName = sub === "get" ? args.slice(1).join(" ").trim() : raw;
    const found = getNote(m.from, lookupName);
    if (!found) {
      return m.reply(
        res.empty(
          `Catatan *"${lookupName}"* belum ada.\n` +
            `Simpan baru pakai: *${m.prefix}${command} save ${lookupName.split(/\s+/)[0]} <isi>*`
        )
      );
    }

    if (found.media_path && fs.existsSync(found.media_path)) {
      const buf = fs.readFileSync(found.media_path);
      const mediaType = sendSavedNoteMediaType(found.media_mime);
      const payload =
        mediaType === "document"
          ? { document: buf, mimetype: found.media_mime || "application/octet-stream", fileName: `${found.name}${path.extname(found.media_path)}`, caption: found.content || undefined }
          : mediaType === "audio"
            ? { audio: buf, mimetype: found.media_mime || "audio/mpeg", ptt: found.media_mime?.includes("ogg") }
            : { [mediaType]: buf, caption: found.content || undefined };

      return sock.sendMessage(m.from, payload, { quoted: m });
    }

    return m.reply(found.content || "_Catatan kosong._");
  },
};

export default note;

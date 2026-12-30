import { res } from "../../response.js";

export const denySponsor = (m) => m.reply(res.owner("Fitur sponsor khusus Owner atau Admin Sponsor terdaftar."));

export function splitFirstToken(text = "") {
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

export const getMediaCandidate = (m) => extractMediaFromNode(m) || extractMediaFromNode(m.quoted);

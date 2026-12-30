import { getInputText } from "../utils.js";

export const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

export const EXT_MIME_MAP = {
  zip: "application/zip",
  rar: "application/x-rar-compressed",
  "7z": "application/x-7z-compressed",
  tar: "application/x-tar",
  gz: "application/gzip",
  pdf: "application/pdf",
  apk: "application/vnd.android.package-archive",
  mp4: "video/mp4",
  mp3: "audio/mpeg",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  txt: "text/plain",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};

export function extractUrl(m, { query, text }, preferredPattern) {
  const rawInput = getInputText(m, { query, text });
  if (!rawInput) return "";
  if (preferredPattern) {
    const pref = rawInput.match(preferredPattern);
    if (pref) return pref[0];
  }
  const generic = rawInput.match(/https?:\/\/[^\s]+/i);
  return generic ? generic[0] : rawInput;
}

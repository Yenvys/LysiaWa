import { createChatAccessPlugin } from "../../src/lib/moderation.js";

export const openPlugin = createChatAccessPlugin(
  "not_announcement",
  ["open", "buka"],
  "🔓",
  "Membuka grup agar semua peserta dapat mengirim pesan",
  "Obrolan grup dibuka. Semua peserta sekarang dapat mengirim pesan.",
  "Gagal membuka grup"
);

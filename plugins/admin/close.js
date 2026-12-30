import { createChatAccessPlugin } from "../../src/lib/moderation.js";

export const closePlugin = createChatAccessPlugin(
  "announcement",
  ["close", "tutup"],
  "🔒",
  "Menutup grup agar hanya admin yang dapat mengirim pesan",
  "Obrolan grup ditutup. Hanya admin yang dapat mengirim pesan.",
  "Gagal menutup grup"
);

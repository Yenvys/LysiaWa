import { createTogglePlugin } from "../../src/lib/toggle.js";

export const autoreadPlugin = createTogglePlugin({
  feature: "autoread",
  cmd: ["autoread", "aread"],
  label: "baca otomatis (*Auto Read*)",
  statusLabel: "baca otomatis",
  desc: "Membaca pesan masuk secara otomatis (Auto Read)",
  formatDesc: "Menandai pesan masuk sebagai telah dibaca secara otomatis",
});

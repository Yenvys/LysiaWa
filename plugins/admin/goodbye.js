import { createGreetingPlugin } from "../../src/lib/greeting.js";

const goodbyePlugin = createGreetingPlugin({
  key: "goodbye",
  cmd: ["goodbye", "leave"],
  desc: "Mengatur notifikasi pesan perpisahan member keluar di grup",
  title: "Pengaturan Notifikasi Goodbye Grup",
  defaultExample: "Sampai jumpa @pushname dari @gcname!",
  variablesHint: "@pushname, @gcname",
});

export default goodbyePlugin;

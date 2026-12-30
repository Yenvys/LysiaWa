import { createGreetingPlugin } from "../../src/lib/greeting.js";

const welcomePlugin = createGreetingPlugin({
  key: "welcome",
  cmd: ["welcome"],
  desc: "Mengatur notifikasi pesan sambutan member baru di grup",
  title: "Pengaturan Notifikasi Welcome Grup",
  defaultExample: "Selamat Datang @pushname di grup @gcname!",
  variablesHint: "@pushname, @gcname, @desc",
});

export default welcomePlugin;

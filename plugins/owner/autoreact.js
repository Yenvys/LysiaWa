import { createTogglePlugin } from "../../src/lib/toggle.js";

export const autoreactPlugin = createTogglePlugin({
  feature: "autoreact",
  cmd: ["autoreact", "areact"],
  label: "reaksi otomatis (*Auto React*)",
  statusLabel: "reaksi otomatis",
  desc: "Memberikan reaksi emoji secara otomatis pada pesan masuk (Auto React)",
  formatDesc: "Memberikan reaksi emoji secara otomatis pada pesan yang masuk",
});

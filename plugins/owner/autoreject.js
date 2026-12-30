import { createTogglePlugin } from "../../src/lib/toggle.js";

export const autorejectPlugin = createTogglePlugin({
  feature: "autoreject",
  cmd: ["autoreject", "reject"],
  label: "tolak panggilan otomatis (*Auto Reject*)",
  statusLabel: "tolak panggilan",
  desc: "Menolak panggilan suara / video masuk secara otomatis (Auto Reject)",
  formatDesc: "Menolak panggilan suara / video masuk secara otomatis",
});

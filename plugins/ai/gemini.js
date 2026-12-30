import { webChatPlugin } from "../../src/lib/webChat.js";
import { askGemini, geminiSessions } from "../../src/scrape/gemini.js";

export default webChatPlugin({
  name: "Gemini",
  cmd: ["gemini", "g", "gm", "gmn"],
  desc: "Ngobrol dengan Gemini tanpa API key, bisa baca foto dan file",
  ask: askGemini,
  sessions: geminiSessions,
  mediaExample: "rangkum ini (reply pesan, foto, PDF, video, atau voice note)",
  notes: [
    "File terakhir ikut diingat, maksimal 20 MB.",
    "Pertanyaan, pesan yang di-reply, dan file-nya dikirim ke Google, jangan untuk hal rahasia.",
  ],
});

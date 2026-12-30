import { webChatPlugin } from "../../src/lib/webChat.js";
import { askChatGpt, chatGptSessions } from "../../src/scrape/chatgpt.js";

export default webChatPlugin({
  name: "ChatGPT",
  cmd: ["gpt", "chatgpt"],
  desc: "Ngobrol dengan ChatGPT tanpa login, bisa baca foto dan cari di web",
  ask: askChatGpt,
  sessions: chatGptSessions,
  canSearch: true,
  mediaExample: "ini gambar apa? (kirim atau reply foto)",
  notes: [
    "Foto maksimal 20 MB, jenis file lain belum bisa.",
    "Pertanyaan, pesan yang di-reply, dan fotonya dikirim ke OpenAI, jangan untuk hal rahasia.",
  ],
});

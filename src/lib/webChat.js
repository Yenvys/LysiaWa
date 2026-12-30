// Bagian yang sama untuk ngobrol lewat halaman web Gemini (.gemini) dan ChatGPT (.gpt).
import mimeTypes from "mime-types";
import { res } from "../response.js";
import { formatToWhatsApp, getQuotedText } from "../utils.js";

const SESSION_TTL = 60 * 60 * 1000;
const MAX_SESSIONS = 256;

const BASE_INSTRUCTION =
  "Jawabanmu dibaca di chat WhatsApp. Pakai bahasa yang dipakai penanya. " +
  "Jawab ringkas, kecuali diminta panjang. Jangan pakai tabel, heading, LaTeX, atau gambar.";

export const RESTARTED_NOTE = "\n\n> Obrolan sebelumnya sudah tidak bisa dilanjutkan, jadi ini dimulai dari awal";

export const fullInstruction = (instruction) =>
  instruction ? `${BASE_INSTRUCTION}\n\nInstruksi dari penanya:\n${instruction}` : BASE_INSTRUCTION;

export function chatSessions() {
  const sessions = new Map();
  const save = (key, session) => {
    sessions.delete(key); // dipasang ulang di urutan akhir, jadi yang pertama selalu yang terlama
    if (sessions.size >= MAX_SESSIONS) sessions.delete(sessions.keys().next().value);
    sessions.set(key, { ...session, usedAt: Date.now() });
  };
  return {
    save,
    load: (key) => {
      const session = sessions.get(key);
      return session && Date.now() - session.usedAt < SESSION_TTL ? { ...session } : { instruction: "" };
    },
    reset: (key, instruction = "") => save(key, { instruction }),
  };
}

// Yang belum ditangani formatToWhatsApp: *miring*, poin berbintang, tanda [cite: 1], dan widget yang hanya tampil di web.
export function markdownToWhatsApp(markdown) {
  const codes = [];
  const text = markdown
    .replace(/```[\s\S]*?(?:```|$)|`[^`\n]+`/g, (code) => `\u0000${codes.push(code) - 1}\u0000`)
    .replace(/^[ \t]*http:\/\/googleusercontent\.com\/.*$/gm, "")
    .replace(/\[cite[^\]\n]*\]/g, "")
    .replace(/\*\*\*([^*\n]+)\*\*\*/g, "**_$1_**")
    .replace(/(?<![\w*])\*(?![\s*])([^*\n]*[^*\s])\*(?![\w*])/g, "_$1_")
    .replace(/^([ \t]*)\*[ \t]+/gm, "$1- ");
  return formatToWhatsApp(text).replace(/\u0000(\d+)\u0000/g, (_, i) => codes[i].replace(/^```[^\n`]*/, "```"));
}

/** ask(key, question, { media, search }) mengembalikan teks jawaban. canSearch menyalakan opsi -s. */
export function webChatPlugin({ name, cmd, desc, ask, sessions, canSearch = false, mediaExample, notes }) {
  const usage = (m, command) =>
    m.reply(
      res.format(
        m.prefix,
        `${command} <pertanyaan>`,
        [
          "kenapa langit warnanya biru?",
          mediaExample,
          ...(canSearch ? ["-s harga emas hari ini (cari di web dulu)"] : []),
          "-i jawab kayak bajak laut | siapa kamu?",
          "reset (mulai dari awal)",
        ],
        [
          "Obrolan tiap orang di tiap chat diingat sampai 1 jam setelah pesan terakhir.",
          "Opsi -i memasang instruksi yang dipakai terus sampai reset, sekaligus memulai obrolan baru.",
          ...notes,
        ].join("\n"),
        `Tanya ${name}`
      )
    );

  return {
    cmd,
    category: "ai",
    desc,
    exec: async (m, { command }) => {
      const key = `${m.from}:${m.sender}`;
      let question = (m.query || "").trim();

      if (question.toLowerCase() === "reset") {
        sessions.reset(key);
        return m.reply(res.success(`Obrolan ${name} dimulai dari awal.`));
      }

      const source = [m, m.quoted].find((q) => q?.mimetype);

      const option = question.match(/^-i(?:\s+([\s\S]*))?$/);
      if (option) {
        const [instruction, ...asked] = (option[1] ?? "").split("|");
        if (!instruction.trim()) return usage(m, command);
        sessions.reset(key, instruction.trim());
        question = asked.join("|").trim();
        if (!question && !source) return m.reply(res.success("Instruksi dipasang dan obrolan dimulai dari awal."));
      }

      const search = canSearch && /^-s(?:\s|$)/.test(question);
      if (search) question = question.slice(2).trim();

      if (!question && source) question = "Jelaskan isi kiriman ini.";
      const quoted = getQuotedText(m).trim();
      if (quoted) question = question ? `Pesan yang gw balas:\n"""\n${quoted}\n"""\n\n${question}` : quoted;
      if (!question) return usage(m, command);

      await m.react("⏳").catch(() => {});
      try {
        let media = null;
        if (source) {
          const buffer = await source.download();
          if (!buffer?.length) throw new Error("Gagal mengunduh lampiran dari WhatsApp.");
          const fileName = source.msg?.fileName || `file.${mimeTypes.extension(source.mimetype) || "bin"}`;
          media = { buffer, mime: source.mimetype.split(";")[0].trim(), fileName };
        }
        const answer = await ask(key, question, { media, search });
        await m.reply(`♯ *${name.toUpperCase()}*\n\n${answer}`);
        await m.react("✅").catch(() => {});
      } catch (err) {
        console.error(`[${name.toUpperCase()}_ERR]`, err);
        await m.react("❌").catch(() => {});
        await m.reply(res.error(err.message));
      }
    },
  };
}

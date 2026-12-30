// Ngobrol dengan Gemini lewat endpoint halaman webnya, tanpa akun atau API key.
// Dipindahkan dari CelRust (crates/cel-wa/src/gemini.rs), asalnya scraper "InduminaGemini". Credit: Indumina
import { chatSessions, fullInstruction, markdownToWhatsApp, RESTARTED_NOTE } from "../lib/webChat.js";

const COOKIE_URL =
  "https://gemini.google.com/_/BardChatUi/data/batchexecute?rpcids=maGuAc&source-path=%2F&bl=boq_assistant-bard-web-server_20250814.06_p1&f.sid=-7816331052118000090&hl=en-US&_reqid=173780&rt=c";
const COOKIE_CALL = '[[["maGuAc","[0]",null,"generic"]]]';
const CHAT_URL =
  "https://gemini.google.com/_/BardChatUi/data/assistant.lamda.BardFrontendService/StreamGenerate?bl=boq_assistant-bard-web-server_20250729.06_p0&f.sid=4206607810970164620&hl=en-US&_reqid=2813378&rt=c";
const CHAT_HEADERS = {
  "x-goog-ext-525001261-jspb": '[1,null,null,null,"9ec249fc9ad08861",null,null,null,[4]]',
  "Accept-Language": "en-US,en;q=0.9",
};
const UPLOAD_URL = "https://content-push.googleapis.com/upload";
const UPLOAD_HEADERS = { "Push-ID": "feeds/mcudyrk2a4khkz" };
const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36";
const MAX_FILE_BYTES = 20 * 1024 * 1024;

// Isi sesi selain instruction:
// resume: id obrolan, jawaban terakhir, dan draf terpilih; kosong berarti obrolan baru.
// files: berkas terakhir. Gemini tidak bisa membukanya lagi sendiri, jadi ikut di setiap pertanyaan.
export const geminiSessions = chatSessions();

/** media: { buffer, mime, fileName }, opsional. */
export async function askGemini(key, question, { media } = {}) {
  let session = geminiSessions.load(key);
  if (media) session.files = await upload(media);
  let response = await send(session, question);
  let answer = readAnswer(response.body);
  let note = "";
  if (!answer && session.resume) {
    // Google membuang obrolan lama lalu menolak melanjutkannya. Berkas lama bisa jadi penyebabnya, jadi hanya yang baru yang ikut.
    session = { instruction: session.instruction, files: media && session.files };
    response = await send(session, question);
    answer = readAnswer(response.body);
    note = RESTARTED_NOTE;
  }
  if (!answer) throw new Error(refusal(response));
  geminiSessions.save(key, { ...session, resume: answer.resume });
  return markdownToWhatsApp(answer.text) + note;
}

const post = (url, body, headers) =>
  fetch(url, { method: "POST", headers: { "User-Agent": USER_AGENT, ...headers }, body, signal: AbortSignal.timeout(45_000) });

async function upload({ buffer, mime, fileName }) {
  if (buffer.length > MAX_FILE_BYTES) throw new Error("File-nya terlalu besar, maksimal 20 MB.");
  const form = new FormData();
  form.append("file", new Blob([buffer], { type: mime }), fileName);
  let status, id;
  try {
    const resp = await post(UPLOAD_URL, form, UPLOAD_HEADERS);
    status = resp.status;
    id = (await resp.text()).trim();
  } catch (err) {
    throw new Error("File-nya gagal dikirim ke Gemini.", { cause: err });
  }
  if (status !== 200 || !id.startsWith("/")) throw new Error(`Gemini tidak mau menerima file ini (HTTP ${status}).`);
  const kind = { image: 1, video: 2, audio: 4 }[mime.split("/")[0]] ?? 3;
  return [[[id, kind, null, mime], fileName]];
}

async function send(session, question) {
  try {
    if (!session.cookie) {
      const hello = await post(COOKIE_URL, new URLSearchParams({ "f.req": COOKIE_CALL }));
      await hello.body?.cancel();
      session.cookie = hello.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    }
    const body = new URLSearchParams({ "f.req": buildPayload(session, question) });
    const resp = await post(CHAT_URL, body, { ...CHAT_HEADERS, Cookie: session.cookie });
    return { status: resp.status, body: await resp.text() };
  } catch (err) {
    throw new Error("Gemini tidak bisa dihubungi atau terlalu lama menjawab.", { cause: err });
  }
}

// Halaman webnya mengirim daftar polos, jadi setiap posisi di bawah punya arti tetap.
function buildPayload({ resume, files, instruction }, question) {
  const request = [
    [question, 0, null, files, null, null, 0],
    ["en-US"],
    resume ?? ["", "", "", null, null, null, null, null, null, ""],
    null, null, null, [1], 1, null, null, 1, 0, null, null, null, null, null, [[0]], 1, null, null, null, null, null,
    ["", "", fullInstruction(instruction), null, null, null, null, null, 0, null, 1, null, null, null, []],
    null, null, 1, null, null, null, null, null, null, null,
    Array.from({ length: 20 }, (_, i) => i + 1),
    1, null, null, null, null, [1],
  ];
  return JSON.stringify([null, JSON.stringify(request)]);
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

// Jawaban datang sepotong demi sepotong, satu per baris dan makin panjang, jadi potongan terakhir yang terbaca sudah lengkap.
function readAnswer(body) {
  for (const line of body.split("\n").reverse()) {
    const piece = parseJson(parseJson(line)?.[0]?.[2]);
    const draft = piece?.[4]?.[0];
    const text = draft?.[1]?.[0];
    if (typeof text === "string" && text.trim()) return { text, resume: [...(piece[1] ?? []), draft[0]] };
  }
  return null;
}

function refusal({ status, body }) {
  const code = body.split("\n").map((line) => parseJson(line)?.[0]?.[5]?.[2]?.[0]?.[1]?.[0]).find(Number.isInteger);
  return code ? `Gemini menolak menjawab (kode ${code}).` : `Gemini tidak memberi jawaban (HTTP ${status}).`;
}

// Ngobrol dengan ChatGPT lewat halaman webnya, tanpa login. Asalnya scraper "InduminaGPT". Credit: Indumina
import crypto from "node:crypto";
import sharp from "sharp";
import { chatSessions, fullInstruction, markdownToWhatsApp, RESTARTED_NOTE } from "../lib/webChat.js";

const SITE = "https://chatgpt.com";
const USER_AGENT =
  "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/144.0.0.0 Mobile Safari/537.36";
const BUILD = "prod-69a06c53754594935887d6c16b844885964a78fc";
const SCREEN = { width: 423, height: 965 };
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const HEADERS = {
  "User-Agent": USER_AGENT,
  accept: "*/*",
  "accept-language": "en-US,en;q=0.9",
  "content-type": "application/json",
  "OAI-Device-Id": crypto.randomUUID(),
  "OAI-Language": "en-US",
  "sec-ch-ua": '"Chromium";v="144", "Not/A)Brand";v="24"',
  "sec-ch-ua-mobile": "?1",
  "sec-ch-ua-platform": '"Android"',
  "sec-fetch-dest": "empty",
  "sec-fetch-mode": "cors",
  "sec-fetch-site": "same-origin",
  origin: SITE,
  referer: `${SITE}/`,
};

// Isi sesi selain instruction: conversationId dan parentId (jawaban terakhir); kosong berarti obrolan baru.
export const chatGptSessions = chatSessions();

/** media: { buffer, mime, fileName }, opsional dan hanya gambar. */
export async function askChatGpt(key, question, { media, search } = {}) {
  let session = chatGptSessions.load(key);
  const image = media && (await uploadImage(media));
  let answer;
  let note = "";
  try {
    answer = await converse(session, question, { image, search });
  } catch (err) {
    if (!session.conversationId || err.status !== 404) throw err;
    session = { instruction: session.instruction };
    answer = await converse(session, question, { image, search });
    note = RESTARTED_NOTE;
  }
  chatGptSessions.save(key, { ...session, conversationId: answer.conversationId, parentId: answer.id });
  return markdownToWhatsApp(answer.text.replace(/[ \t]*<Cite\b[^>]*\/>/g, "")) + note;
}

async function request(url, options) {
  let status, body;
  try {
    const resp = await fetch(url, { ...options, signal: AbortSignal.timeout(90_000) });
    status = resp.status;
    body = await resp.text();
    if (resp.ok) return body;
  } catch (err) {
    throw new Error("ChatGPT tidak bisa dihubungi atau terlalu lama menjawab.", { cause: err });
  }
  const why = status === 429 ? "Batas pemakaian ChatGPT tanpa login tercapai, coba lagi nanti." : `ChatGPT menolak permintaan ini (HTTP ${status}).`;
  throw Object.assign(new Error(why, { cause: body.slice(0, 500) }), { status });
}

const post = (path, body, headers) =>
  request(`${SITE}/backend-anon${path}`, { method: "POST", headers: { ...HEADERS, ...headers }, body: JSON.stringify(body) });

async function converse({ instruction, conversationId, parentId }, question, { image, search }) {
  const id = crypto.randomUUID();
  // Instruksi cukup di pesan pertama, sesudahnya ikut teringat bersama obrolannya.
  const text = conversationId ? question : `[Instruksi:\n${fullInstruction(instruction)}]\n\nPesan user: ${question}`;
  const system_hints = search ? ["search"] : [];
  const common = {
    action: "next",
    ...(conversationId && { conversation_id: conversationId }),
    parent_message_id: parentId ?? "client-created-root",
    model: "auto",
    timezone_offset_min: new Date().getTimezoneOffset(),
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    conversation_mode: { kind: "primary_assistant" },
    system_hints,
    supports_buffering: true,
    supported_encodings: ["v1"],
  };

  const [passes, conduit] = await Promise.all([
    getPasses(),
    post(
      "/f/conversation/prepare",
      {
        ...common,
        fork_from_shared_post: false,
        partial_query: { id, author: { role: "user" }, content: { content_type: "text", parts: [text] } },
        client_contextual_info: { app_name: "chatgpt.com" },
        ...(image && { attachment_mime_types: [image.mime_type] }),
      },
      { "X-Conduit-Token": "no-token" }
    ).then(JSON.parse),
  ]);

  const content = image
    ? {
        content_type: "multimodal_text",
        parts: [
          { content_type: "image_asset_pointer", asset_pointer: `file-service://${image.id}`, size_bytes: image.size, width: image.width, height: image.height },
          text,
        ],
      }
    : { content_type: "text", parts: [text] };
  const metadata = {
    ...(image && { attachments: [{ ...image, source: "local", is_big_paste: false }] }),
    ...(search && { system_hints }),
    selected_github_repos: [],
    selected_all_github_repos: false,
    serialization_metadata: { custom_symbol_offsets: [] },
  };
  const stream = await post(
    "/f/conversation",
    {
      ...common,
      messages: [{ id, author: { role: "user" }, create_time: Date.now() / 1000, content, metadata }],
      enable_message_followups: true,
      client_contextual_info: {
        is_dark_mode: true,
        time_since_loaded: 10,
        page_height: 845,
        page_width: SCREEN.width,
        pixel_ratio: 1.7,
        screen_height: SCREEN.height,
        screen_width: SCREEN.width,
        app_name: "chatgpt.com",
      },
      paragen_cot_summary_display_override: "allow",
      force_parallel_switch: "auto",
      ...(search && { force_use_search: true, client_reported_search_source: "conversation_composer_web_icon" }),
    },
    { accept: "text/event-stream", ...passes, "X-Conduit-Token": conduit.token ?? conduit.conduit_token }
  );
  const answer = readStream(stream);
  if (!answer.text.trim()) throw new Error("ChatGPT tidak memberi jawaban.");
  return answer;
}

// Pesan baru datang utuh (sudah berisi awal teksnya), sisanya menyusul sebagai tambalan. Tambalan tanpa "p" meneruskan tempat sebelumnya.
function readStream(stream) {
  const answer = { text: "", id: null, conversationId: null };
  let reading = false;
  let path = "";
  for (const line of stream.split("\n")) {
    if (!line.startsWith("data:")) continue;
    let event;
    try {
      event = JSON.parse(line.slice(5));
    } catch {
      continue; // [DONE]
    }
    answer.conversationId = event.conversation_id ?? event.v?.conversation_id ?? answer.conversationId;
    const message = event.v?.message;
    if (message) {
      reading = message.author.role === "assistant" && message.recipient === "all" && message.content.content_type === "text";
      if (reading) Object.assign(answer, { id: message.id, text: message.content.parts.join("") });
      continue;
    }
    for (const patch of Array.isArray(event.v) ? event.v : [event]) {
      path = patch.p ?? path;
      if (!reading || path !== "/message/content/parts/0" || typeof patch.v !== "string") continue;
      answer.text = patch.o === "replace" ? patch.v : answer.text + patch.v;
    }
  }
  return answer;
}

async function uploadImage({ buffer, mime, fileName }) {
  if (!mime.startsWith("image/")) throw new Error("ChatGPT di sini cuma bisa baca foto, belum bisa file jenis lain.");
  if (buffer.length > MAX_IMAGE_BYTES) throw new Error("Fotonya terlalu besar, maksimal 20 MB.");
  const { width, height } = await sharp(buffer).metadata();
  const { upload_url, file_id } = JSON.parse(
    await post("/files", {
      file_name: fileName,
      file_size: buffer.length,
      use_case: "multimodal",
      timezone_offset_min: new Date().getTimezoneOffset(),
      reset_rate_limits: false,
    })
  );
  if (!upload_url || !file_id) throw new Error("ChatGPT tidak mau menerima foto ini.");
  await request(upload_url, {
    method: "PUT",
    headers: { "Content-Type": mime, "x-ms-blob-type": "BlockBlob", "x-ms-version": "2020-04-08" },
    body: buffer,
  });
  await post("/files/process_upload_stream", { file_id, use_case: "multimodal", index_for_retrieval: false, file_name: fileName });
  return { id: file_id, size: buffer.length, name: fileName, mime_type: mime, width, height };
}

// ---------- Token yang diminta halaman web sebelum setiap pertanyaan ----------
const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64");

const browserConfig = () => [
  SCREEN.width + SCREEN.height, String(new Date()), 2172649472, 0, USER_AGENT, null, BUILD, "en-US", "en-US,en", 0,
  "contacts\u2212[object ContactsManager]", "_reactListening", "User", performance.now(), crypto.randomUUID(), "", 8,
  performance.timeOrigin, 0, 0, 0, 0, 0, 0, 0,
];

function fnv1a(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return ((h ^ (h >>> 16)) >>> 0).toString(16).padStart(8, "0");
}

function solveProof({ seed, difficulty }) {
  const config = browserConfig();
  const start = performance.now();
  // Biasanya ketemu di bawah 200 putaran; dibatasi supaya bot tidak macet bila soalnya dipersulit.
  for (let i = 0; i < 100_000; i++) {
    config[3] = i;
    config[9] = Math.round(performance.now() - start);
    const encoded = encode(config);
    if (fnv1a(seed + encoded).slice(0, difficulty.length) <= difficulty) return `gAAAAAB${encoded}~S`;
  }
  throw new Error("ChatGPT meminta verifikasi yang terlalu berat, coba lagi nanti.");
}

async function getPasses() {
  const config = browserConfig();
  config[3] = 1;
  const prepared = JSON.parse(await post("/sentinel/chat-requirements/prepare", { p: `gAAAAAC${encode(config)}` }));
  const proof = prepared.proofofwork?.required ? solveProof(prepared.proofofwork) : null;
  const turnstile = crypto.randomBytes(1692).toString("base64");
  const { token } = JSON.parse(
    await post("/sentinel/chat-requirements/finalize", {
      prepare_token: prepared.prepare_token ?? "",
      ...(proof && { proofofwork: proof }),
      turnstile,
    })
  );
  return {
    "OpenAI-Sentinel-Chat-Requirements-Token": token,
    "OpenAI-Sentinel-Turnstile-Token": turnstile,
    ...(proof && { "OpenAI-Sentinel-Proof-Token": proof }),
  };
}

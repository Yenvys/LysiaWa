import { GoogleGenAI } from "@google/genai";
import { downloadContentFromMessage } from "baileys";
import fs from "node:fs/promises";
import path from "node:path";
import { config } from "../../src/config.js";
import { store } from "../../src/helper.js";
import { loadRouterConfig, routeText } from "../../src/lib/aiRouter.js";
import DATA_PATHS from "../../src/paths.js";
import { res } from "../../src/response.js";
import { formatToWhatsApp, normJid, trackBotAiMessage, WHATSAPP_CHAT_PERSONA } from "../../src/utils.js";

const HISTORY_DIR = DATA_PATHS.historyDir;
const MAX_HISTORY = 18;
const sentBotMsgIds = new Set();

let cachedAiClient = null;
let cachedApiKey = "";

function getGeminiApiKey() {
  return loadRouterConfig().gemini.apiKey || process.env.GEMINI_API_KEY || "";
}

function getAiClient() {
  const apiKey = getGeminiApiKey();
  if (!apiKey) return null;
  if (!cachedAiClient || cachedApiKey !== apiKey) {
    cachedAiClient = new GoogleGenAI({ apiKey });
    cachedApiKey = apiKey;
  }
  return cachedAiClient;
}

function getFallbackModels() {
  const routerModel = loadRouterConfig().gemini.model;
  return [
    ...new Set([
      routerModel,
      config.geminiModel,
      "gemini-2.5-flash",
      "gemini-2.5-flash-lite",
      "gemini-2.0-flash",
      "gemini-flash-lite-latest",
    ].filter((m) => m && m !== "gemini-3.5-flash-lite")),
  ];
}

const streamToBuffer = async (stream) => {
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  return Buffer.concat(chunks);
};

async function loadHistory(id) {
  try {
    return JSON.parse(await fs.readFile(path.join(HISTORY_DIR, `${id}.json`), "utf-8"));
  } catch {
    return [];
  }
}

async function saveHistory(id, history) {
  await fs.mkdir(HISTORY_DIR, { recursive: true });
  if (history.length > MAX_HISTORY) history.splice(0, history.length - MAX_HISTORY);
  await fs.writeFile(path.join(HISTORY_DIR, `${id}.json`), JSON.stringify(history, null, 2));
}

function extractTextFromRawMsg(raw) {
  if (!raw || typeof raw !== "object") return "";
  const m = raw.ephemeralMessage?.message || raw.viewOnceMessage?.message || raw.viewOnceMessageV2?.message || raw;
  return (
    m.conversation ||
    m.extendedTextMessage?.text ||
    m.imageMessage?.caption ||
    m.videoMessage?.caption ||
    m.documentMessage?.caption ||
    m.interactiveMessage?.body?.text ||
    m.interactiveMessage?.header?.title ||
    m.buttonsMessage?.contentText ||
    m.templateMessage?.hydratedTemplate?.hydratedContentText ||
    m.listMessage?.description ||
    ""
  );
}

function getQuotedText(q) {
  if (!q) return "";
  const direct =
    q?.text ||
    q?.body ||
    q?.caption ||
    q?.msg?.text ||
    q?.msg?.caption ||
    q?.msg?.body?.text ||
    q?.msg?.contentText ||
    q?.msg?.header?.title ||
    q?.msg?.conversation ||
    q?.msg?.extendedTextMessage?.text ||
    extractTextFromRawMsg(q?.message || q?.fakeObj?.message) ||
    "";
  if (String(direct).trim()) return String(direct).trim();

  // Fallback to in-memory message store when WhatsApp client sends an unloaded quoted stub
  const qId = q?.id || q?.key?.id;
  if (qId && store?.messages?.has?.(qId)) {
    return String(extractTextFromRawMsg(store.messages.get(qId)) || "").trim();
  }
  return "";
}

async function generateWithFallback(ai, contents) {
  let lastError;
  for (const model of getFallbackModels()) {
    try {
      return await ai.models.generateContent({
        model,
        contents,
        config: {
          systemInstruction: WHATSAPP_CHAT_PERSONA,
          temperature: 0.85,
        },
      });
    } catch (err) {
      lastError = err;
      console.warn(`[GEMINI WARN] Model ${model} gagal:`, err.message);
    }
  }
  throw lastError;
}

async function runGemini(m, sock, command = "gemini", { isAutoReply = false } = {}) {
  let waitMsg = null;
  try {
    const q = m.quoted || m;
    const msgData = q.msg || q;
    const mime = msgData.mimetype || q.mimetype || msgData.mediaType || "";
    const mtype = q.type || q.mtype || "";
    const isMedia =
      /image|video|audio|application|webp|pdf|document/i.test(mime) ||
      /^(image|video|audio|sticker|document)Message$/i.test(mtype);
    const quotedText = m.quoted && !(isAutoReply && sentBotMsgIds.has(m.quoted?.id)) ? getQuotedText(m.quoted) : "";
    const query = (m.query || "").trim();
    const id = m.isGroup ? m.from : m.sender;

    if (query.toLowerCase() === "reset") {
      await fs.unlink(path.join(HISTORY_DIR, `${id}.json`)).catch(() => {});
      return m.reply("_Sip, obrolan sebelumnya udah aku lupain. Mulai topik baru yuk._");
    }

    let finalQuery = query;
    if (quotedText) {
      finalQuery = `[Lagi nge-reply pesan: "${quotedText}"]\n\nPesan user: "${query || "Tanggapi pesan atau media ini"}"`;
    }

    if (!finalQuery && !isMedia) {
      return m.reply(
        res.format(
          m.prefix,
          `${command} <pertanyaan>`,
          ["eh jelasin teori relativitas dong", "reset (mulai sesi baru)"],
          "Bisa langsung ketik pesan atau reply chat/foto/video/audio.",
          "Gemini AI Assistant (Teks & Media)"
        )
      );
    }

    const parts = [{ text: finalQuery || "Lihat media ini terus tanggepin ya." }];
    let attachedMedia = false;

    if (isMedia) {
      let buffer = null;
      if (typeof q.download === "function") {
        buffer = await q.download().catch(() => null);
      }
      if (!buffer && (msgData.url || msgData.directPath || msgData.mediaKey)) {
        let type = "document";
        if (mime.startsWith("image/") || mime.includes("webp") || mtype === "imageMessage" || mtype === "stickerMessage") type = "image";
        else if (mime.startsWith("video/") || mtype === "videoMessage") type = "video";
        else if (mime.startsWith("audio/") || mtype === "audioMessage") type = "audio";
        buffer = await streamToBuffer(await downloadContentFromMessage(msgData, type)).catch(() => null);
      }

      if (buffer?.length) {
        attachedMedia = true;
        const fallbackMime =
          mtype === "stickerMessage"
            ? "image/webp"
            : mtype === "imageMessage"
              ? "image/jpeg"
              : mtype === "videoMessage"
                ? "video/mp4"
                : mtype === "audioMessage"
                  ? "audio/ogg"
                  : "application/octet-stream";
        parts.push({
          inlineData: {
            mimeType: mime.split(";")[0] || fallbackMime,
            data: buffer.toString("base64"),
          },
        });
      }
    }

    await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } });
    waitMsg = await m.reply("_Gemini sedang berpikir..._");

    const ai = getAiClient();
    const history = await loadHistory(id);
    const requestUserContent = { role: "user", parts };

    let rawText = "";
    if (ai) {
      try {
        const response = await generateWithFallback(ai, [...history, requestUserContent]);
        rawText = response?.text?.trim() || "";
      } catch (gemErr) {
        if (attachedMedia) throw gemErr;
        // Seamless text failover to AI Router (Dahl / DeepSeek / Claude) if Gemini hits quota/limit
        const histContext = history
          .slice(-6)
          .map((h) => `${h.role === "user" ? "User" : "Assistant"}: ${h.parts?.[0]?.text || ""}`)
          .join("\n");
        const routed = await routeText({
          prompt: histContext ? `${histContext}\nUser: ${finalQuery}` : finalQuery,
          system: WHATSAPP_CHAT_PERSONA,
          temperature: 0.8,
        });
        rawText = routed.text;
      }
    } else if (!attachedMedia) {
      const routed = await routeText({
        prompt: finalQuery,
        system: WHATSAPP_CHAT_PERSONA,
        temperature: 0.8,
      });
      rawText = routed.text;
    } else {
      throw new Error("GEMINI_API_KEY belum diatur di .env atau `.airoute setkey gemini <key>`.");
    }

    const resultText = rawText ? formatToWhatsApp(rawText) : "Hmm, lagi bingung nih nggak keluar jawabannya. Coba tanya lagi ya.";

    await sock.sendMessage(m.from, { text: resultText, edit: waitMsg.key });
    if (waitMsg?.key?.id) {
      if (sentBotMsgIds.size >= 500) sentBotMsgIds.clear();
      sentBotMsgIds.add(waitMsg.key.id);
      trackBotAiMessage(waitMsg.key.id);
    }
    await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });

    if (rawText) {
      const historyText = finalQuery || "[User mengirim media]";
      history.push(
        { role: "user", parts: [{ text: historyText }] },
        { role: "model", parts: [{ text: resultText.slice(0, 4000) }] }
      );
      await saveHistory(id, history);
    }
  } catch (e) {
    console.error("[GEMINI_ERR]", e);
    await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } }).catch(() => {});
    const errText = res.error(`Gemini gagal merespons: ${e.message || e}`);
    if (waitMsg?.key) {
      await sock.sendMessage(m.from, { text: errText, edit: waitMsg.key }).catch(() => {});
    } else {
      await m.reply(errText);
    }
  }
}

export default {
  cmd: ["gemini", "g", "gm"],
  category: "ai",
  desc: "Chat AI Gemini cepat & santai gaya WhatsApp (Support teks & media)",
  exec: async (m, { sock, command }) => runGemini(m, sock, command),

  after: async (m, { sock, handler }) => {
    if (!m.quoted?.text) return;

    const botId = normJid(sock.user?.id);
    const botLid = normJid(sock.user?.lid);
    const quotedSender = normJid(m.quoted.sender);
    const isFromBot =
      Boolean(m.quoted.fromMe || m.quoted.key?.fromMe) ||
      (quotedSender && (quotedSender === botId || (botLid && quotedSender === botLid)));
    if (!isFromBot) return;

    const id = m.isGroup ? m.from : m.sender;
    let isFromGemini = Boolean(m.quoted?.id && sentBotMsgIds.has(m.quoted.id));
    if (!isFromGemini) {
      const history = await loadHistory(id);
      isFromGemini = history.some((h) => {
        if (h.role !== "model" || !h.parts?.[0]?.text) return false;
        const text = h.parts[0].text;
        return m.quoted.text.startsWith(text) || text.startsWith(m.quoted.text.slice(0, 100));
      });
    }
    if (!isFromGemini) return;

    const usedPrefix = handler.prefix.find((p) => p !== "" && m.body?.startsWith(p));
    if (usedPrefix !== undefined) {
      const cmdName = m.body.slice(usedPrefix.length).trim().split(/\s+/)[0]?.toLowerCase();
      if (handler.aliases.has(cmdName)) return;
    }

    m.query = m.body || "";
    await runGemini(m, sock, "gemini", { isAutoReply: true });
  },
};

import { GoogleGenAI } from "@google/genai";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { config } from "../config.js";
import DATA_PATHS from "../paths.js";
import { loadClaudeConfig, sendClaudeCompletion } from "../scrape/claude.js";
import deepseekScraper from "../scrape/deepseek.js";

const DEFAULT_CONFIG = {
  primary: "auto", // auto | dahl | gemini | deepseek | claude | openai
  dahl: {
    baseUrl: "https://inference.dahl.global/v1/chat/completions",
    model: "MiniMaxAI/MiniMax-M2.7",
    apiKey: "",
  },
  gemini: {
    model: config.geminiModel || "gemini-2.5-flash",
    audioModel: "gemini-2.5-flash",
    apiKey: "",
  },
  deepseek: {
    baseUrl: "https://api.deepseek.com/v1/chat/completions",
    model: "deepseek-chat",
    apiKey: "",
  },
  claude: {
    baseUrl: "https://api.anthropic.com/v1/messages",
    model: "claude-3-5-sonnet-latest",
    apiKey: "",
  },
  openai: {
    baseUrl: "",
    model: "",
    apiKey: "",
  },
};

export const DAHL_MODEL_SHORTCUTS = {
  minimax: "MiniMaxAI/MiniMax-M2.7",
  m27: "MiniMaxAI/MiniMax-M2.7",
  deepseek: "deepseek-ai/DeepSeek-V4",
  ds: "deepseek-ai/DeepSeek-V4",
  glm: "zai-org/GLM-5.3",
};

export function maskKey(key = "") {
  const s = String(key || "").trim();
  if (!s) return "(belum diset)";
  if (s.length <= 10) return `${s.slice(0, 3)}***`;
  return `${s.slice(0, 8)}...${s.slice(-4)}`;
}

export function loadRouterConfig() {
  let stored = {};
  try {
    if (fsSync.existsSync(DATA_PATHS.aiRouterConfig)) {
      stored = JSON.parse(fsSync.readFileSync(DATA_PATHS.aiRouterConfig, "utf8")) || {};
    }
  } catch {}

  return {
    primary: stored.primary || DEFAULT_CONFIG.primary,
    dahl: {
      baseUrl: stored.dahl?.baseUrl || process.env.DAHL_BASE_URL || DEFAULT_CONFIG.dahl.baseUrl,
      model: stored.dahl?.model || process.env.DAHL_MODEL || DEFAULT_CONFIG.dahl.model,
      apiKey: stored.dahl?.apiKey || process.env.DAHL_API_KEY || "",
    },
    gemini: {
      model: stored.gemini?.model || process.env.GEMINI_MODEL || DEFAULT_CONFIG.gemini.model,
      audioModel: stored.gemini?.audioModel || process.env.GEMINI_AUDIO_MODEL || DEFAULT_CONFIG.gemini.audioModel,
      apiKey: stored.gemini?.apiKey || process.env.GEMINI_API_KEY || "",
    },
    deepseek: {
      baseUrl: stored.deepseek?.baseUrl || process.env.DEEPSEEK_BASE_URL || DEFAULT_CONFIG.deepseek.baseUrl,
      model: stored.deepseek?.model || process.env.DEEPSEEK_MODEL || DEFAULT_CONFIG.deepseek.model,
      apiKey: stored.deepseek?.apiKey || process.env.DEEPSEEK_API_KEY || "",
    },
    claude: {
      baseUrl: stored.claude?.baseUrl || DEFAULT_CONFIG.claude.baseUrl,
      model: stored.claude?.model || process.env.CLAUDE_MODEL || DEFAULT_CONFIG.claude.model,
      apiKey: stored.claude?.apiKey || process.env.ANTHROPIC_API_KEY || "",
    },
    openai: {
      baseUrl: stored.openai?.baseUrl || process.env.AI_ROUTER_BASE_URL || "",
      model: stored.openai?.model || process.env.AI_ROUTER_MODEL || "",
      apiKey: stored.openai?.apiKey || process.env.AI_ROUTER_API_KEY || "",
    },
  };
}

export async function saveRouterConfig(mutator) {
  let raw = {};
  try {
    if (fsSync.existsSync(DATA_PATHS.aiRouterConfig)) {
      raw = JSON.parse(await fs.readFile(DATA_PATHS.aiRouterConfig, "utf8")) || {};
    }
  } catch {}
  const next = (await mutator(raw)) || raw;
  await fs.mkdir(path.dirname(DATA_PATHS.aiRouterConfig), { recursive: true });
  await fs.writeFile(DATA_PATHS.aiRouterConfig, JSON.stringify(next, null, 2), "utf8");
  return loadRouterConfig();
}

export function getRouterStatus() {
  const cfg = loadRouterConfig();
  const hasDeepseekSession = Boolean(deepseekScraper.readToken?.());
  const claudeStored = (() => {
    try {
      return loadClaudeConfig();
    } catch {
      return {};
    }
  })();
  const hasClaudeSession = Boolean(claudeStored?.cookie);
  const ready = {
    dahl: Boolean(cfg.dahl.apiKey),
    gemini: Boolean(cfg.gemini.apiKey),
    deepseek: Boolean(cfg.deepseek.apiKey || hasDeepseekSession),
    claude: Boolean(cfg.claude.apiKey || hasClaudeSession),
    openai: Boolean(cfg.openai.apiKey && cfg.openai.baseUrl),
  };
  const modeNote = {
    deepseek: cfg.deepseek.apiKey ? "API key" : hasDeepseekSession ? "sesi .ds" : "belum diset",
    claude: cfg.claude.apiKey ? "API key" : hasClaudeSession ? "sesi .claude" : "belum diset",
  };
  const order = resolveProviderOrder(cfg, null);
  return { cfg, ready, modeNote, order };
}

function resolveProviderOrder(cfg, forcedProvider) {
  const all = ["dahl", "gemini", "deepseek", "claude", "openai"];
  if (forcedProvider && all.includes(forcedProvider)) {
    return [forcedProvider, ...all.filter((p) => p !== forcedProvider)];
  }
  if (cfg.primary && cfg.primary !== "auto" && all.includes(cfg.primary)) {
    return [cfg.primary, ...all.filter((p) => p !== cfg.primary)];
  }
  // Auto: prefer Dahl when configured (huge cheap token pool), then Gemini, DeepSeek, Claude, OpenAI-compat
  return cfg.dahl.apiKey
    ? ["dahl", "gemini", "deepseek", "claude", "openai"]
    : ["gemini", "dahl", "deepseek", "claude", "openai"];
}

async function callOpenAiCompat({ baseUrl, apiKey, model, prompt, system, json, temperature = 0.4, timeoutMs = 45000 }) {
  const messages = [];
  if (system) messages.push({ role: "system", content: system });
  messages.push({ role: "user", content: prompt });

  const body = {
    model,
    messages,
    temperature,
    ...(json ? { response_format: { type: "json_object" } } : {}),
  };

  const resp = await fetch(baseUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });

  const rawText = await resp.text();
  if (!resp.ok) throw new Error(`HTTP ${resp.status}: ${rawText.slice(0, 220)}`);

  const data = JSON.parse(rawText);
  const content = data?.choices?.[0]?.message?.content;
  const text = Array.isArray(content) ? content.map((c) => c?.text || "").join("") : String(content || "");
  if (!text.trim()) throw new Error("Respons kosong dari server model.");
  return text.trim();
}

let cachedGemini = null;
let cachedGeminiKey = "";
function getGeminiClient(apiKey) {
  if (!apiKey) return null;
  if (!cachedGemini || cachedGeminiKey !== apiKey) {
    cachedGemini = new GoogleGenAI({ apiKey });
    cachedGeminiKey = apiKey;
  }
  return cachedGemini;
}

async function callGeminiText({ apiKey, model, prompt, system, json, temperature = 0.4 }) {
  const ai = getGeminiClient(apiKey);
  if (!ai) throw new Error("GEMINI_API_KEY belum diset.");

  const models = [
    ...new Set([model, config.geminiModel || "gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-flash-lite-latest"].filter(Boolean)),
  ];
  let lastErr = null;
  for (const m of models) {
    try {
      const resp = await ai.models.generateContent({
        model: m,
        contents: prompt,
        config: {
          ...(system ? { systemInstruction: system } : {}),
          temperature,
          ...(json ? { responseMimeType: "application/json" } : {}),
        },
      });
      const text = String(resp.text || "").trim();
      if (text) return { text, model: m };
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error("Gemini gagal merespons.");
}

async function callClaudeApi({ baseUrl, apiKey, model, prompt, system, temperature = 0.4, timeoutMs = 45000 }) {
  const resp = await fetch(baseUrl, {
    method: "POST",
    headers: {
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model,
      max_tokens: 2048,
      temperature,
      ...(system ? { system } : {}),
      messages: [{ role: "user", content: prompt }],
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const rawText = await resp.text();
  if (!resp.ok) throw new Error(`HTTP ${resp.status}: ${rawText.slice(0, 220)}`);
  const data = JSON.parse(rawText);
  const text = (data?.content || []).map((c) => c?.text || "").join("").trim();
  if (!text) throw new Error("Respons kosong dari Claude API.");
  return text;
}

const COOLDOWN_MS = 90_000;
const cooldownUntil = new Map();

export function isRateLimitError(err) {
  const msg = String(err?.message || err || "");
  return /\b(429|402|503)\b|rate\s*limit|quota|resource_exhausted|too\s*many\s*requests|overloaded|limit\s*exceeded/i.test(msg);
}

export function markProviderCooldown(key, ms = COOLDOWN_MS) {
  cooldownUntil.set(key, Date.now() + ms);
}

function isCoolingDown(key) {
  const until = cooldownUntil.get(key) || 0;
  if (until <= Date.now()) {
    cooldownUntil.delete(key);
    return false;
  }
  return true;
}

/**
 * Routes a text/JSON generation request across configured AI providers with automatic
 * rate-limit cooldown and seamless failover.
 */
export async function routeText({
  prompt,
  system = "",
  json = false,
  provider = null,
  model = null,
  temperature = 0.4,
  timeoutMs = 45000,
}) {
  const cfg = loadRouterConfig();
  const baseOrder = resolveProviderOrder(cfg, provider);
  // Put healthy providers first; rate-limited ones stay at the tail as last resort
  const order = provider
    ? baseOrder
    : [...baseOrder.filter((p) => !isCoolingDown(`text:${p}`)), ...baseOrder.filter((p) => isCoolingDown(`text:${p}`))];
  const errors = [];

  for (const p of order) {
    try {
      if (p === "dahl") {
        if (!cfg.dahl.apiKey) continue;
        const chosenModel = model || cfg.dahl.model;
        const text = await callOpenAiCompat({
          baseUrl: cfg.dahl.baseUrl,
          apiKey: cfg.dahl.apiKey,
          model: chosenModel,
          prompt,
          system,
          json,
          temperature,
          timeoutMs,
        });
        return { text, provider: "dahl", model: chosenModel };
      }

      if (p === "gemini") {
        if (!cfg.gemini.apiKey) continue;
        const out = await callGeminiText({
          apiKey: cfg.gemini.apiKey,
          model: model || cfg.gemini.model,
          prompt,
          system,
          json,
          temperature,
        });
        return { text: out.text, provider: "gemini", model: out.model };
      }

      if (p === "deepseek") {
        if (cfg.deepseek.apiKey) {
          const chosenModel = model || cfg.deepseek.model;
          const text = await callOpenAiCompat({
            baseUrl: cfg.deepseek.baseUrl,
            apiKey: cfg.deepseek.apiKey,
            model: chosenModel,
            prompt,
            system,
            json,
            temperature,
            timeoutMs,
          });
          return { text, provider: "deepseek", model: chosenModel };
        }
        const dsToken = deepseekScraper.readToken?.();
        if (!dsToken) continue;
        const sessionId = await deepseekScraper.createSession(dsToken);
        const fullPrompt = system ? `[Instruksi:\n${system}]\n\n${prompt}` : prompt;
        const dsRes = await deepseekScraper.chat(dsToken, fullPrompt, sessionId, null, { thinking: false, search: false });
        const text = String(dsRes?.reply || "").trim();
        if (!text) throw new Error("Respons kosong dari sesi DeepSeek.");
        return { text, provider: "deepseek", model: "deepseek-session" };
      }

      if (p === "claude") {
        if (cfg.claude.apiKey) {
          const chosenModel = model || cfg.claude.model;
          const text = await callClaudeApi({
            baseUrl: cfg.claude.baseUrl,
            apiKey: cfg.claude.apiKey,
            model: chosenModel,
            prompt,
            system,
            temperature,
            timeoutMs,
          });
          return { text, provider: "claude", model: chosenModel };
        }
        const claudeStored = (() => {
          try {
            return loadClaudeConfig();
          } catch {
            return {};
          }
        })();
        if (!claudeStored?.cookie) continue;
        const fullPrompt = system ? `[Instruksi:\n${system}]\n\n${prompt}` : prompt;
        const clRes = await sendClaudeCompletion(fullPrompt, { isNewChat: true, skipPersona: true });
        const text = String(clRes?.text || clRes?.reply || "").trim();
        if (!text) throw new Error("Respons kosong dari sesi Claude.");
        return { text, provider: "claude", model: clRes?.model || "claude-session" };
      }

      if (p === "openai") {
        if (!cfg.openai.apiKey || !cfg.openai.baseUrl) continue;
        const chosenModel = model || cfg.openai.model || "gpt-4o-mini";
        const text = await callOpenAiCompat({
          baseUrl: cfg.openai.baseUrl,
          apiKey: cfg.openai.apiKey,
          model: chosenModel,
          prompt,
          system,
          json,
          temperature,
          timeoutMs,
        });
        return { text, provider: "openai", model: chosenModel };
      }
    } catch (err) {
      if (isRateLimitError(err)) markProviderCooldown(`text:${p}`);
      errors.push(`${p}: ${err?.message || err}`);
    }
  }

  if (!errors.length) {
    throw new Error("Belum ada API key AI yang aktif. Set via `.airoute setkey dahl <key>` atau GEMINI_API_KEY di .env.");
  }
  throw new Error(`Semua provider AI gagal (${errors.join(" | ").slice(0, 320)})`);
}

/**
 * Routes multimodal audio understanding (lyric transcription & vocal alignment)
 * across Gemini audio models (with 429 cooldown failover) and OpenAI-compat audio if configured.
 */
export async function routeAudio({
  audioBuffer,
  mimeType = "audio/mp3",
  prompt,
  json = true,
  temperature = 0.1,
  model = null,
}) {
  const cfg = loadRouterConfig();
  const errors = [];
  const b64 = audioBuffer.toString("base64");

  const ai = getGeminiClient(cfg.gemini.apiKey);
  if (ai) {
    const rawModels = [
      ...new Set([
        model,
        cfg.gemini.audioModel,
        "gemini-2.5-flash",
        "gemini-2.5-flash-lite",
        "gemini-2.0-flash",
        cfg.gemini.model,
        "gemini-flash-lite-latest",
      ].filter(Boolean)),
    ];
    const models = [
      ...rawModels.filter((m) => !isCoolingDown(`audio:${m}`)),
      ...rawModels.filter((m) => isCoolingDown(`audio:${m}`)),
    ];

    for (const m of models) {
      try {
        const resp = await ai.models.generateContent({
          model: m,
          contents: [
            {
              role: "user",
              parts: [
                { inlineData: { mimeType, data: b64 } },
                { text: prompt },
              ],
            },
          ],
          config: {
            temperature,
            ...(json ? { responseMimeType: "application/json" } : {}),
          },
        });
        const text = String(resp.text || "").trim();
        if (text) return { text, provider: "gemini", model: m };
      } catch (err) {
        if (isRateLimitError(err)) markProviderCooldown(`audio:${m}`);
        errors.push(`gemini/${m}: ${err?.message || err}`);
      }
    }
  }

  // Secondary audio-capable backup: OpenAI-compatible multimodal endpoint (e.g. OpenRouter)
  if (cfg.openai.apiKey && cfg.openai.baseUrl) {
    try {
      const chosenModel = cfg.openai.model || "google/gemini-2.5-flash";
      const fmt = mimeType.includes("wav") ? "wav" : "mp3";
      const resp = await fetch(cfg.openai.baseUrl, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${cfg.openai.apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: chosenModel,
          temperature,
          messages: [
            {
              role: "user",
              content: [
                { type: "text", text: prompt },
                { type: "input_audio", input_audio: { data: b64, format: fmt } },
              ],
            },
          ],
        }),
        signal: AbortSignal.timeout(45000),
      });
      const rawText = await resp.text();
      if (!resp.ok) throw new Error(`HTTP ${resp.status}: ${rawText.slice(0, 180)}`);
      const data = JSON.parse(rawText);
      const text = String(data?.choices?.[0]?.message?.content || "").trim();
      if (text) return { text, provider: "openai", model: chosenModel };
    } catch (err) {
      errors.push(`openai-audio: ${err?.message || err}`);
    }
  }

  if (!errors.length) {
    throw new Error("GEMINI_API_KEY belum diset (diperlukan untuk mendengar & menyelaraskan audio).");
  }
  throw new Error(`Audio AI gagal (${errors.join(" | ").slice(0, 260)})`);
}

import {
  DAHL_MODEL_SHORTCUTS,
  getRouterStatus,
  maskKey,
  routeText,
  saveRouterConfig,
} from "../../src/lib/aiRouter.js";
import { res } from "../../src/response.js";
import { formatToWhatsApp, WHATSAPP_CHAT_PERSONA } from "../../src/utils.js";

const VALID_PROVIDERS = new Set(["dahl", "gemini", "deepseek", "claude", "openai"]);

function resolveModelShortcut(provider, rawModel) {
  const m = String(rawModel || "").trim();
  if (!m) return "";
  if (provider === "dahl") {
    return DAHL_MODEL_SHORTCUTS[m.toLowerCase()] || m;
  }
  return m;
}

function buildStatusText(pfx) {
  const { cfg, ready, modeNote, order } = getRouterStatus();
  const mark = (ok) => (ok ? "🟢" : "⚪");
  return [
    "*AI MODEL ROUTER*",
    `> *Mode Aktif:* \`${cfg.primary}\``,
    `> *Urutan Fallback:* ${order.join(" ➔ ")}`,
    "",
    `${mark(ready.dahl)} *Dahl* — \`${cfg.dahl.model}\``,
    `   Key: \`${maskKey(cfg.dahl.apiKey)}\``,
    `${mark(ready.gemini)} *Gemini* — \`${cfg.gemini.model}\` (Audio: \`${cfg.gemini.audioModel}\`)`,
    `   Key: \`${maskKey(cfg.gemini.apiKey)}\``,
    `${mark(ready.deepseek)} *DeepSeek* — \`${cfg.deepseek.model}\` (${modeNote.deepseek})`,
    `   Key: \`${maskKey(cfg.deepseek.apiKey)}\``,
    `${mark(ready.claude)} *Claude* — \`${cfg.claude.model}\` (${modeNote.claude})`,
    `   Key: \`${maskKey(cfg.claude.apiKey)}\``,
    `${mark(ready.openai)} *OpenAI-Compat* — \`${cfg.openai.model || "-"}\``,
    `   Key: \`${maskKey(cfg.openai.apiKey)}\``,
    "",
    "*Perintah Owner:*",
    `• \`${pfx}airoute setkey dahl <API_KEY>\` *(chat pribadi)*`,
    `• \`${pfx}airoute use dahl minimax\` *(atau deepseek / glm / nama model)*`,
    `• \`${pfx}airoute use deepseek\` / \`${pfx}airoute use claude\` / \`${pfx}airoute use gemini\` / \`${pfx}airoute use auto\``,
    `• \`${pfx}dahl <pertanyaan>\` atau \`${pfx}ask <pertanyaan>\``,
  ].join("\n");
}

export default {
  cmd: ["airoute", "router", "dahl", "ask"],
  category: "ai",
  desc: "AI Model Router (Dahl MiniMax/DeepSeek/GLM, Gemini, Claude, OpenAI-compat)",
  exec: async (m, { sock, args, command, isOwner }) => {
    const pfx = m.prefix ?? ".";
    const cmd = (command || "").toLowerCase();
    const sub = (args[0] || "").toLowerCase();

    // Admin/config subcommands on `.airoute` / `.router`
    if (cmd === "airoute" || cmd === "router") {
      if (!args.length || sub === "status" || sub === "info") {
        if (!isOwner) return m.reply(res.owner());
        return m.reply(buildStatusText(pfx));
      }

      if (sub === "setkey" || sub === "key") {
        if (!isOwner) return m.reply(res.owner());
        if (m.isGroup) {
          return m.reply(res.warn("Demi keamanan, atur API key lewat *chat pribadi* dengan bot ya (bukan di grup)."));
        }
        const provider = (args[1] || "").toLowerCase();
        const apiKey = (args[2] || "").trim();
        const baseUrl = (args[3] || "").trim();
        if (!VALID_PROVIDERS.has(provider) || !apiKey) {
          return m.reply(
            res.format(
              pfx,
              "airoute setkey <dahl|gemini|deepseek|claude|openai> <API_KEY> [baseUrl]",
              ["setkey dahl dahl_xxx", "setkey gemini AIza...", "setkey deepseek sk-xxx"],
              "Key disimpan lokal di data/config/ai_router.json (tidak masuk git). DeepSeek & Claude juga otomatis pakai sesi .ds / .claude jika key kosong.",
              "Simpan API Key Provider AI"
            )
          );
        }
        await saveRouterConfig((cur) => {
          cur[provider] = { ...(cur[provider] || {}), apiKey, ...(baseUrl ? { baseUrl } : {}) };
          return cur;
        });
        return m.reply(res.success(`API key *${provider}* tersimpan (\`${maskKey(apiKey)}\`).\n\n${buildStatusText(pfx)}`));
      }

      if (sub === "use" || sub === "set" || sub === "model" || sub === "setmodel") {
        if (!isOwner) return m.reply(res.owner());
        const target = (args[1] || "").toLowerCase();
        const rawModel = args.slice(2).join(" ").trim();
        if (target !== "auto" && !VALID_PROVIDERS.has(target)) {
          return m.reply(
            res.format(
              pfx,
              "airoute use <auto|dahl|gemini|deepseek|claude|openai> [model]",
              ["use dahl minimax", "use dahl deepseek", "use deepseek", "use claude", "use gemini", "use auto"],
              "Shortcut model Dahl: `minimax` (MiniMax M2.7), `deepseek` (DeepSeek V4), `glm` (GLM 5.3).",
              "Ganti Provider / Model AI Aktif"
            )
          );
        }
        const model = target === "auto" ? "" : resolveModelShortcut(target, rawModel);
        await saveRouterConfig((cur) => {
          if (sub !== "setmodel" && sub !== "model") cur.primary = target;
          if (model && target !== "auto") {
            cur[target] = { ...(cur[target] || {}), model };
          }
          return cur;
        });
        return m.reply(
          res.success(
            `Routing AI diperbarui (${target}${model ? ` • \`${model}\`` : ""}).\n\n${buildStatusText(pfx)}`
          )
        );
      }
    }

    // Chat mode (`.ask <prompt>`, `.dahl <prompt>`, or `.airoute ask <prompt>`)
    const prompt =
      (cmd === "airoute" || cmd === "router") && sub === "ask"
        ? args.slice(1).join(" ").trim()
        : args.join(" ").trim();

    if (!prompt) {
      return m.reply(
        res.format(
          pfx,
          `${cmd} <pertanyaan>`,
          ["buatkan 3 caption hujan estetik", "jelaskan async await singkat"],
          `Otomatis routing lewat provider aktif (Owner: ketik \`${pfx}airoute\` untuk lihat/ganti model).`,
          "Chat AI via Model Router"
        )
      );
    }

    const forcedProvider = cmd === "dahl" ? "dahl" : null;
    const waitMsg = await m.reply(`_Memproses lewat ${forcedProvider || "AI Router"}..._`);
    await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } }).catch(() => {});

    try {
      const out = await routeText({
        prompt,
        system: WHATSAPP_CHAT_PERSONA,
        provider: forcedProvider,
        temperature: 0.7,
      });

      const formatted = formatToWhatsApp(out.text);
      const shortModel = out.model.split("/").pop();
      await sock.sendMessage(m.from, {
        text: `${formatted}\n\n_via ${out.provider} • ${shortModel}_`,
        edit: waitMsg.key,
      });
      await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } }).catch(() => {});
    } catch (err) {
      await sock.sendMessage(m.from, {
        text: res.error(`AI Router gagal: ${err?.message || err}`),
        edit: waitMsg.key,
      });
      await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } }).catch(() => {});
    }
  },
};

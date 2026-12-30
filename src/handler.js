import chokidar from "chokidar";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import cron from "node-cron";
import {
  getGroupSettings,
  getAutoCloseGroups,
  getLidMapping,
  isUserWhitelisted,
  incrementGroupMessage,
  getAfk,
  deleteAfk,
  isMemberMuted,
} from "./database.js";
import {
  serialize,
  refreshGroupAdminFlags,
  resolveBotIdentifiers,
  resolveParticipantIdentifiers,
  isParticipantAdmin,
} from "./serialize.js";
import { config } from "./config.js";
import DATA_PATHS from "./paths.js";
import { groupCache, saveViewOnceMessage, getRawMessageFromStoreById, getMessageFromStoreById } from "./helper.js";
import { enforceThreatAction, hasOwnerNumber, isThreatRawMessage, runDefender } from "./defender.js";
import { normJid, writeFileAtomic } from "./utils.js";
import { res } from "./response.js";

async function resolveGroupDefenseContext(sock, groupJid, wireSender) {
  if (!groupJid?.endsWith("@g.us")) return null;
  const meta = await sock.groupMetadata(groupJid).catch(() => groupCache.get(groupJid) || null);
  if (!meta) return null;

  const botNums = await resolveBotIdentifiers(sock);
  const targetNum = normJid(wireSender);
  let isBotAdmin = false;
  let kickTarget = wireSender;

  for (const p of meta.participants || []) {
    const pNums = await resolveParticipantIdentifiers(sock, p);
    if (!isBotAdmin && isParticipantAdmin(p) && [...pNums].some((n) => botNums.has(n))) {
      isBotAdmin = true;
    }
    if (targetNum && pNums.has(targetNum)) {
      kickTarget = p.id;
    }
  }
  return { isBotAdmin, groupName: meta.subject || "", kickTarget };
}

const formatDuration = (ms) => {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return [h && `${h} jam`, m && `${m} menit`, sec && `${sec} detik`].filter(Boolean).join(" ") || "beberapa saat";
};

export class Handler {
  constructor({ pluginDir, logger }) {
    this.pluginDir = pluginDir;
    this.prefix = Array.isArray(config.prefix) ? config.prefix : [config.prefix || "."];
    this.mode = config.mode || "self";
    this.welcome = true;
    this.goodbye = true;
    this.autoclose = true;
    this.autoread = false;
    this.autoreject = false;
    this.autoreact = false;
    this.ac_closeCron = "30 22 * * 1-5";
    this.ac_openCron = "00 05 * * 1-5";
    this.log = logger;
    this.plugins = new Map();
    this.processedMsgs = new Set();
    this.aliases = new Map();
    this.acCloseTask = null;
    this.acOpenTask = null;

    this.cooldowns = new Map();
    this.cooldownMs = 3000;

    this._startCleanupInterval();
    this._initWatcher();
  }

  _startCleanupInterval() {
    setInterval(() => {
      this.processedMsgs.clear();
      const now = Date.now();
      for (const [key, ts] of this.cooldowns.entries()) {
        if (now - ts > 60000) this.cooldowns.delete(key);
      }
    }, 300000);
  }

  _initWatcher() {
    if (process.env.NODE_ENV === "production") return;

    chokidar.watch(this.pluginDir, { ignoreInitial: true }).on("all", (event, loc) => {
      if (this._suspendPluginWatcher || (this._suspendPluginWatcherUntil && Date.now() < this._suspendPluginWatcherUntil)) {
        return;
      }
      if ((event === "add" || event === "change") && loc.endsWith(".js")) {
        this.log.info(`Plugin Updated: ${path.basename(loc)}`);
        this._loadPlugin(loc);
      } else if (event === "unlink" && loc.endsWith(".js")) {
        this._unloadPlugin(loc);
      }
    });

    const settingsPath = DATA_PATHS.settingsFile;
    chokidar.watch(settingsPath).on("change", () => {
      this.log.info("settings.json updated manually! Reloading settings...");
      this.initGlobalSettings();
    });
  }

  _unloadPlugin(loc) {
    let removed = false;
    for (const [key, oldPlugin] of this.plugins.entries()) {
      if (oldPlugin?._loc === loc) {
        this.plugins.delete(key);
        removed = true;
      }
    }
    if (removed) this._rebuildAliases();
  }

  _rebuildAliases() {
    this.aliases.clear();
    for (const plugin of this.plugins.values()) {
      if (!plugin?.cmd) continue;
      const cmds = Array.isArray(plugin.cmd) ? plugin.cmd : [plugin.cmd];
      cmds.forEach((alias) => this.aliases.set(String(alias).toLowerCase(), plugin));
    }
  }

  async _loadPlugin(loc) {
    try {
      const name = path.basename(loc, ".js");
      this._unloadPlugin(loc);

      const url = pathToFileURL(loc).href;
      const mod = await import(`${url}?t=${Date.now()}`);
      if (!mod.default) {
        // Bagian dari perintah gabungan, misalnya antilink.js untuk .anti. Perintah itu memegang modul tanpa ?t=,
        // jadi isinya ditimpa supaya hasil edit langsung terpakai.
        const used = await import(url);
        for (const [key, part] of Object.entries(mod)) Object.assign(used[key], part);
        return Object.keys(mod).length > 0;
      }
      const exported = mod.default;
      const list = Array.isArray(exported) ? exported : exported ? [exported] : [];
      let loadedCount = 0;

      list.forEach((plugin, idx) => {
        if (!plugin || typeof plugin !== "object") return;
        if (!plugin.exec && !plugin.before && !plugin.after && !plugin.attach) return;

        plugin._loc = loc;
        const primary = Array.isArray(plugin.cmd) ? plugin.cmd[0] : plugin.cmd;
        const pluginKey = list.length === 1 ? name : `${name}:${primary || idx}`;
        this.plugins.set(pluginKey, plugin);

        if (plugin.cmd) {
          const cmds = Array.isArray(plugin.cmd) ? plugin.cmd : [plugin.cmd];
          cmds.forEach((alias) => this.aliases.set(String(alias).toLowerCase(), plugin));
        }
        loadedCount++;
      });

      return loadedCount > 0;
    } catch (e) {
      this.log.error("LOAD_PLUGIN", `${path.basename(loc)}: ${e.message}`);
      return false;
    }
  }

  async initGlobalSettings() {
    const settingsPath = DATA_PATHS.settingsFile;
    if (!fs.existsSync(settingsPath)) {
      writeFileAtomic(settingsPath, JSON.stringify({ mode: config.mode, prefix: config.prefix }, null, 2));
    }

    try {
      const data = JSON.parse(fs.readFileSync(settingsPath, "utf-8"));
      if (data.prefix) this.prefix = Array.isArray(data.prefix) ? data.prefix : [data.prefix];
      if (data.mode) this.mode = data.mode;
      if (typeof data.welcome === "boolean") this.welcome = data.welcome;
      if (typeof data.goodbye === "boolean") this.goodbye = data.goodbye;
      if (typeof data.autoclose === "boolean") this.autoclose = data.autoclose;
      if (typeof data.autoread === "boolean") this.autoread = data.autoread;
      if (typeof data.autoreject === "boolean") this.autoreject = data.autoreject;
      if (typeof data.autoreact === "boolean") this.autoreact = data.autoreact;
      if (data.ac_closeCron) this.ac_closeCron = data.ac_closeCron;
      if (data.ac_openCron) this.ac_openCron = data.ac_openCron;
      if (data.botName) config.botName = data.botName;
      if (data.ownerNumbers?.length) config.ownerNumbers = data.ownerNumbers;

      if (this.sock) this.reloadCron();
    } catch (e) {
      this.log.error("GLOBAL_SETTING", `Failed to load settings: ${e.message}`);
    }
  }

  async _saveSettings(extra = {}) {
    const settingsPath = DATA_PATHS.settingsFile;
    try {
      const current = fs.existsSync(settingsPath) ? JSON.parse(fs.readFileSync(settingsPath, "utf-8")) : {};
      const data = {
        ...current,
        ...extra,
        mode: this.mode,
        prefix: this.prefix,
        welcome: this.welcome,
        goodbye: this.goodbye,
        autoclose: this.autoclose,
        ac_closeCron: this.ac_closeCron,
        ac_openCron: this.ac_openCron,
        autoread: this.autoread,
        autoreject: this.autoreject,
        autoreact: this.autoreact,
      };
      writeFileAtomic(settingsPath, JSON.stringify(data, null, 2));
    } catch (e) {
      this.log.error("GLOBAL_SETTING", `Failed to save settings: ${e.message}`);
      throw new Error(`Pengaturan gagal disimpan, jadi perubahan ini hilang saat bot dimulai ulang. Periksa data/config/settings.json (${e.message})`);
    }
  }

  async changeFeature(feature, value) {
    if (["welcome", "goodbye", "autoclose", "autoread", "autoreject", "autoreact"].includes(feature)) {
      this[feature] = value;
      if (feature === "autoclose" && this.sock) this.reloadCron();
      await this._saveSettings();
    }
  }

  async changeAcTime(type, cronStr) {
    if (type === "close") this.ac_closeCron = cronStr;
    if (type === "open") this.ac_openCron = cronStr;
    if (this.sock) this.reloadCron();
    await this._saveSettings();
  }

  async changeMode(newMode) {
    this.mode = newMode;
    await this._saveSettings();
  }

  async changePrefix(newPrefix) {
    this.prefix = Array.isArray(newPrefix) ? newPrefix : [newPrefix];
    await this._saveSettings();
  }

  async changeConfig(patch) {
    Object.assign(config, patch);
    await this._saveSettings(patch);
  }

  async initPlugins() {
    await this.initGlobalSettings();

    const getFiles = (dir) =>
      fs.readdirSync(dir, { withFileTypes: true }).flatMap((dirent) => {
        const res = path.resolve(dir, dirent.name);
        return dirent.isDirectory() ? getFiles(res) : res.endsWith(".js") ? [res] : [];
      });

    const files = getFiles(this.pluginDir);
    const results = await Promise.all(files.map((f) => this._loadPlugin(f)));
    const success = results.filter(Boolean).length;

    console.log(
      `${this.log.color(36, "┌──────────────────────────────────┐")}\n` +
      `${this.log.color(36, "│")}  ${this.log.color(32, `✓ Loaded: ${success}`.padEnd(15))} ${this.log.color(31, `✖ Failed: ${files.length - success}`.padEnd(13))} ${this.log.color(36, "│")}\n` +
      `${this.log.color(36, "└──────────────────────────────────┘")}`
    );
  }

  reloadCron() {
    this.acCloseTask?.stop();
    this.acOpenTask?.stop();
    this.acCloseTask = null;
    this.acOpenTask = null;

    if (!this.autoclose || !this.sock) return;

    const runAutoClose = (status, msg) => async () => {
      const groups = await getAutoCloseGroups();
      for (const g of groups) {
        try {
          await this.sock.groupSettingUpdate(g.jid, status);
          await this.sock.sendMessage(g.jid, { text: msg });
        } catch {}
      }
    };

    const tz = { scheduled: true, timezone: "Asia/Jakarta" };
    const closeExpr = cron.validate(this.ac_closeCron) ? this.ac_closeCron : "30 22 * * 1-5";
    const openExpr = cron.validate(this.ac_openCron) ? this.ac_openCron : "00 05 * * 1-5";
    if (closeExpr !== this.ac_closeCron) {
      this.log.warn("AUTOCLOSE", `Cron tutup tidak valid ("${this.ac_closeCron}"), fallback ke "${closeExpr}"`);
      this.ac_closeCron = closeExpr;
    }
    if (openExpr !== this.ac_openCron) {
      this.log.warn("AUTOCLOSE", `Cron buka tidak valid ("${this.ac_openCron}"), fallback ke "${openExpr}"`);
      this.ac_openCron = openExpr;
    }
    this.acCloseTask = cron.schedule(closeExpr, runAutoClose("announcement", "_Grup telah ditutup otomatis. Selamat beristirahat!_"), tz);
    this.acOpenTask = cron.schedule(openExpr, runAutoClose("not_announcement", "_Selamat pagi! Grup telah dibuka kembali. Selamat beraktivitas!_"), tz);
    this.log.info("AutoClose Cron Scheduler Reloaded");
  }

  async attach(sock, { reloadCron = true } = {}) {
    if (!sock) return;
    this.sock = sock;
    if (reloadCron) this.reloadCron();

    if (sock.__celHandlerAttached) return;
    sock.__celHandlerAttached = true;

    // Plugin attach hooks
    for (const [name, plugin] of this.plugins.entries()) {
      if (typeof plugin?.attach === "function") {
        try {
          await plugin.attach.call(this, sock, { handler: this });
        } catch (e) {
          this.log.error("ATTACH_ERROR", `${name}: ${e.message}`);
        }
      }
    }

    // Invalidate group cache on group updates
    sock.ev.on("groups.update", (updates) => {
      for (const u of updates || []) {
        if (u?.id) groupCache.delete(u.id);
      }
    });
    sock.ev.on("groups.upsert", (groups) => {
      for (const g of groups || []) {
        if (g?.id) groupCache.delete(g.id);
      }
    });

    // Group Participant Update (invalidate cache on role/membership changes + Welcome/Goodbye)
    sock.ev.on("group-participants.update", async ({ id, participants, action }) => {
      try {
        if (id) groupCache.delete(id);
        if (action !== "add" && action !== "remove") return;

        const settings = await getGroupSettings(id);
        if (!settings?.isWhitelist) return;
        const needsAnnounce = (action === "add" && settings.welcome && this.welcome) || (action === "remove" && settings.goodbye && this.goodbye);
        if (!needsAnnounce) return;

        const metadata = await sock.groupMetadata(id).catch(() => ({ subject: "Grup" }));
        if (metadata?.participants) {
          metadata._cachedAt = Date.now();
          groupCache.set(id, metadata);
        }

        for (const jid of participants) {
          const rawJid = typeof jid === "string" ? jid : jid?.id || jid?.jid;
          if (!rawJid) continue;

          const finalJid = rawJid.endsWith("@lid") ? (await getLidMapping(rawJid)) || rawJid : rawJid;
          const mentionTag = `@${finalJid.split("@")[0]}`;

          let text =
            action === "add" && settings.welcome && this.welcome
              ? settings.welcomeText
              : action === "remove" && settings.goodbye && this.goodbye
                ? settings.goodbyeText
                : null;
          if (!text) continue;

          text = text.replace(/@pushname/g, mentionTag).replace(/@gcname/g, metadata.subject);
          const pfpUrl = await sock.profilePictureUrl(finalJid, "image").catch(() => config.thumbnailUrl || "https://i.ibb.co/3pYpxJp/profile.png");

          await sock.sendMessage(id, { image: { url: pfpUrl }, caption: text, mentions: [finalJid] }).catch(() =>
            sock.sendMessage(id, { text, mentions: [finalJid] })
          );
        }
      } catch (e) {
        this.log.error("GP_UPDATE_ERR", e.message);
      }
    });

    // Auto Reject Call Listener
    sock.ev.on("call", async (calls) => {
      if (!this.autoreject) return;
      for (const call of calls) {
        if (call.status === "offer") {
          this.log.warn("AUTO_REJECT", `Menolak panggilan masuk dari ${call.from} (${call.id})`);
          await sock.rejectCall(call.id, call.from).catch(() => {});
        }
      }
    });

    // Main Message Handler
    sock.ev.on("messages.upsert", async (upsert) => {
      for (const rawMsg of upsert.messages || []) {
        try {
          if (!isThreatRawMessage(rawMsg)) saveViewOnceMessage(rawMsg);
        } catch {}
      }

      if (upsert.type !== "notify") return;

      for (const rawMsg of upsert.messages || []) {
        try {
          await this._handleIncomingMessage(sock, rawMsg);
        } catch (errMsg) {
          this.log.error("MSG_UPSERT_ERR", errMsg?.message || String(errMsg));
        }
      }
    });
  }

  async _handleIncomingMessage(sock, rawMsg) {
    // Antidelete check: protocol revocation (pesan ditarik)
    const proto = rawMsg.message?.protocolMessage;
    if (proto && (proto.type === 0 || proto.type === "REVOKE")) {
      try {
        const targetId = proto.key?.id;
        const fromJid = rawMsg.key?.remoteJid;
        if (targetId && fromJid?.endsWith("@g.us")) {
          const settings = await getGroupSettings(fromJid);
          if (settings?.antidelete) {
            const deletedRaw = getRawMessageFromStoreById(targetId);
            const deletedContent = deletedRaw?.message || getMessageFromStoreById(targetId);
            const idsOf = (key) => [key?.participant, key?.participantAlt].map(normJid).filter(Boolean);
            const deleterIds = idsOf(rawMsg.key);
            const authorIds = idsOf(deletedRaw?.key?.participant ? deletedRaw.key : proto.key);
            // Pesan yang dihapus admin tidak boleh dimunculkan lagi.
            const selfDeleted = authorIds.length ? authorIds.some((id) => deleterIds.includes(id)) : Boolean(proto.key.fromMe);
            if (deletedContent && selfDeleted) {
              const sender = deletedRaw?.key?.participant || deletedRaw?.participant || rawMsg.key?.participant || "";
              const senderNum = sender.split("@")[0].replace(/[^0-9]/g, "");
              const textContent =
                deletedContent.conversation ||
                deletedContent.extendedTextMessage?.text ||
                deletedContent.imageMessage?.caption ||
                deletedContent.videoMessage?.caption ||
                "";

              const headerMsg = [
                "🗑️ *PESAN TERHAPUS TERDETEKSI*",
                "> Pesan yang ditarik berhasil dipulihkan oleh sistem Anti-Delete.",
                "",
                `• *Pengirim:* @${senderNum || "Member"}`,
                `• *Waktu:* ${new Date().toLocaleTimeString("id-ID")}`,
              ];

              if (textContent) {
                headerMsg.push("", `• *Isi Pesan:*`, `> ${textContent}`);
              }

              await sock
                .sendMessage(
                  fromJid,
                  {
                    text: headerMsg.join("\n"),
                    mentions: sender ? [sender] : [],
                  },
                  { quoted: rawMsg }
                )
                .catch(() => {});
            }
          }
        }
      } catch (errAntidelete) {
        console.error("[ANTIDELETE HANDLER ERROR]", errAntidelete);
      }
    }

    if (!rawMsg.message || rawMsg.message.protocolMessage) return;

    const dedupKey = rawMsg.key?.id ? `${rawMsg.key.remoteJid || ""}:${rawMsg.key.id}` : "";
    if (dedupKey) {
      if (this.processedMsgs.has(dedupKey)) return;
      this.processedMsgs.add(dedupKey);
    }

    const preThreat = isThreatRawMessage(rawMsg, { trackFlood: true });
    if (preThreat) {
      await enforceThreatAction({
        sock,
        handler: this,
        rawMsg,
        reason: preThreat,
        resolveGroupContextFn: resolveGroupDefenseContext,
      });
      return;
    }

    const m = await serialize(sock, rawMsg);
    if (!m) return;
    this.log.universal(m);

    m.isOwner = hasOwnerNumber([normJid(m.sender)]) || m.fromMe;

    const settings = m.isGroup ? await getGroupSettings(m.from) : null;

    if (
      await runDefender(m, {
        sock,
        handler: this,
        rawMsg,
        refreshAdminFn: refreshGroupAdminFlags,
        resolveGroupContextFn: resolveGroupDefenseContext,
      })
    ) {
      return;
    }

    // Muted Member Check: hapus pesan otomatis & blokir seluruh akses bot
    if (m.isGroup && !m.fromMe && !m.isOwner) {
      const muteCandidates = [
        normJid(m.sender),
        normJid(rawMsg.key?.participant),
        normJid(rawMsg.key?.participantAlt),
      ].filter(Boolean);
      if (isMemberMuted(m.from, muteCandidates)) {
        if (m.isBotAdmin) {
          await sock.sendMessage(m.from, { delete: m.key }).catch(() => {});
        }
        return;
      }
    }

    // Auto Read
    if (this.autoread && !m.fromMe && m.from !== "status@broadcast") {
      await sock.readMessages([m.key]).catch(() => {});
    }

    // Auto React
    if (this.autoreact && !m.fromMe && m.from !== "status@broadcast") {
      const emojis = ["✨", "👍", "🔥", "❤️", "🤖", "⭐", "🎉", "👏"];
      const randomEmoji = emojis[Math.floor(Math.random() * emojis.length)];
      await sock.sendMessage(m.from, { react: { text: randomEmoji, key: m.key } }).catch(() => {});
    }

    if (m.isGroup && m.sender) incrementGroupMessage(m.from, m.sender);

    // AFK Check (Return)
    if (m.sender) {
      const afkData = getAfk(m.sender, m.from);
      if (afkData) {
        deleteAfk(m.sender, m.from);
        sock
          .sendMessage(
            m.from,
            {
              text: `*AFK BERAKHIR*\n\n@${m.sender.split("@")[0]} telah kembali dari AFK setelah *${formatDuration(Date.now() - afkData.time)}*.\n*Alasan:* ${afkData.reason}`,
              mentions: [m.sender],
            },
            { quoted: m }
          )
          .catch(() => {});
      }
    }

    // AFK Check (Mentioned)
    const mentioned = [...new Set([...(m.mentionedJid || []), ...(m.quoted?.sender ? [m.quoted.sender] : [])])].slice(0, 50);
    for (const jid of mentioned) {
      const afkData = getAfk(jid, m.from);
      if (afkData) {
        sock
          .sendMessage(
            m.from,
            {
              text: `*Jangan Ganggu dulu!*\n> @${jid.split("@")[0]} sedang AFK sejak *${formatDuration(Date.now() - afkData.time)}* lalu.\n*Alasan:* ${afkData.reason}`,
              mentions: [jid],
            },
            { quoted: m }
          )
          .catch(() => {});
      }
    }

    // Plugin after hooks
    for (const [name, plugin] of this.plugins.entries()) {
      if (typeof plugin?.after === "function") {
        try {
          await plugin.after.call(this, m, { sock, handler: this });
        } catch (e) {
          this.log.error("AFTER_ERROR", `${name}: ${e.message}`);
        }
      }
    }

    // Plugin before hooks
    let stopExecution = false;
    for (const [name, plugin] of this.plugins.entries()) {
      if (typeof plugin?.before === "function") {
        try {
          const res = await plugin.before.call(this, m, {
            sock,
            handler: this,
            isOwner: m.isOwner,
            isBotAdmin: m.isBotAdmin,
            isAdmin: m.isAdmin,
          });
          if (res === true) {
            stopExecution = true;
            break;
          }
        } catch (e) {
          this.log.error("BEFORE_ERROR", `${name}: ${e.message}`);
        }
      }
    }
    if (stopExecution) return;

    // Mode Check
    if (!m.isOwner) {
      if (this.mode === "self") return;
      if (this.mode === "group" && !m.isGroup) return;
      if (this.mode === "private" && m.isGroup) return;
      if (this.mode === "groupwl" && (!m.isGroup || !settings?.isWhitelist)) return;
      if (this.mode === "userwl" && !(await isUserWhitelisted(m.sender))) return;
    }

    // Prefix & Command Parsing
    const sortedPrefixes = [...this.prefix].sort((a, b) => b.length - a.length);
    const usedPrefix = sortedPrefixes.find((p) => m.body?.startsWith(p));
    if (usedPrefix === undefined) return;

    const bodyNoPrefix = m.body.slice(usedPrefix.length).trim();
    const firstWsIdx = bodyNoPrefix.search(/\s/);
    const cmdName = (firstWsIdx === -1 ? bodyNoPrefix : bodyNoPrefix.slice(0, firstWsIdx)).toLowerCase();
    const rawQuery = firstWsIdx === -1 ? "" : bodyNoPrefix.slice(firstWsIdx).trim();
    const args = rawQuery ? rawQuery.split(/ +/).filter(Boolean) : [];
    const plugin = this.aliases.get(cmdName);

    if (plugin) {
      if (!m.isOwner) {
        const lastCmd = this.cooldowns.get(m.sender);
        if (lastCmd && Date.now() - lastCmd < this.cooldownMs) return;
        this.cooldowns.set(m.sender, Date.now());
      }

      m.prefix = usedPrefix;
      m.args = args;
      m.query = rawQuery;
      this.log.cmd(m, plugin);

      // Jalankan eksekusi command secara async non-blocking agar command lambat tidak menahan pesan lain di antrean
      void (async () => {
        try {
          if (m.isGroup && (!m.isBotAdmin || !m.isAdmin) && m._groupMetaCachedAt) {
            await refreshGroupAdminFlags(sock, m);
          }

          await plugin.exec(m, {
            sock,
            handler: this,
            command: cmdName,
            args: m.args,
            query: m.query,
            text: m.query,
            isAdmin: m.isAdmin,
            isBotAdmin: m.isBotAdmin,
            isOwner: m.isOwner,
          });
        } catch (e) {
          this.log.error("EXEC_ERROR", e?.message || String(e));
          await m.reply(res.error(e?.message || String(e))).catch(() => {});
        }
      })();
    }
  }
}

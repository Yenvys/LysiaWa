import os from "node:os";
import net from "node:net";
import { performance } from "node:perf_hooks";
import { isSponsorAuthorized } from "../../src/lib/sponsor/store.js";

const getGreeting = () => {
  const hour = parseInt(
    new Date().toLocaleTimeString("id-ID", { timeZone: "Asia/Jakarta", hour: "2-digit", hour12: false }),
    10
  );
  if (hour >= 5 && hour < 11) return "Selamat Pagi";
  if (hour >= 11 && hour < 15) return "Selamat Siang";
  if (hour >= 15 && hour < 18) return "Selamat Sore";
  return "Selamat Malam";
};

const readMore = String.fromCharCode(8206).repeat(4001);

const isPluginVisible = (plugin, m) => {
  const cat = (plugin?.category || "").toLowerCase();
  if (cat === "owner") return Boolean(m.isOwner);
  if (cat === "sponsor") return isSponsorAuthorized(m);
  return true;
};

const getCategoryNote = (cat) => {
  const key = String(cat || "").toLowerCase();
  if (key === "admin") return " _(Khusus Admin Grup)_";
  if (key === "owner") return " _(Khusus Owner)_";
  if (key === "sponsor") return " _(Khusus Owner)_";
  return "";
};

const getAccessLabel = (cat) => {
  const key = String(cat || "").toLowerCase();
  if (key === "admin") return "Admin Grup";
  if (key === "owner") return "Owner";
  if (key === "sponsor") return "Owner / Admin Sponsor";
  return "";
};

const sortCategories = (categories) =>
  [...categories].sort((a, b) => {
    const aBottom = String(a).toLowerCase() === "sponsor" ? 1 : 0;
    const bBottom = String(b).toLowerCase() === "sponsor" ? 1 : 0;
    if (aBottom !== bBottom) return aBottom - bBottom;
    return String(a).localeCompare(String(b));
  });

const getVisiblePlugins = (handler, m) =>
  Array.from(new Set(handler.plugins.values())).filter(
    (p) => p?.cmd && isPluginVisible(p, m)
  );

const groupPluginsByCategory = (plugins) => {
  const map = {};
  for (const p of plugins) {
    if (!p.cmd) continue;
    const cat = p.category || "Lainnya";
    if (!map[cat]) map[cat] = [];
    map[cat].push(p);
  }
  return map;
};

const formatBytes = (bytes) => {
  if (!bytes) return "0 B";
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  return `${(bytes / 1024 ** i).toFixed(2)} ${["B", "KB", "MB", "GB", "TB"][i]}`;
};

const formatUptime = (seconds) => {
  const s = Math.floor(seconds);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return [d && `${d} hari`, h && `${h} jam`, m && `${m} menit`, `${sec} detik`].filter(Boolean).join(" ");
};

const menu = {
  cmd: ["menu", "help", "h"],
  category: "system",
  desc: "Menampilkan daftar menu perintah bot",
  exec: async (m, { sock, handler, query }) => {
    const prefix = typeof m.prefix === "string" ? m.prefix : (handler.prefix?.[0] ?? "");
    const displayPrefix = handler.prefix?.filter(Boolean).join(" ") || (prefix || "none");
    const q = (query || "").trim().toLowerCase();
    const visiblePlugins = getVisiblePlugins(handler, m);

    if (q === "cat" || q === "category") {
      const categories = sortCategories(new Set(visiblePlugins.map((p) => p.category || "Lainnya")));
      const text = `*♯ CATEGORY LIST*\n${categories.map((c) => `> ♯${c}${getCategoryNote(c)}`).join("\n")}\n\n_Tip: Gunakan ${prefix ? `${prefix}menu` : "menu"} <category> untuk melihat command di dalam category._`;
      return m.reply(text);
    }

    if (q === "alias" || q === "aliases") {
      const catMap = groupPluginsByCategory(visiblePlugins);

      let text = `*♯ ALIAS MENU*\n> MODE : ${handler.mode.toUpperCase()}\n> PREFIX : | ${displayPrefix} |\n> TOTAL : ${visiblePlugins.length} Commands\n${readMore}\n`;
      for (const cat of sortCategories(Object.keys(catMap))) {
        text += `\n*♯ ${prefix ? `${prefix}menu` : "menu"} ${cat.toLowerCase()}*${getCategoryNote(cat)}\n`;
        const sorted = catMap[cat].sort((a, b) => (Array.isArray(a.cmd) ? a.cmd[0] : a.cmd).localeCompare(Array.isArray(b.cmd) ? b.cmd[0] : b.cmd));
        for (const p of sorted) {
          const name = Array.isArray(p.cmd) ? p.cmd[0] : p.cmd;
          const aliases = Array.isArray(p.cmd) ? p.cmd.slice(1) : [];
          text += aliases.length ? `> ${prefix}${name} ${aliases.map((a) => `\`${a}\``).join(", ")}\n` : `> ${prefix}${name}\n`;
        }
      }
      return m.reply(`${text.trim()}\n\n_Tip: Gunakan ${prefix ? `${prefix}menu` : "menu"} <command> untuk melihat detail command._`);
    }

    if (q) {
      const catPlugins = visiblePlugins.filter(
        (p) => (p.category || "Lainnya").toLowerCase() === q
      );
      if (catPlugins.length) {
        let text = `*♯ ${prefix ? `${prefix}menu` : "menu"} ${q}*${getCategoryNote(q)}\n`;
        const sorted = catPlugins.sort((a, b) => (Array.isArray(a.cmd) ? a.cmd[0] : a.cmd).localeCompare(Array.isArray(b.cmd) ? b.cmd[0] : b.cmd));
        for (const p of sorted) {
          const name = Array.isArray(p.cmd) ? p.cmd[0] : p.cmd;
          text += `> ${prefix}${name}\n`;
        }
        return m.reply(text.trim());
      }

      const plugin = handler.aliases.get(q);
      if (plugin && isPluginVisible(plugin, m)) {
        const name = Array.isArray(plugin.cmd) ? plugin.cmd[0] : plugin.cmd;
        const alias = Array.isArray(plugin.cmd) ? plugin.cmd.join(", ") : "-";
        const access = getAccessLabel(plugin.category);
        const accessLine = access ? `\n> Akses : ${access}` : "";
        return m.reply(
          `*♯ COMMAND DETAILS*\n> Command : ${name}\n> Alias : ${alias}\n> Category : ${plugin.category || "Lainnya"}${accessLine}\n> Desc : ${plugin.desc || "Tidak ada deskripsi."}\n\n_Tip: Gunakan *${prefix ? `${prefix}menu` : "menu"}* untuk melihat semua menu._`
        );
      }

      return m.reply(`_Command atau Kategori dengan nama *"${query}"* tidak ditemukan!_`);
    }

    const catMap = groupPluginsByCategory(visiblePlugins);
    const userDisplay = m.pushName && m.pushName !== "Unknown" ? `*${m.pushName.trim()}*` : "there";
    const menuCmd = prefix ? `${prefix}menu` : "menu";

    let menuText = `*♯ Lysia Menu*\n> Hii ${userDisplay} 👋 ${getGreeting()}, I'm *Lysia*.\n\n*♯ Information*\n> Mode : ${handler.mode.toUpperCase()}\n> Prefix : | ${displayPrefix} |\n> Total : ${visiblePlugins.length} Commands\n> Runtime : ${formatUptime(process.uptime())}\n\n_Ketik ${menuCmd} <kategori> untuk filter, atau baca selengkapnya ↓_\n${readMore}\n`;
    for (const cat of sortCategories(Object.keys(catMap))) {
      menuText += `\n*♯ ${menuCmd} ${cat.toLowerCase()}*${getCategoryNote(cat)}\n`;
      const sorted = catMap[cat].sort((a, b) => (Array.isArray(a.cmd) ? a.cmd[0] : a.cmd).localeCompare(Array.isArray(b.cmd) ? b.cmd[0] : b.cmd));
      for (const p of sorted) {
        const name = Array.isArray(p.cmd) ? p.cmd[0] : p.cmd;
        menuText += `> ${prefix}${name}\n`;
      }
    }

    menuText += `\n_Tip: Gunakan ${menuCmd} <command> untuk detail command._`;
    await m.reply(menuText.trim());
  },
};

const info = {
  cmd: ["stats", "info", "i"],
  category: "system",
  desc: "Menampilkan informasi detail spesifikasi bot",
  exec: async (m) => {
    const totalMem = os.totalmem();
    const usedMem = totalMem - os.freemem();
    const cpus = os.cpus();

    const infoText = `*♯ SYSTEM STATS*
> Hostname : ${os.hostname()}
> OS : ${os.type()} ${os.release()}
> Platform : ${os.platform()}
> OS Uptime : ${formatUptime(os.uptime())}
*♯ CPU & MEMORY*
> CPU Model : ${cpus[0]?.model?.trim() || "Unknown"}
> CPU Cores : ${cpus.length} core(s)
> RAM Total : ${formatBytes(totalMem)}
> RAM Used : ${formatBytes(usedMem)}
> Mem Usage : ${formatBytes(process.memoryUsage().rss)}
*♯ RUNTIME*
> Node.js : ${process.version}
> V8 Engine : ${process.versions.v8}
> Bot Time : ${formatUptime(process.uptime())}`.trim();

    await m.reply(infoText);
  },
};

const ping = {
  cmd: ["ping", "p", "tes"],
  category: "system",
  desc: "Cek respon bot dan latensi jaringan WhatsApp",
  exec: async (m, { sock }) => {
    const startNet = performance.now();

    const checkNet = () =>
      new Promise((resolve) => {
        const socket = new net.Socket();
        socket.setTimeout(2000);
        socket.connect(443, "g.whatsapp.net", () => {
          const lat = performance.now() - startNet;
          socket.destroy();
          resolve(`${lat.toFixed(0)}ms`);
        });
        socket.on("error", () => {
          socket.destroy();
          resolve("Error");
        });
        socket.on("timeout", () => {
          socket.destroy();
          resolve("Timeout");
        });
      });

    const netLatency = await checkNet();
    const startMsg = performance.now();
    const pingMsg = await sock.sendMessage(
      m.from,
      { text: `*Koneksi wea: ${netLatency}*\n*respon: Measuring..*` },
      { quoted: m }
    );

    const rtt = (performance.now() - startMsg).toFixed(0);
    await sock.sendMessage(m.from, {
      text: `*Koneksi wea: ${netLatency}*\n*respon latency: ${rtt}ms*`,
      edit: pingMsg.key,
    });
  },
};

export default [menu, info, ping];

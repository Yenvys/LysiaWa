import UserRPG, { getContactDisplayName, resolveRpgJid } from "../../src/rpg/schema.js";
import { formatYen } from "../../src/rpg/core.js";
import { getPortfolioSummary, getStockMarket } from "../../src/rpg/marketData.js";
import { res } from "../../src/response.js";
import { normJid } from "../../src/utils.js";

const leaderboard = {
  cmd: ["top", "lb", "leaderboard"],
  category: "rpg",
  desc: "Melihat peringkat pemain RPG terkaya atau level tertinggi",
  exec: async (m, { sock, args }) => {
    try {
      const pfx = m.prefix ?? ".";
      const tokens = args.map((a) => String(a).toLowerCase());
      const mode = tokens.some((t) => ["level", "lv", "lvl", "xp", "exp"].includes(t)) ? "level" : "wealth";
      const forceGlobal = tokens.some((t) => ["global", "all", "server"].includes(t));

      let users = await UserRPG.findAll();
      if (!users.length) {
        return m.reply(`_Belum ada pemain RPG terdaftar. Ketik *${pfx}daftar* untuk memulai!_`);
      }

      let scopeLabel = "Global";
      if (m.isGroup && !forceGlobal) {
        const meta = await sock.groupMetadata(m.from).catch(() => null);
        if (meta?.participants?.length) {
          const memberNums = new Set(
            meta.participants.flatMap((p) => {
              const ids = [p.id, p.phoneNumber, p.lid].filter(Boolean);
              return ids.map((id) => normJid(resolveRpgJid(id))).filter(Boolean);
            })
          );
          const groupUsers = users.filter((u) => memberNums.has(normJid(u.noWa)));
          if (groupUsers.length) {
            users = groupUsers;
            scopeLabel = meta.subject || "Grup Ini";
          }
        }
      }

      const market = getStockMarket().stocks;
      const ranked = users.map((u) => {
        const porto = getPortfolioSummary(u.stocks, market);
        const totalWealth = (Number(u.yen) || 0) + (Number(u.bank) || 0) + porto.totalValue;
        return { user: u, totalWealth, stockValue: porto.totalValue };
      });

      if (mode === "level") {
        ranked.sort((a, b) => (b.user.level - a.user.level) || (b.user.exp - a.user.exp) || (b.totalWealth - a.totalWealth));
      } else {
        ranked.sort((a, b) => (b.totalWealth - a.totalWealth) || (b.user.level - a.user.level));
      }

      const top10 = ranked.slice(0, 10);
      const medals = ["🥇", "🥈", "🥉"];
      const mentions = [];
      const title = mode === "level" ? "LEADERBOARD LEVEL & KARIER" : "LEADERBOARD SULTAN";

      let teks = `『 🏆 *${title}* 』\n> 📍 *Lingkup:* ${scopeLabel}\n\n`;
      top10.forEach((entry, idx) => {
        const { user, totalWealth } = entry;
        const badge = medals[idx] || `*${idx + 1}.*`;
        const isSelf = normJid(user.noWa) === normJid(m.sender);
        const label = m.isGroup ? `@${normJid(user.noWa)}` : getContactDisplayName(user.noWa);
        if (m.isGroup) mentions.push(user.noWa);

        if (mode === "level") {
          teks += `${badge} ${label}${isSelf ? " *(Kamu)*" : ""}\n> 🆙 Lv.${user.level} (${user.exp} XP) • 💼 ${user.pekerjaan}\n`;
        } else {
          teks += `${badge} ${label}${isSelf ? " *(Kamu)*" : ""}\n> 💰 Total: *${formatYen(totalWealth)}* • 🆙 Lv.${user.level}\n`;
        }
      });

      const myIdx = ranked.findIndex((r) => normJid(r.user.noWa) === normJid(m.sender));
      if (myIdx >= 0) {
        const mine = ranked[myIdx];
        teks += `\n───────────────────\n> 📌 *Peringkatmu:* #${myIdx + 1} dari ${ranked.length} pemain`;
        if (mode === "wealth") teks += ` (${formatYen(mine.totalWealth)})`;
        else teks += ` (Lv.${mine.user.level})`;
      }

      teks += `\n\n_Tip: \`${pfx}top level\` untuk urutan level, \`${pfx}top global\` untuk seluruh server._`;
      return m.reply(teks.trim(), mentions.length ? { mentions } : {});
    } catch (err) {
      console.error("[RPG_TOP_ERR]", err);
      return m.reply(res.error("Gagal memuat leaderboard RPG."));
    }
  },
};

export default leaderboard;

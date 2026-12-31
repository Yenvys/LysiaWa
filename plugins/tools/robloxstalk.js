import axios from "axios";
import { res } from "../../src/response.js";

const http = axios.create({ timeout: 12000 });

const safeGet = (url) => http.get(url).then((r) => r.data).catch(() => null);
const safePost = (url, body) => http.post(url, body).then((r) => r.data).catch(() => null);

function formatPresence(presence) {
  if (!presence) return "Tidak diketahui";
  const labels = { 0: "Offline", 1: "Online", 2: "In Game", 3: "In Studio" };
  const label = labels[presence.userPresenceType] ?? String(presence.userPresenceType ?? "-");
  const loc = presence.lastLocation || "-";
  return `${label} (${loc})`;
}

const robloxstalk = {
  cmd: ["robloxstalk", "rblxstalk", "rbxstalk", "stalkroblox", "stalkrbx"],
  category: "tools",
  desc: "Stalk profil akun Roblox berdasarkan username",
  exec: async (m, { sock, args, query, command }) => {
    const username = (args[0] || query || "").trim();
    if (!username) {
      return m.reply(
        res.format(
          m.prefix,
          `${command} <username>`,
          "Linkmon99",
          "Masukkan username Roblox yang ingin dicek.",
          "Stalk Profil Akun Roblox"
        )
      );
    }

    await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } }).catch(() => {});

    try {
      const search = await safeGet(
        `https://users.roblox.com/v1/users/search?keyword=${encodeURIComponent(username)}&limit=10`
      );
      const found = search?.data?.[0];
      if (!found?.id) {
        await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } }).catch(() => {});
        return m.reply(res.empty(`Username *${username}* tidak ditemukan di Roblox.`));
      }

      const uid = found.id;
      const [detail, avatar, followers, following, friends, groups, games, badges, inventory, presence] =
        await Promise.all([
          safeGet(`https://users.roblox.com/v1/users/${uid}`),
          safeGet(`https://thumbnails.roblox.com/v1/users/avatar?userIds=${uid}&size=420x420&format=Png`),
          safeGet(`https://friends.roblox.com/v1/users/${uid}/followers/count`),
          safeGet(`https://friends.roblox.com/v1/users/${uid}/followings/count`),
          safeGet(`https://friends.roblox.com/v1/users/${uid}/friends/count`),
          safeGet(`https://groups.roblox.com/v2/users/${uid}/groups/roles`),
          safeGet(`https://games.roblox.com/v2/users/${uid}/games?limit=50`),
          safeGet(`https://badges.roblox.com/v1/users/${uid}/badges?limit=50`),
          safeGet(`https://inventory.roblox.com/v1/users/${uid}/assets/collectibles?limit=50`),
          safePost("https://presence.roblox.com/v1/presence/users", { userIds: [uid] }),
        ]);

      const nama = detail?.name || found.name || username;
      const display = detail?.displayName || found.displayName || "-";
      const created = detail?.created ? detail.created.slice(0, 10) : "-";
      const bio = (detail?.description || "").trim().slice(0, 300) || "-";
      const avatarUrl = avatar?.data?.[0]?.imageUrl || "";

      const topGroups = (groups?.data || [])
        .slice(0, 5)
        .map((g) => `  • ${g.group?.name || "-"} (${g.role?.name || "-"})`)
        .join("\n") || "  • -";

      const topGames = (games?.data || [])
        .slice(0, 5)
        .map((g) => `  • ${g.name || "-"} (${Number(g.placeVisits || 0).toLocaleString("id-ID")} visits)`)
        .join("\n") || "  • -";

      const topBadges = (badges?.data || [])
        .slice(0, 5)
        .map((b) => `  • ${b.name || "-"}`)
        .join("\n") || "  • -";

      const invItems = Array.isArray(inventory?.data) ? inventory.data : null;
      const topInv = invItems
        ? invItems.slice(0, 5).map((it) => `  • ${it.name || "-"} (RAP ${it.recentAveragePrice ?? 0})`).join("\n") || "  • -"
        : "  • Private / tidak tersedia";

      const caption =
        `🎮 *ROBLOX STALK*\n\n` +
        `*PROFILE*\n` +
        `> *ID:* ${uid}\n` +
        `> *Username:* ${nama}\n` +
        `> *Display:* ${display}\n` +
        `> *Verified:* ${found.hasVerifiedBadge ? "Ya" : "Tidak"}\n` +
        `> *Banned:* ${detail?.isBanned ? "Ya" : "Tidak"}\n` +
        `> *Created:* ${created}\n\n` +
        `*SOCIAL & PRESENCE*\n` +
        `> *Friends:* ${friends?.count ?? 0} | *Followers:* ${followers?.count ?? 0} | *Following:* ${following?.count ?? 0}\n` +
        `> *Status:* ${formatPresence(presence?.userPresences?.[0])}\n\n` +
        `*Bio:* ${bio}\n\n` +
        `*Groups (${groups?.data?.length ?? 0}):*\n${topGroups}\n` +
        `*Games (${games?.data?.length ?? 0}):*\n${topGames}\n` +
        `*Badges (${badges?.data?.length ?? 0}):*\n${topBadges}\n` +
        `*Collectibles:*\n${topInv}\n\n` +
        `🔗 https://www.roblox.com/users/${uid}/profile`;

      await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } }).catch(() => {});
      if (avatarUrl) {
        return sock.sendMessage(m.from, { image: { url: avatarUrl }, caption }, { quoted: m });
      }
      return m.reply(caption);
    } catch (err) {
      await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } }).catch(() => {});
      return m.reply(res.error(`Gagal mengambil profil Roblox: ${err.message}`));
    }
  },
};

export default robloxstalk;

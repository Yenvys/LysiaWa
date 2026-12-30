import { muteGroupMember } from "../../src/database.js";
import { hasOwnerNumber } from "../../src/defender.js";
import { res } from "../../src/response.js";
import { normJid, resolveTargets } from "../../src/utils.js";
import { resolveMemberEntries, replyMutedList } from "../../src/lib/moderation.js";
import { unmutePlugin } from "./unmute.js";
import { mutelistPlugin } from "./mutelist.js";

const mutePlugin = {
  cmd: ["mute", "bisukan"],
  category: "admin",
  desc: "Mute member grup (tidak bisa memakai bot & pesan dihapus otomatis)",
  exec: async (m, { sock, args, command }) => {
    if (!m.isGroup) return m.reply(res.group);
    if (!m.isOwner && !m.isAdmin) return m.reply(res.admin);

    if ((args[0] || "").toLowerCase() === "list") return replyMutedList(m);
    if (!m.isBotAdmin) return m.reply(res.botAdmin);

    const rawTargets = resolveTargets(m, m.query);
    if (!rawTargets.length) {
      return m.reply(
        res.format(
          m.prefix,
          `${command} <@tag/reply/nomor | off | list>`,
          ["@user", "off @user (batalkan mute)", "list (daftar member di-mute)"],
          "Member yang di-mute tidak dapat menggunakan bot dan setiap pesan yang dikirim akan dihapus otomatis. Alias `.unmute` & `.mutelist` tetap jalan.",
          "Mute & Unmute Member Grup"
        )
      );
    }

    const botNum = normJid(sock.user?.id);
    const botLid = normJid(sock.user?.lid);
    const { entries } = await resolveMemberEntries(sock, m.from, rawTargets);

    const mutedNow = [];
    const skipped = [];

    for (const entry of entries) {
      const isBot = entry.allKnownIds.some((id) => id === botNum || id === botLid);
      const isOwnerTarget = hasOwnerNumber(entry.allKnownIds);
      if (isBot || isOwnerTarget) {
        skipped.push(`@${entry.canonicalId} (bot/owner)`);
        continue;
      }
      if (entry.isGroupAdmin && !m.isOwner) {
        skipped.push(`@${entry.canonicalId} (admin grup)`);
        continue;
      }

      muteGroupMember(m.from, entry.canonicalId, normJid(m.sender));
      mutedNow.push(entry);
    }

    if (!mutedNow.length) {
      return m.reply(res.warn(`Tidak ada target yang bisa di-mute.\n> Dilewati: ${skipped.join(", ") || "-"}`), {
        mentions: entries.map((e) => e.mentionJid),
      });
    }

    await m.react("🔇");
    const tags = mutedNow.map((e) => `@${e.canonicalId}`).join(", ");
    const skipNote = skipped.length ? `\n> Dilewati: ${skipped.join(", ")}` : "";
    return m.reply(
      res.success(`${tags} telah di-mute di grup ini.\n> Akses bot diblokir dan pesan baru akan dihapus otomatis.${skipNote}`),
      { mentions: mutedNow.map((e) => e.mentionJid) }
    );
  },
};

const muteRouterPlugin = {
  cmd: ["mute", "bisukan", "unmute", "unbisukan", "mutelist", "listmute"],
  category: "admin",
  desc: "Mute/unmute member grup dan lihat daftar member di-mute",
  exec: async (m, ctx) => {
    const cmd = String(ctx.command || "mute").toLowerCase();
    if (cmd === "unmute" || cmd === "unbisukan") return unmutePlugin.exec(m, ctx);
    if (cmd === "mutelist" || cmd === "listmute") return mutelistPlugin.exec(m, ctx);

    const args = ctx.args || [];
    const sub = (args[0] || "").toLowerCase();
    if (sub === "off" || sub === "unmute" || sub === "del" || sub === "hapus") {
      const restArgs = args.slice(1);
      const restText = restArgs.join(" ");
      return unmutePlugin.exec(m, { ...ctx, args: restArgs, text: restText, query: restText, command: "unmute" });
    }

    return mutePlugin.exec(m, ctx);
  },
};

export default muteRouterPlugin;

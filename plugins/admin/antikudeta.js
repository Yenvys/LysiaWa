import { getGroupSettings, updateGroupSettings } from "../../src/database.js";
import { hasOwnerNumber } from "../../src/defender.js";
import { res } from "../../src/response.js";
import { normJid } from "../../src/utils.js";
import { checkAdminFlag, collectBotNums, collectParticipantNums } from "../../src/lib/groupRole.js";

const raidTracker = new Map();
const KUDETA_CMD_REGEX = /^[./!#]\s*(kudeta|kudet|kickall|kicksemua|bantai|ratain|culikall)\b/i;

function setupParticipantListener(sock) {
  if (sock.__antiKudetaAttached) return;
  sock.__antiKudetaAttached = true;

  sock.ev.on("group-participants.update", async (update) => {
    try {
      const { id: groupJid, author, authorPn, participants = [], action } = update || {};
      if (!groupJid?.endsWith("@g.us") || !["remove", "demote"].includes(action) || !author) return;

      const settings = getGroupSettings(groupJid);
      if (!settings?.antikudeta) return;

      const botNums = await collectBotNums(sock);
      const authorNum = normJid(author);
      const authorNums = await collectParticipantNums(sock, { id: author, phoneNumber: authorPn });
      if (!authorNum || [...authorNums].some((n) => botNums.has(n)) || hasOwnerNumber(authorNums)) return;

      const participantJids = participants
        .map((p) => (typeof p === "string" ? p : p?.id || p?.jid || ""))
        .filter(Boolean);
      const affected = participantJids.filter((jid) => !authorNums.has(normJid(jid)));
      if (!affected.length) return;

      const meta = await sock.groupMetadata(groupJid).catch(() => null);
      let botIsAdmin = false;
      for (const p of meta?.participants || []) {
        if (!checkAdminFlag(p)) continue;
        const pNums = await collectParticipantNums(sock, p);
        if ([...pNums].some((n) => botNums.has(n))) {
          botIsAdmin = true;
          break;
        }
      }
      if (!botIsAdmin) return;

      const now = Date.now();
      for (const [k, tsList] of raidTracker.entries()) {
        const fresh = tsList.filter((t) => now - t < 60000);
        if (fresh.length) raidTracker.set(k, fresh);
        else raidTracker.delete(k);
      }

      const events = (raidTracker.get(groupJid) || []).filter((t) => now - t < 10000);
      events.push(now);
      raidTracker.set(groupJid, events);

      await sock.groupParticipantsUpdate(groupJid, [author], "remove").catch(() => {});
      if (action === "remove" && affected.length > 0) {
        await sock.groupParticipantsUpdate(groupJid, affected, "add").catch(() => {});
      }

      if (events.length >= 2) {
        const otherAdmins = [];
        for (const p of meta.participants || []) {
          if (!checkAdminFlag(p)) continue;
          const pNums = await collectParticipantNums(sock, p);
          const isBot = [...pNums].some((n) => botNums.has(n));
          if (!isBot && !hasOwnerNumber(pNums) && !pNums.has(authorNum)) {
            otherAdmins.push(p.id);
          }
        }

        if (otherAdmins.length > 0) {
          await sock.groupParticipantsUpdate(groupJid, otherAdmins, "demote").catch(() => {});
        }
      }

      await sock.sendMessage(groupJid, {
        text: `*ANTI-KUDETA / ANTI-KICK-ALL*\n@${authorNum} dikeluarkan karena melakukan *${action}* tanpa izin Owner.`,
        mentions: [author],
      });
    } catch (err) {
      console.error("[ANTI-KUDETA ERROR]", err.message);
    }
  });
}

export const antiKudetaPlugin = {
  cmd: ["antikudeta", "kudeta"],
  category: "admin",
  desc: "Mengaktifkan/menonaktifkan sistem keamanan anti-kudeta dan anti-kickall grup",
  exec: async (m, { args, command }) => {
    if (!m.isGroup) return m.reply(res.group);
    if (!m.isOwner && !m.isAdmin) return m.reply(res.admin);

    const sub = (args[0] || "").toLowerCase();
    const current = Boolean(getGroupSettings(m.from).antikudeta);

    if (["on", "enable", "1"].includes(sub)) {
      if (current) return m.reply(res.warn("Fitur *Anti-Kudeta* sudah aktif di grup ini."));
      updateGroupSettings(m.from, "antikudeta", 1);
      await m.react("✅").catch(() => {});
      return m.reply(
        res.success(
          "Fitur *Anti-Kudeta* berhasil diaktifkan di grup ini.\n" +
            "> Admin selain Owner yang melakukan kick/demote akan otomatis dikeluarkan dan target dikembalikan."
        )
      );
    }

    if (["off", "disable", "0"].includes(sub)) {
      if (!current) return m.reply(res.warn("Fitur *Anti-Kudeta* sudah nonaktif di grup ini."));
      updateGroupSettings(m.from, "antikudeta", 0);
      await m.react("✅").catch(() => {});
      return m.reply(res.success("Fitur *Anti-Kudeta* berhasil dinonaktifkan di grup ini."));
    }

    return m.reply(
      res.format(
        m.prefix,
        `${command} <on/off>`,
        ["on", "off"],
        `Status saat ini: *${current ? "AKTIF" : "NONAKTIF"}*\n` +
          `• Mendeteksi perintah terlarang ber-prefix (.kudeta, .kickall, .bantai, .ratain)\n` +
          `• Mengeluarkan admin non-owner yang melakukan kick/demote tanpa izin\n` +
          `• Mengunci (demote) admin lain jika terjadi raid massal (>= 2 tindakan / 10 detik)`,
        "Sistem Proteksi Anti-Kudeta Grup"
      )
    );
  },
  attach: async (sock) => {
    setupParticipantListener(sock);
  },
  before: async (m, { sock, isOwner, isBotAdmin, isAdmin }) => {
    if (!sock) return false;
    setupParticipantListener(sock);

    if (m?.isGroup && !m.fromMe && !isOwner && !isAdmin && isBotAdmin) {
      if (!getGroupSettings(m.from)?.antikudeta) return false;
      const body = String(m.body || m.text || "").trim();
      if (KUDETA_CMD_REGEX.test(body)) {
        try {
          await sock.groupParticipantsUpdate(m.from, [m.sender], "remove");
          await sock.sendMessage(m.from, {
            text: `*ANTI-KUDETA*\n@${normJid(m.sender)} dikeluarkan karena mencoba menjalankan perintah terlarang.`,
            mentions: [m.sender],
          });
        } catch (err) {
          console.error("[ANTI-KUDETA CMD ERROR]", err.message);
        }
        return true;
      }
    }
    return false;
  },
};

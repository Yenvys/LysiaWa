import { proto } from "baileys";
import { config } from "../../src/config.js";
import { getGroupSettings, updateGroupSettings } from "../../src/database.js";
import { groupCache } from "../../src/helper.js";
import { res } from "../../src/response.js";
import * as serializeMod from "../../src/serialize.js";
import { normJid, resolveTargets } from "../../src/utils.js";

const checkAdminFlag = (p) =>
  typeof serializeMod.isParticipantAdmin === "function"
    ? serializeMod.isParticipantAdmin(p)
    : p?.admin === "admin" || p?.admin === "superadmin" || Boolean(p?.isAdmin || p?.isSuperAdmin);

const collectBotNums = async (sock) => {
  if (typeof serializeMod.resolveBotIdentifiers === "function") {
    return serializeMod.resolveBotIdentifiers(sock);
  }
  const me = sock?.authState?.creds?.me;
  return new Set([sock?.user?.id, sock?.user?.lid, me?.id, me?.lid].map(normJid).filter(Boolean));
};

const collectParticipantNums = async (sock, p) => {
  if (typeof serializeMod.resolveParticipantIdentifiers === "function") {
    return serializeMod.resolveParticipantIdentifiers(sock, p);
  }
  return new Set([p?.id, p?.jid, p?.phoneNumber, p?.lid].map(normJid).filter(Boolean));
};

const raidTracker = new Map();
const KUDETA_CMD_REGEX = /^[./!#]\s*(kudeta|kudet|kickall|kicksemua|bantai|ratain|culikall)\b/i;

const isOwnerJid = (jid) => {
  const num = normJid(jid);
  const owners = Array.isArray(config.ownerNumbers) ? config.ownerNumbers : [];
  return owners.some((o) => normJid(o) === num);
};

const resolveRoleTargets = async (sock, m, rawTargets) => {
  if (typeof serializeMod.resolveGroupTargetJids === "function") {
    return serializeMod.resolveGroupTargetJids(sock, m.from, rawTargets, { quoted: m.quoted });
  }
  return rawTargets;
};

function createRolePlugin(action, cmd, desc, promptNote, successVerb, failPrefix) {
  return {
    cmd,
    category: "admin",
    desc,
    exec: async (m, { sock, query, command }) => {
      if (!m.isGroup) return m.reply(res.group);
      if (!m.isOwner && !m.isAdmin) return m.reply(res.admin);
      if (!m.isBotAdmin) return m.reply(res.botAdmin);

      const rawTargets = resolveTargets(m, query);
      if (!rawTargets.length) {
        return m.reply(
          res.format(
            m.prefix,
            `${command} <@tag / reply>`,
            ["@user", "(reply pesan target)"],
            "Tag atau balas pesan member yang ingin diubah jabatannya.",
            promptNote
          )
        );
      }

      const targets = await resolveRoleTargets(sock, m, rawTargets);
      const displayTargets = m.quoted?.sender ? [m.quoted.sender] : rawTargets;

      try {
        const result = await sock.groupParticipantsUpdate(m.from, targets, action);
        groupCache.delete(m.from);

        const failed = Array.isArray(result) ? result.filter((r) => r?.status && String(r.status) !== "200") : [];
        if (failed.length && failed.length === targets.length) {
          throw new Error(`Ditolak WhatsApp (status ${failed.map((f) => f.status).join(", ")})`);
        }

        await m.react("✅");
        const mentionIds = displayTargets.length === targets.length ? displayTargets : targets;
        const mentionsText = mentionIds.map((t) => `@${normJid(t)}`).join(", ");
        return m.reply(res.success(`Berhasil ${successVerb} ${mentionsText}.`), { mentions: mentionIds });
      } catch (e) {
        groupCache.delete(m.from);
        console.error(`[${action.toUpperCase()}_ERR]`, e);
        await m.react("❌");

        const is403 = e?.data === 403 || /forbidden/i.test(e?.message || "");
        if (is403) {
          const freshMeta = await sock.groupMetadata(m.from).catch(() => null);
          const botNums = await collectBotNums(sock);
          let stillBotAdmin = false;
          for (const p of freshMeta?.participants || []) {
            if (!checkAdminFlag(p)) continue;
            const pNums = await collectParticipantNums(sock, p);
            if ([...pNums].some((n) => botNums.has(n))) {
              stillBotAdmin = true;
              break;
            }
          }
          if (freshMeta && !stillBotAdmin) {
            return m.reply(res.botAdmin);
          }
          return m.reply(
            res.error(
              `${failPrefix}: Akses ditolak WhatsApp (403). Pastikan target masih ada di grup dan bukan pembuat grup (superadmin) atau admin lain yang dilindungi.`
            )
          );
        }

        return m.reply(res.error(`${failPrefix}: ${e.message || e}`));
      }
    },
  };
}

const promotePlugin = createRolePlugin(
  "promote",
  ["promote", "up", "admin"],
  "Menaikkan jabatan anggota menjadi admin grup",
  "Menaikkan anggota menjadi admin grup",
  "mempromosikan",
  "Gagal mempromosikan anggota"
);

const demotePlugin = createRolePlugin(
  "demote",
  ["demote", "down", "unadmin"],
  "Menurunkan jabatan admin menjadi anggota biasa",
  "Menurunkan jabatan admin menjadi anggota biasa",
  "menurunkan",
  "Gagal menurunkan jabatan"
);

const pinPlugin = {
  cmd: ["pin", "sematkan", "unpin", "lepassemat"],
  category: "admin",
  desc: "Sematkan (pin) atau lepas sematan (unpin) pesan di obrolan grup",
  exec: async (m, { sock, command, args }) => {
    if (!m.isGroup) return m.reply(res.group);
    if (!m.isOwner && !m.isAdmin) return m.reply(res.admin);
    if (!m.isBotAdmin) return m.reply(res.botAdmin);

    const opt = (args[0] || "").toLowerCase();
    const isUnpin = ["unpin", "lepassemat"].includes(command) || ["unpin", "lepas"].includes(opt);

    if (!m.quoted) {
      if (isUnpin) {
        return m.reply(
          res.format(
            m.prefix,
            "unpin",
            [""],
            "• Balas (reply) pesan yang ingin dilepas dari sematan grup\n• Bot akan langsung melepas sematan pesan tersebut",
            "Melepas sematan (unpin) pesan di grup"
          )
        );
      }

      return m.reply(
        res.format(
          m.prefix,
          "pin [24h|7d|30d]",
          ["24h", "7d", "30d", "unpin"],
          "• Balas (reply) pesan yang ingin disematkan atau dilepas sematannya\n" +
            "• *24h* : Sematkan pesan selama 24 Jam (1 hari)\n" +
            "• *7d*  : Sematkan pesan selama 7 Hari (1 minggu)\n" +
            "• *30d* / *always* : Sematkan pesan selama 30 Hari (maksimal WhatsApp / selamanya)\n" +
            "• Gunakan *.unpin* untuk melepas sematan pesan",
          "Sematkan (pin) atau lepas sematan (unpin) pesan di grup"
        )
      );
    }

    let duration = 86400;
    let durationText = "24 Jam";
    if (["7d", "7", "7hari", "seminggu"].includes(opt)) {
      duration = 604800;
      durationText = "7 Hari";
    } else if (["30d", "30", "30hari", "always", "selamanya", "sebulan"].includes(opt)) {
      duration = 2592000;
      durationText = "30 Hari (Selamanya)";
    }

    const targetKey = {
      remoteJid: m.from,
      fromMe: Boolean(m.quoted.fromMe),
      id: m.quoted.id,
      participant: m.quoted.sender || m.quoted.participant,
    };

    try {
      if (isUnpin) {
        await sock.sendMessage(m.from, { pin: targetKey, type: proto.PinInChat?.Type?.UNPIN_FOR_ALL || 2 });
        await sock.sendMessage(m.from, { react: { text: "🔓", key: m.key } }).catch(() => {});
        return m.reply("✅ Pesan berhasil dilepas dari sematan grup!");
      }

      await sock.sendMessage(m.from, { pin: targetKey, type: proto.PinInChat?.Type?.PIN_FOR_ALL || 1, time: duration });
      await sock.sendMessage(m.from, { react: { text: "📌", key: m.key } }).catch(() => {});
      return m.reply(`📌 Pesan berhasil disematkan di grup selama *${durationText}*!`);
    } catch (err) {
      console.error("[PIN MESSAGE ERROR]", err);
      return m.reply(res.error(`Gagal ${isUnpin ? "melepas sematan" : "menyematkan pesan"}: ${err.message}`));
    }
  },
};

function setupParticipantListener(sock) {
  if (sock.__antiKudetaAttached) return;
  sock.__antiKudetaAttached = true;

  sock.ev.on("group-participants.update", async (update) => {
    try {
      const { id: groupJid, author, participants = [], action } = update || {};
      if (!groupJid?.endsWith("@g.us") || !["remove", "demote"].includes(action) || !author) return;

      const settings = getGroupSettings(groupJid);
      if (!settings?.antikudeta) return;

      const botNums = await collectBotNums(sock);
      const authorNum = normJid(author);
      if (!authorNum || botNums.has(authorNum) || isOwnerJid(author)) return;

      const participantJids = participants
        .map((p) => (typeof p === "string" ? p : p?.id || p?.jid || ""))
        .filter(Boolean);
      const affected = participantJids.filter((jid) => normJid(jid) !== authorNum);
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
          if (!isBot && !isOwnerJid(p.id) && !pNums.has(authorNum)) {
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

const antiKudetaPlugin = {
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

export { antiKudetaPlugin };
export default [promotePlugin, demotePlugin, pinPlugin];

import { getGroupSettings, updateGroupSettings } from "../../src/database.js";
import { res } from "../../src/response.js";
import { normJid } from "../../src/utils.js";

export const antilinkPlugin = {
  cmd: ["antilink", "antilinkwa", "antilinkall"],
  category: "admin",
  desc: "Sistem proteksi pencegahan tautan di grup (mendukung flag khusus WhatsApp atau semua link web)",
  exec: async (m, { args, query, text, command }) => {
    if (!m.isGroup) return m.reply(res.group);
    if (!m.isOwner && !m.isAdmin) return m.reply(res.admin);

    const fullArgs = (query || text || args?.join(" ") || "").toLowerCase();
    const tokens = fullArgs.split(/\s+/).filter(Boolean);
    const isAllFlag = tokens.some((t) => ["--all", "-all", "all"].includes(t)) || command === "antilinkall";
    const group = getGroupSettings(m.from);
    const waCurrent = Boolean(group.antilink);
    const allCurrent = Boolean(group.antilinkall);

    let action = "";
    if (tokens.some((t) => ["on", "enable", "1"].includes(t))) action = "on";
    else if (tokens.some((t) => ["off", "disable", "0"].includes(t))) action = "off";

    if (action) {
      const settingKey = isAllFlag ? "antilinkall" : "antilink";
      const label = isAllFlag ? "Anti-Link All (Semua Link Web)" : "Anti-Link WhatsApp";
      const currentlyOn = isAllFlag ? allCurrent : waCurrent;

      if (action === "on") {
        if (currentlyOn) return m.reply(res.warn(`Proteksi *${label}* sudah aktif di grup ini.`));
        updateGroupSettings(m.from, settingKey, 1);
        return m.reply(
          res.success(
            `Proteksi *${label}* berhasil diaktifkan.\n> ${isAllFlag ? "Seluruh tautan internet (http, https, t.me, dll)" : "Tautan grup WhatsApp selain grup ini"} akan otomatis dihapus jika dikirim member.`
          )
        );
      }

      if (!currentlyOn) return m.reply(res.warn(`Proteksi *${label}* sudah nonaktif di grup ini.`));
      updateGroupSettings(m.from, settingKey, 0);
      return m.reply(res.success(`Proteksi *${label}* berhasil dinonaktifkan.`));
    }

    const statusText = [
      `• *Anti-Link WhatsApp:* ${waCurrent ? "✅ AKTIF" : "❌ NONAKTIF"}`,
      `• *Anti-Link All (Semua Web):* ${allCurrent ? "✅ AKTIF" : "❌ NONAKTIF"}`,
      "",
      "*Perintah Penggunaan:*",
      `• \`${m.prefix}antilink on / off\` (Atur proteksi tautan grup WhatsApp)`,
      `• \`${m.prefix}antilink all on / off\` (Atur proteksi seluruh tautan web/internet)`,
      `• Atau gunakan flag: \`${m.prefix}antilink on --all\``,
    ].join("\n");

    return m.reply(res.format(m.prefix, command, ["on", "off", "all on", "all off"], statusText, "Sistem Proteksi Anti-Link Grup"));
  },

  before: async (m, { sock, isAdmin, isBotAdmin, isOwner }) => {
    const rawText = String(m.body || m.text || "").trim();
    if (!m.isGroup || m.fromMe || !rawText) return;
    const settings = getGroupSettings(m.from);
    if (!settings.antilink && !settings.antilinkall) return;
    if (isAdmin || isOwner) return;

    const senderNum = normJid(m.sender).replace(/[^0-9]/g, "");

    if (settings.antilinkall && /(https?:\/\/[^\s]+)|(t\.me\/[A-Za-z0-9_]+)/i.test(rawText)) {
      if (isBotAdmin) await sock.sendMessage(m.from, { delete: m.key }).catch(() => {});
      await m.reply(
        [
          "⚠️ *PERINGATAN ANTI-LINK ALL*",
          `> Terdeteksi tautan web/internet dari @${senderNum}.`,
          "",
          isBotAdmin ? "Tautan telah dihapus otomatis oleh sistem proteksi grup." : "Jadikan bot sebagai admin grup agar tautan dapat dihapus otomatis.",
        ].join("\n"),
        { mentions: [m.sender] }
      );
      return true;
    }

    if (settings.antilink) {
      const match = rawText.match(/chat\.whatsapp\.com\/(?:invite\/)?([A-Za-z0-9_-]+)/i);
      if (match) {
        const inviteCode = await sock.groupInviteCode(m.from).catch(() => null);
        if (match[1] === inviteCode) return;

        if (isBotAdmin) await sock.sendMessage(m.from, { delete: m.key }).catch(() => {});
        await m.reply(
          [
            "⚠️ *PERINGATAN ANTI-LINK WHATSAPP*",
            `> Terdeteksi tautan grup WhatsApp lain dari @${senderNum}.`,
            "",
            isBotAdmin ? "Tautan telah dihapus otomatis oleh sistem proteksi grup." : "Jadikan bot sebagai admin grup agar tautan dapat dihapus otomatis.",
          ].join("\n"),
          { mentions: [m.sender] }
        );
        return true;
      }
    }
  },
};

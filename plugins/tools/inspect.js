import { res } from "../../src/response.js";
import { getInputText } from "../../src/utils.js";

function extractGroupCode(input) {
  const m = input.match(/chat\.whatsapp\.com\/([A-Za-z0-9_-]+)/i);
  return m ? m[1] : null;
}

function extractChannelTarget(input) {
  const link = input.match(/whatsapp\.com\/channel\/([A-Za-z0-9_-]+)/i);
  if (link) return { type: "invite", key: link[1] };

  const jid = input.match(/\b(\d{10,}@newsletter)\b/i);
  if (jid) return { type: "jid", key: jid[1] };

  const trimmed = input.trim();
  if (/^\d{10,}$/.test(trimmed)) return { type: "jid", key: `${trimmed}@newsletter` };
  return null;
}

function formatDate(ts) {
  if (!ts) return "-";
  const ms = Number(ts) > 1e12 ? Number(ts) : Number(ts) * 1000;
  if (!Number.isFinite(ms) || ms <= 0) return "-";
  return new Date(ms).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" });
}

const inspect = {
  cmd: ["inspect", "cekgrup", "ceksaluran", "channelinfo"],
  category: "tools",
  desc: "Inspect info grup atau saluran WhatsApp via link/ID",
  exec: async (m, { sock, query, text, command }) => {
    const raw = getInputText(m, { query, text });
    if (!raw) {
      return m.reply(
        res.format(
          m.prefix,
          `${command} <link grup/saluran>`,
          ["https://chat.whatsapp.com/xxx", "https://whatsapp.com/channel/xxx"],
          "Masukkan atau reply pesan berisi link undangan grup atau saluran WhatsApp.",
          "Inspect Info Grup / Saluran WhatsApp"
        )
      );
    }

    const groupCode = extractGroupCode(raw);
    const channelTarget = groupCode ? null : extractChannelTarget(raw);

    if (!groupCode && !channelTarget) {
      return m.reply(res.invalidUrl("Link grup (`chat.whatsapp.com/...`) atau saluran (`whatsapp.com/channel/...`) tidak dikenali."));
    }

    await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } }).catch(() => {});

    try {
      if (groupCode) {
        const info = await sock.groupGetInviteInfo(groupCode);
        if (!info) {
          await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } }).catch(() => {});
          return m.reply(res.empty("Info grup tidak ditemukan atau link undangan sudah kadaluarsa."));
        }

        const owner = info.owner ? `@${info.owner.split("@")[0]}` : "-";
        const desc = (info.desc || "").trim() || "-";
        const caption =
          `*INSPECT GRUP WHATSAPP*\n\n` +
          `> *Nama:* ${info.subject || "-"}\n` +
          `> *ID:* \`${info.id || "-"}\`\n` +
          `> *Pembuat:* ${owner}\n` +
          `> *Dibuat:* ${formatDate(info.creation)}\n` +
          `> *Anggota:* ${info.size ?? info.participants?.length ?? "-"}\n` +
          `> *Mode Admin:* ${info.announce ? "Hanya Admin" : "Semua Anggota"}\n` +
          `> *Persetujuan Gabung:* ${info.joinApprovalMode ? "Ya" : "Tidak"}\n\n` +
          `*Deskripsi:*\n${desc}`;

        await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } }).catch(() => {});
        return sock.sendMessage(
          m.from,
          { text: caption, mentions: info.owner ? [info.owner] : [] },
          { quoted: m }
        );
      }

      if (typeof sock.newsletterMetadata !== "function") {
        await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } }).catch(() => {});
        return m.reply(res.error("Versi Baileys saat ini belum mendukung metadata saluran."));
      }

      const meta = await sock.newsletterMetadata(channelTarget.type, channelTarget.key);
      if (!meta) {
        await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } }).catch(() => {});
        return m.reply(res.empty("Info saluran tidak ditemukan."));
      }

      const name = meta.name || meta.thread_metadata?.name?.text || "-";
      const desc = meta.description || meta.thread_metadata?.description?.text || "-";
      const subs = meta.subscribers ?? meta.thread_metadata?.subscribers_count ?? "-";
      const verified = meta.verification || meta.thread_metadata?.verification || "-";
      const state = meta.state?.type || meta.state || "ACTIVE";
      const created = formatDate(meta.creation_time || meta.thread_metadata?.creation_time);

      const caption =
        `*INSPECT SALURAN WHATSAPP*\n\n` +
        `> *Nama:* ${name}\n` +
        `> *ID:* \`${meta.id || channelTarget.key}\`\n` +
        `> *Pengikut:* ${subs}\n` +
        `> *Status:* ${state}\n` +
        `> *Verifikasi:* ${verified}\n` +
        `> *Dibuat:* ${created}\n\n` +
        `*Deskripsi:*\n${desc}`;

      await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } }).catch(() => {});
      return m.reply(caption);
    } catch (err) {
      await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } }).catch(() => {});
      return m.reply(res.error(`Gagal mengambil info: ${err.message}`));
    }
  },
};

export default inspect;

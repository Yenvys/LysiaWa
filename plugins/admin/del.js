import { res } from "../../src/response.js";
import * as serializeMod from "../../src/serialize.js";

const delPlugin = {
  cmd: ["del", "delete"],
  category: "admin",
  desc: "Hapus pesan di grup (reply pesan yang ingin dihapus)",
  exec: async (m, { sock }) => {
    if (!m.isGroup) return m.reply(res.group);
    if (!m.isOwner && !m.isAdmin) return m.reply(res.admin);
    if (!m.isBotAdmin) return m.reply(res.botAdmin);
    if (!m.quoted) return m.reply(res.warn("Reply pesan yang ingin dihapus!"));

    try {
      const isBotMsg = Boolean(m.quoted.fromMe);
      const wireParticipant = m.quoted.key?.participant || m.quoted.participant || m.quoted.sender;
      const deleteKey = m.quoted.key?.id
        ? {
            remoteJid: m.quoted.key.remoteJid || m.from,
            fromMe: Boolean(m.quoted.key.fromMe),
            id: m.quoted.key.id,
            ...(!m.quoted.key.fromMe && wireParticipant ? { participant: wireParticipant } : {}),
          }
        : {
            remoteJid: m.from,
            fromMe: isBotMsg,
            id: m.quoted.id,
            ...(!isBotMsg && wireParticipant ? { participant: wireParticipant } : {}),
          };

      try {
        await sock.sendMessage(m.from, { delete: deleteKey });
      } catch (firstErr) {
        if (!deleteKey.fromMe && wireParticipant && typeof serializeMod.resolveGroupTargetJids === "function") {
          const [resolvedParticipant] = await serializeMod.resolveGroupTargetJids(sock, m.from, [wireParticipant], {
            quoted: m.quoted,
          });
          if (resolvedParticipant && resolvedParticipant !== deleteKey.participant) {
            await sock.sendMessage(m.from, {
              delete: { ...deleteKey, participant: resolvedParticipant },
            });
            return;
          }
        }
        throw firstErr;
      }
    } catch (err) {
      console.error("[DEL_ERR]", err?.message || err);
      m.reply(res.error(`Gagal menghapus pesan: ${err?.message || "Pastikan bot adalah admin grup."}`));
    }
  },
};

export default delPlugin;

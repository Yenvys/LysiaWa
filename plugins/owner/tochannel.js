import { proto } from "baileys";
import { config } from "../../src/config.js";
import { unwrapContainerMessage } from "../../src/helper.js";
import {
  downloadAudioStickerBuffers,
  resolveStickerPackMessage,
  sendAudioSticker,
  sendNewsletterPlainSticker,
} from "../../src/lib/audioSticker.js";
import { downloadStickerPack, sendCustomStickerPack } from "../../src/lib/stickerpack.js";
import { res } from "../../src/response.js";

const DEFAULT_NEWSLETTER_JID = "120363401731165846@newsletter";

const tochannelPlugin = {
  cmd: ["tochannel", "tch", "saluran", "toch", "forwardch", "fch"],
  category: "owner",
  desc: "Meneruskan pesan, media, stiker audio, atau sticker pack ke saluran (newsletter)",
  exec: async (m, { sock, command }) => {
    if (!m.isOwner) return m.reply(res.owner);
    const defaultChannel = config.newsletterJid || global.idch || DEFAULT_NEWSLETTER_JID;
    let chJid = defaultChannel;
    let customCaption = (m.query || "").trim();

    const firstArg = (m.args[0] || "").trim();
    if (firstArg.toLowerCase() === "inspect") {
      const targetCh = (m.args[1] || "").endsWith("@newsletter") ? m.args[1] : defaultChannel;
      await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } });
      try {
        const resNode = await sock.newsletterFetchMessages(targetCh, 5);
        const messagesNode = Array.isArray(resNode?.content)
          ? resNode.content.find((c) => c?.tag === "messages") || resNode.content[0]
          : null;
        const msgList = Array.isArray(messagesNode?.content) ? messagesNode.content : [];
        const summaries = msgList.slice(0, 5).map((node, i) => {
          const children = Array.isArray(node?.content) ? node.content : [];
          const pt = children.find((c) => c?.tag === "plaintext");
          let protoInfo = "-";
          if (pt?.content instanceof Uint8Array || Buffer.isBuffer(pt?.content)) {
            try {
              const decoded = proto.Message.decode(pt.content);
              const keys = Object.keys(decoded).filter((k) => decoded[k] != null);
              const stc = decoded.audioStickerMessage?.message?.stickerMessage || decoded.stickerMessage;
              protoInfo = `keys=[${keys.join(",")}]${stc ? ` stcKeys=[${Object.keys(stc).filter((k) => stc[k] != null).join(",")}]` : ""}${stc?.directPath ? ` path=${stc.directPath.slice(0, 45)}` : ""}`;
            } catch (e) {
              protoInfo = `decodeErr=${e.message}`;
            }
          }
          return `${i + 1}. msgAttrs=${JSON.stringify(node?.attrs || {})}\n   ptAttrs=${JSON.stringify(pt?.attrs || {})}\n   ${protoInfo}`;
        });
        await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
        return m.reply(`*INSPECT CHANNEL (${targetCh})*\n\`\`\`\n${summaries.join("\n\n") || JSON.stringify(resNode).slice(0, 1500)}\n\`\`\``);
      } catch (err) {
        await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
        return m.reply(res.error(`Inspect channel gagal: ${err.message}`));
      }
    }

    if (!m.quoted) {
      return m.reply(
        res.format(
          m.prefix,
          `${command} [caption / PackName|Author / jid]`,
          ["(reply pesan / media)", "caption baru", "PackName|Author", "120363xxx@newsletter", "inspect"],
          "Reply pesan, media, stiker audio, atau sticker pack yang ingin diteruskan ke saluran.",
          "Teruskan Pesan / Media ke Saluran (Newsletter)"
        )
      );
    }

    if (firstArg.endsWith("@newsletter")) {
      chJid = firstArg;
      customCaption = m.args.slice(1).join(" ").trim();
    }

    await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } });

    try {
      const q = m.quoted;
      const rawMessage = q.message || {};
      const unwrapped = unwrapContainerMessage(rawMessage);
      const qMsg = q.msg || unwrapped[q.type] || unwrapped;

      // 1. Sticker Pack (stickerPackMessage)
      const packMsg = resolveStickerPackMessage(q);
      console.log(
        `[TOCH_DEBUG] target=${chJid} q.type=${q.type} q.id=${q.id} keys=${Object.keys(unwrapped).join(",")} hasPack=${Boolean(packMsg)}`
      );
      if (packMsg) {
        const extracted = await downloadStickerPack(sock, packMsg);
        let packName = extracted.name;
        let publisher = extracted.publisher;
        if (customCaption) {
          const [pName, pAuth] = customCaption.split("|");
          if (pName?.trim()) packName = pName.trim();
          if (pAuth?.trim()) publisher = pAuth.trim();
        }
        const packRes = await sendCustomStickerPack(sock, chJid, extracted.stickers, {
          name: packName,
          publisher,
        });
        await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
        const detail = packRes?.mode ? ` (${packRes.mode}${packRes.ack?.serverId ? `, id=${packRes.ack.serverId}` : ""})` : "";
        return m.reply(
          res.success(
            packRes?.fallback
              ? `Sticker pack *${packName}* (${extracted.stickers.length} stiker) dikirim sebagai berkas .wastickers ke saluran!\n> Info: ${packRes.error || "fallback"}`
              : `Sticker pack *${packName}* (${extracted.stickers.length} stiker) berhasil diteruskan ke saluran${detail}!`
          )
        );
      }

      // 2. Stiker Audio / Stiker Biasa
      const stickerData = await downloadAudioStickerBuffers(sock, q, m.from, m);
      if (stickerData?.stickerMessage || stickerData?.stickerBuffer) {
        const sBuf = stickerData.stickerBuffer;
        const aBuf = stickerData.audioBuffer;
        const aud = stickerData.audioMessage;
        console.log(
          `[TOCH_DEBUG] sticker detected isAudio=${Boolean(stickerData.isAudioSticker)} sBuf=${sBuf?.length || 0} aBuf=${aBuf?.length || 0}`
        );
        if (!sBuf) throw new Error("Gagal mengunduh berkas stiker.");
        const isAnimated = Boolean(stickerData.isAnimated);

        if (stickerData.isAudioSticker || aud || aBuf) {
          if (!aBuf) throw new Error("Gagal mengunduh audio dari stiker audio.");
          const sentRes = await sendAudioSticker(sock, chJid, {
            stickerBuffer: sBuf,
            audioBuffer: aBuf,
            isAnimated,
            audioMeta: aud,
          });
          await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
          const detail = sentRes?.mode ? ` (${sentRes.mode}${sentRes.ack?.serverId ? `, id=${sentRes.ack.serverId}` : ""})` : "";
          return m.reply(res.success(`Stiker audio berhasil diteruskan ke saluran${detail}!`));
        }

        const { ack } = await sendNewsletterPlainSticker(sock, chJid, sBuf, isAnimated);
        await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
        return m.reply(res.success(`Stiker berhasil diteruskan ke saluran${ack?.serverId ? ` (id=${ack.serverId})` : ""}!`));
      }

      if (q.type === "imageMessage" || unwrapped.imageMessage) {
        const imgNode = unwrapped.imageMessage || qMsg;
        const buf = await q.download?.();
        if (!buf) throw new Error("Gagal mengunduh berkas gambar.");
        await sock.sendMessage(chJid, { image: buf, caption: customCaption || imgNode.caption || "" });
        await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
        return m.reply(res.success("Gambar berhasil diteruskan ke saluran!"));
      }

      if (q.type === "videoMessage" || unwrapped.videoMessage) {
        const vidNode = unwrapped.videoMessage || qMsg;
        const buf = await q.download?.();
        if (!buf) throw new Error("Gagal mengunduh berkas video.");
        await sock.sendMessage(chJid, { video: buf, caption: customCaption || vidNode.caption || "", gifPlayback: Boolean(vidNode.gifPlayback) });
        await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
        return m.reply(res.success("Video berhasil diteruskan ke saluran!"));
      }

      if (q.type === "audioMessage" || unwrapped.audioMessage) {
        const audNode = unwrapped.audioMessage || qMsg;
        const buf = await q.download?.();
        if (!buf) throw new Error("Gagal mengunduh berkas audio.");
        await sock.sendMessage(chJid, { audio: buf, mimetype: audNode.mimetype || "audio/ogg; codecs=opus", ptt: audNode.ptt ?? true });
        await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
        return m.reply(res.success("Audio berhasil diteruskan ke saluran!"));
      }

      if (q.type === "documentMessage" || unwrapped.documentMessage) {
        const docNode = unwrapped.documentMessage || qMsg;
        const buf = await q.download?.();
        if (!buf) throw new Error("Gagal mengunduh berkas dokumen.");
        await sock.sendMessage(chJid, {
          document: buf,
          mimetype: docNode.mimetype || "application/octet-stream",
          fileName: docNode.fileName || "file",
          caption: customCaption || docNode.caption || "",
        });
        await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
        return m.reply(res.success("Dokumen berhasil diteruskan ke saluran!"));
      }

      let text = q.text || qMsg?.text || unwrapped.conversation || "";
      if (customCaption) text = text ? `${customCaption}\n\n${text}` : customCaption;
      if (!text) {
        await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
        return m.reply(res.empty("Tidak ada teks, media, atau stiker audio yang dapat diteruskan."));
      }

      await sock.sendMessage(chJid, { text });
      await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
      return m.reply(res.success("Pesan teks berhasil diteruskan ke saluran!"));
    } catch (err) {
      console.error("[TOCHANNEL_ERR]", err);
      await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
      if (err.message?.includes("not-authorized") || err.message?.includes("403")) {
        return m.reply(res.warn("Bot bukan admin di saluran tujuan! Pastikan bot sudah menjadi admin di saluran tersebut."));
      }
      return m.reply(res.error(`Gagal meneruskan ke saluran: ${err.message || "Terjadi kesalahan internal"}`));
    }
  },
};

export default tochannelPlugin;

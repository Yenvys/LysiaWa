import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { convertToMp4 } from "../../src/helper.js";
import { res } from "../../src/response.js";
import DATA_PATHS from "../../src/paths.js";
import { assertSafePublicUrl, safeFetch } from "../../src/utils.js";

const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

const MAX_FETCH_BYTES = 30 * 1024 * 1024;

const fetchTool = {
  cmd: ["fetch", "get"],
  category: "tools",
  desc: "Ambil data atau unduh media dari URL secara otomatis",
  exec: async (m, { sock, query, command }) => {
    if (!query) {
      return m.reply(
        res.format(
          m.prefix,
          `${command} <url>`,
          "https://api.github.com",
          "Ambil respons JSON/teks atau unduh media langsung dari URL.",
          "Ambil Data & Media dari URL (HTTP Fetch)"
        )
      );
    }
    if (!/^https?:\/\//i.test(query)) {
      return m.reply(
        res.format(
          m.prefix,
          `${command} <url>`,
          "https://api.github.com",
          "URL harus diawali http:// atau https://.",
          "Ambil Data & Media dari URL (HTTP Fetch)"
        )
      );
    }

    await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } });

    try {
      const safeUrl = await assertSafePublicUrl(query);
      const response = await safeFetch(safeUrl, {
        headers: { "User-Agent": BROWSER_UA },
        timeoutMs: 25000,
        maxBytes: MAX_FETCH_BYTES,
      });
      const contentType = response.headers.get("content-type") || "";
      const buffer = Buffer.from(await response.arrayBuffer());

      if (/image/.test(contentType)) {
        await sock.sendMessage(m.from, { image: buffer, caption: `*Sumber:* ${safeUrl}` }, { quoted: m });
        return await sock.sendMessage(m.from, { react: { text: "", key: m.key } });
      }

      if (/video/.test(contentType)) {
        const mp4Buffer = await convertToMp4(buffer);
        await sock.sendMessage(
          m.from,
          { video: mp4Buffer, caption: `*Sumber:* ${safeUrl}`, mimetype: "video/mp4", fileName: "video.mp4" },
          { quoted: m }
        );
        return await sock.sendMessage(m.from, { react: { text: "", key: m.key } });
      }

      if (/audio/.test(contentType)) {
        await sock.sendMessage(m.from, { audio: buffer, mimetype: contentType.split(";")[0] || "audio/mp4" }, { quoted: m });
        return await sock.sendMessage(m.from, { react: { text: "", key: m.key } });
      }

      if (/pdf|zip|msword/.test(contentType)) {
        const cleanFileName = (new URL(safeUrl).pathname.split("/").pop() || "document").replace(/[^a-zA-Z0-9._-]/g, "_");
        await sock.sendMessage(
          m.from,
          { document: buffer, fileName: cleanFileName, mimetype: contentType.split(";")[0] },
          { quoted: m }
        );
        return await sock.sendMessage(m.from, { react: { text: "", key: m.key } });
      }

      let txt = buffer.toString("utf-8");
      try {
        txt = JSON.stringify(JSON.parse(txt), null, 2);
      } catch {}

      if (txt.length > 4000) {
        const fileName = `result_${Date.now()}_${crypto.randomBytes(3).toString("hex")}.html`;
        const filePath = path.join(DATA_PATHS.tmpDir, fileName);
        if (!fs.existsSync(path.dirname(filePath))) fs.mkdirSync(path.dirname(filePath), { recursive: true });
        fs.writeFileSync(filePath, txt);

        try {
          await sock.sendMessage(
            m.from,
            {
              document: fs.readFileSync(filePath),
              mimetype: "text/html",
              fileName,
              caption: "_Hasil luaran data terlalu panjang, silakan baca melalui file._",
            },
            { quoted: m }
          );
        } finally {
          if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
        }
      } else {
        await m.reply(txt);
      }

      await sock.sendMessage(m.from, { react: { text: "", key: m.key } });
    } catch (e) {
      console.error("[FETCH_ERR]", e.message || e);
      await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
      await m.reply(res.error(e.message || "Gagal mengambil data dari URL tersebut."));
    }
  },
};

export default fetchTool;

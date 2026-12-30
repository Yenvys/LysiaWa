// Import yang tampak menganggur sengaja ada: kode yang dijalankan lewat .eval bisa langsung memakainya.
import { execFile } from "node:child_process";
import fs from "node:fs";
import { mkdir, readdir, readFile, rm, unlink, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import util from "node:util";
import vm from "node:vm";
import mimes from "mime-types";
import { res } from "../../src/response.js";
import DATA_PATHS from "../../src/paths.js";
import { replyFull } from "../../src/lib/devtools.js";

const evalPlugin = {
  cmd: ["eval", ">"],
  category: "owner",
  desc: "Evaluate JavaScript code (timeout: 10s)",
  exec: async (m, { query, command }) => {
    if (!m.isOwner) return m.reply(res.owner);
    if (!query) return m.reply(res.format(m.prefix, `${command} <kode_js>`, "1 + 1", "Masukkan kode skrip JavaScript yang ingin dievaluasi (Timeout: 10s).", "Mengeksekusi Kode JavaScript"));

    let code = query;
    try {
      new vm.Script(query); // hanya memeriksa sintaks, tidak menjalankan
    } catch {
      code = `(async () => { ${query} })()`;
    }

    try {
      const result = await Promise.race([
        (async () => await eval(code))(),
        new Promise((_, reject) => setTimeout(() => reject(new Error("⏱️ Timeout: Eksekusi melebihi 10 detik.")), 10000)),
      ]);

      const output =
        typeof result !== "string"
          ? util.inspect(result, { depth: null, maxArrayLength: null, maxStringLength: null })
          : result;
      await replyFull(m, output);
    } catch (e) {
      await replyFull(m, e);
    }
  },
};

export default evalPlugin;

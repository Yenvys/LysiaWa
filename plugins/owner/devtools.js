import { execFile } from "node:child_process";
import fs from "node:fs";
import { mkdir, readdir, readFile, rm, unlink, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import util from "node:util";
import vm from "node:vm";
import mimes from "mime-types";
import { res } from "../../src/response.js";
import DATA_PATHS from "../../src/paths.js";

const WORKSPACE_DIR = process.cwd();
const ROOT_DIR = DATA_PATHS.docDir;
const isSafePath = (target) => target === ROOT_DIR || target.startsWith(ROOT_DIR + sep);
const isInsideWorkspace = (target) => target === WORKSPACE_DIR || target.startsWith(WORKSPACE_DIR + sep);

const SHELL_META_REGEX = /[;&|`$><\r\n]/;
const SENSITIVE_ARG_REGEX = /(^|[\\/])(\.env(\..*)?|auth.*|creds.*|session.*|store\.json|.*\.pem|.*\.key)$/i;

const SANDBOX_RULES = {
  ls: { allowFlags: true, maxArgs: 3 },
  git: { subcommands: new Set(["status", "log", "branch", "diff", "show", "remote", "rev-parse", "--version"]) },
  node: { flagsOnly: new Set(["-v", "--version"]) },
  npm: { allowAny: true },
  pm2: { subcommands: new Set(["status", "list", "ls", "jlist", "show", "logs", "describe"]) },
  df: { allowFlags: true, maxArgs: 2 },
  free: { allowFlags: true, maxArgs: 2 },
  uptime: { allowFlags: true, maxArgs: 2 },
  uname: { allowFlags: true, maxArgs: 2 },
  whoami: { maxArgs: 0 },
  date: { maxArgs: 1 },
  hostname: { maxArgs: 1 },
  ps: { allowFlags: true, maxArgs: 2 },
};

function parseSandboxArgs(input) {
  const args = [];
  const regex = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let match;
  while ((match = regex.exec(input)) !== null) {
    args.push(match[1] ?? match[2] ?? match[3]);
  }
  return args;
}

function validateSandboxCommand(rawQuery) {
  if (SHELL_META_REGEX.test(rawQuery)) {
    return { ok: false, reason: "Operator shell (;, &&, ||, |, >, <, $, `) diblokir di mode sandbox." };
  }

  const tokens = parseSandboxArgs(rawQuery);
  if (!tokens.length) return { ok: false, reason: "Perintah kosong." };

  const cmd = tokens[0].toLowerCase();
  const args = tokens.slice(1);

  for (const arg of args) {
    if (SENSITIVE_ARG_REGEX.test(arg) || arg.includes("..")) {
      return { ok: false, reason: `Akses ke argumen/path sensitif "${arg}" ditolak.` };
    }
    if (!arg.startsWith("-")) {
      if (isAbsolute(arg)) {
        return { ok: false, reason: `Path absolut "${arg}" tidak diizinkan di sandbox.` };
      }
      const resolved = resolve(WORKSPACE_DIR, arg);
      if (!isInsideWorkspace(resolved)) {
        return { ok: false, reason: `Path "${arg}" berada di luar direktori bot.` };
      }
    }
  }

  const rule = SANDBOX_RULES[cmd];
  if (!rule) {
    const allowedList = ["tree", "pwd", "cat", ...Object.keys(SANDBOX_RULES)].join(", ");
    return { ok: false, reason: `Perintah "${cmd}" tidak diizinkan.\nSandbox allowlist: \`${allowedList}\`` };
  }

  if (rule.allowAny) {
    return { ok: true, cmd, args };
  }

  if (rule.maxArgs !== undefined && args.length > rule.maxArgs) {
    return { ok: false, reason: `Terlalu banyak argumen untuk "${cmd}" (maks ${rule.maxArgs}).` };
  }
  if (rule.flagsOnly && (!args.length || !args.every((a) => rule.flagsOnly.has(a)))) {
    return { ok: false, reason: `Hanya flag ${[...rule.flagsOnly].join(", ")} yang diizinkan untuk "${cmd}".` };
  }
  if (rule.subcommands) {
    const sub = args[0];
    if (!sub || !rule.subcommands.has(sub)) {
      return { ok: false, reason: `Subcommand "${cmd} ${sub || ""}" tidak diizinkan.\nDiizinkan: \`${[...rule.subcommands].join(", ")}\`` };
    }
  }

  return { ok: true, cmd, args };
}

async function replyFull(m, text, { code = false } = {}) {
  const str = String(text);
  const chunkSize = 60000;
  for (let i = 0; i < str.length || i === 0; i += chunkSize) {
    const part = str.slice(i, i + chunkSize);
    await m.reply(code ? `\`\`\`${part}\`\`\`` : part);
  }
}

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

const execPlugin = {
  cmd: ["exec", "$"],
  category: "owner",
  desc: "Execute Sandbox command & npm management (timeout: 10s / npm: 120s)",
  exec: async (m, { sock, query, command }) => {
    if (!m.isOwner) return m.reply(res.owner);
    if (!query) {
      return m.reply(
        res.format(
          m.prefix,
          `${command} <perintah>`,
          ["git status", "ls -la", "cat package.json", "npm install -g npm@12.2", "npm update", "df -h"],
          "Sandbox terminal (operator shell & path sensitif diblokir; `npm` mendukung install/update bebas dengan timeout 120s).",
          "Menjalankan Perintah Diagnostik & NPM Sandbox"
        )
      );
    }

    const trimmed = query.trim();
    if (trimmed === "pwd") return m.reply(`\`\`\`${WORKSPACE_DIR}\`\`\``);

    if (trimmed === "cat" || trimmed.startsWith("cat ")) {
      if (SHELL_META_REGEX.test(trimmed)) {
        return m.reply(res.warn("Operator shell (;, &&, ||, |, >, <, $, `) diblokir di mode sandbox."));
      }
      const tokens = parseSandboxArgs(trimmed).slice(1);
      let showLineNumbers = false;
      const positional = [];
      for (const tok of tokens) {
        if (tok === "-n" || tok === "--number") {
          showLineNumbers = true;
        } else if (tok.startsWith("-")) {
          return m.reply(res.warn(`Flag "${tok}" tidak didukung untuk cat. Gunakan \`-n\` atau \`cat <file> [awal-akhir]\`.`));
        } else {
          positional.push(tok);
        }
      }

      const fileArg = positional[0];
      const rangeArg = positional[1];
      if (!fileArg) {
        return m.reply(res.format(m.prefix, `${command} cat`, ["package.json", "-n src/config.js", "plugins/downloader/social.js 1-60"], "Membaca isi file di dalam direktori bot"));
      }
      if (fileArg.includes("..") || isAbsolute(fileArg) || SENSITIVE_ARG_REGEX.test(fileArg)) {
        return m.reply(res.warn(`Akses ke path sensitif atau di luar workspace "${fileArg}" ditolak.`));
      }

      const resolved = resolve(WORKSPACE_DIR, fileArg);
      if (!isInsideWorkspace(resolved)) return m.reply(res.warn("Path di luar direktori bot."));
      if (!fs.existsSync(resolved)) return m.reply(res.empty(`File \`${fileArg}\` tidak ditemukan.`));

      const stat = fs.lstatSync(resolved);
      if (stat.isDirectory()) return m.reply(res.warn(`\`${fileArg}\` adalah direktori, bukan file.`));
      if (stat.size > 512 * 1024) return m.reply(res.warn(`Ukuran file terlalu besar (${(stat.size / 1024).toFixed(1)} KB, maks 512 KB).`));

      const buf = await readFile(resolved);
      if (buf.includes(0)) return m.reply(res.warn(`File \`${fileArg}\` terdeteksi sebagai berkas biner dan tidak bisa ditampilkan sebagai teks.`));

      let lines = buf.toString("utf-8").split(/\r?\n/);
      let startLine = 1;
      if (rangeArg && /^\d+(?:-\d+)?$/.test(rangeArg)) {
        const [sRaw, eRaw] = rangeArg.split("-");
        const start = Math.max(1, parseInt(sRaw, 10));
        const end = eRaw ? Math.max(start, parseInt(eRaw, 10)) : start + 80;
        startLine = start;
        lines = lines.slice(start - 1, end);
      }

      const content = showLineNumbers
        ? lines.map((line, idx) => `${startLine + idx}: ${line}`).join("\n")
        : lines.join("\n");

      if (!content.trim()) return m.reply("```(File kosong)```");
      return replyFull(m, content, { code: true });
    }

    if (trimmed === "tree" || trimmed.startsWith("tree ")) {
      const dirTarget = trimmed.replace(/^tree/, "").trim() || ".";
      if (dirTarget.includes("..") || isAbsolute(dirTarget) || SENSITIVE_ARG_REGEX.test(dirTarget)) {
        return m.reply(res.warn("Path tree di luar workspace atau sensitif ditolak sandbox."));
      }
      const resolved = resolve(WORKSPACE_DIR, dirTarget);
      if (!isInsideWorkspace(resolved)) return m.reply(res.warn("Path di luar direktori bot."));
      return m.reply(`\`\`\`${m.tree(dirTarget)}\`\`\``);
    }

    const check = validateSandboxCommand(trimmed);
    if (!check.ok) return m.reply(res.warn(check.reason));

    const isNpm = check.cmd === "npm";
    const safeEnv = {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      USERPROFILE: process.env.USERPROFILE,
      APPDATA: process.env.APPDATA,
      LOCALAPPDATA: process.env.LOCALAPPDATA,
      NPM_CONFIG_PREFIX: process.env.NPM_CONFIG_PREFIX,
      TMPDIR: process.env.TMPDIR,
      TEMP: process.env.TEMP,
      LANG: process.env.LANG || "en_US.UTF-8",
      TERM: "dumb",
      NODE_ENV: process.env.NODE_ENV || "production",
      TZ: process.env.TZ || "Asia/Jakarta",
    };

    if (isNpm) {
      await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } }).catch(() => {});
    }

    let execBin = check.cmd;
    let execArgs = check.args;
    if (isNpm && process.platform === "win32") {
      const npmCli = resolve(dirname(process.execPath), "node_modules", "npm", "bin", "npm-cli.js");
      if (fs.existsSync(npmCli)) {
        execBin = process.execPath;
        execArgs = [npmCli, ...check.args];
      }
    }

    const timeoutMs = isNpm ? 120_000 : 10_000;
    const maxBuffer = 16 * 1024 * 1024;

    execFile(execBin, execArgs, { cwd: WORKSPACE_DIR, env: safeEnv, timeout: timeoutMs, maxBuffer }, (err, stdout, stderr) => {
      if (err) {
        if (isNpm) sock.sendMessage(m.from, { react: { text: "❌", key: m.key } }).catch(() => {});
        if (err.killed) return m.reply(`\`\`\`⏱️ Timeout: Eksekusi ${check.cmd} melebihi ${Math.round(timeoutMs / 1000)} detik.\`\`\``);
        const detail = (stderr || stdout || err.message || "").trim();
        return replyFull(m, `ERROR\n\n${detail}`, { code: true });
      }

      if (isNpm) sock.sendMessage(m.from, { react: { text: "✅", key: m.key } }).catch(() => {});
      const combined = [stdout, stderr].filter(Boolean).join("\n").trim();
      if (!combined) return m.reply("```Eksekusi sandbox sukses tanpa output.```");
      const out = (stdout || "").trim() || combined;
      return replyFull(m, out, { code: true });
    });
  },
};

const filemanagerPlugin = {
  cmd: ["filemanager", "fm"],
  category: "owner",
  desc: "File manager berbasis perintah dokumen.",
  exec: async (m, { sock, args, command }) => {
    if (!m.isOwner) return m.reply(res.owner);
    if (!fs.existsSync(ROOT_DIR)) await mkdir(ROOT_DIR, { recursive: true });

    if (!args.length) {
      return m.reply(
        res.format(
          m.prefix,
          `${command} <opsi>`,
          ["-ls <subfolder>", "-mkdir <nama_folder>", "-s <nama_berkas> [subfolder]", "-cat <path_file>", "-rm <path_file>", "-rm -rf <path_folder>"],
          "Operasi pengelolaan berkas pada direktori doc server bot",
          "Manajemen berkas dan direktori dokumen"
        )
      );
    }

    const flag = args[0].toLowerCase();
    const subArgs = args.slice(1);

    try {
      if (flag === "-ls") {
        const targetPath = resolve(join(ROOT_DIR, subArgs.join("/")));
        if (!isSafePath(targetPath)) return m.reply(res.owner);
        if (!fs.existsSync(targetPath)) return m.reply(res.error);

        const buildTree = async (dir, prefix = "") => {
          let tree = "";
          const items = await readdir(dir, { withFileTypes: true });
          const sorted = items.sort((a, b) => (a.isDirectory() === b.isDirectory() ? a.name.localeCompare(b.name) : a.isDirectory() ? -1 : 1));
          for (let i = 0; i < sorted.length; i++) {
            const item = sorted[i];
            const isLast = i === sorted.length - 1;
            tree += `${prefix}${isLast ? "   └── " : "   ├── "}${item.name}${item.isDirectory() ? "/" : ""}\n`;
            if (item.isDirectory()) tree += await buildTree(join(dir, item.name), prefix + (isLast ? "    " : "   │   "));
          }
          return tree;
        };

        const outputTree = await buildTree(targetPath);
        const rel = relative(ROOT_DIR, targetPath) || "root";
        return m.reply(`\`\`\`doc/${rel}/\n${outputTree || "(empty directory)"}\`\`\``);
      }

      if (flag === "-mkdir") {
        if (!subArgs.length) return m.reply(res.format(m.prefix, `${command} -mkdir`, "<nama_folder>", "Tentukan nama direktori baru yang ingin dibuat", "Membuat direktori baru pada penyimpanan doc"));
        const targetPath = resolve(join(ROOT_DIR, subArgs.join("/")));
        if (!isSafePath(targetPath)) return m.reply(res.warn("Akses pembuatan ditolak."));
        if (fs.existsSync(targetPath)) return m.reply(res.warn("Direktori folder tersebut sudah ada."));

        await mkdir(targetPath, { recursive: true });
        return m.reply(res.success(`Sukses membuat direktori baru:\nPath: \`doc/${relative(ROOT_DIR, targetPath)}\``));
      }

      if (flag === "-s") {
        if (!subArgs.length) return m.reply(res.format(m.prefix, `${command} -s`, "<nama_berkas> [subfolder]", "Reply berkas media yang ingin disimpan ke server", "Menyimpan berkas media dari chat ke server"));
        const q = m.quoted || m;
        const mime = (q.msg || q)?.mimetype || "";
        if (!mime) return m.reply(res.noMedia());

        await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } });
        const buffer = await q.download();
        if (!buffer) {
          await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
          return m.reply(res.error);
        }

        const ext = mimes.extension(mime) || "bin";
        const fileName = subArgs[0].replace(/\s+/g, "_").toLowerCase();
        const fullFileName = fileName.endsWith(`.${ext}`) ? fileName : `${fileName}.${ext}`;
        const finalPath = join(resolve(join(ROOT_DIR, subArgs.slice(1).join("/") || "")), fullFileName);

        if (!isSafePath(finalPath)) return m.reply(res.warn("Akses penyimpanan ditolak."));
        await mkdir(dirname(finalPath), { recursive: true });
        await writeFile(finalPath, buffer);

        await sock.sendMessage(m.from, { react: { text: "", key: m.key } });
        return m.reply(res.success(`*Berkas Berhasil Disimpan!*\nPath: \`doc/${relative(ROOT_DIR, finalPath)}\``));
      }

      if (flag === "-cat") {
        if (!subArgs.length) return m.reply(res.format(m.prefix, `${command} -cat`, "<path_berkas>", "Masukkan path file yang ingin dibuka/diunduh", "Membaca dan mengambil berkas dokumen dari server"));
        const targetPath = resolve(join(ROOT_DIR, subArgs.join(" ")));
        if (!isSafePath(targetPath)) return m.reply(res.warn("Akses pembacaan ditolak."));
        if (!fs.existsSync(targetPath) || fs.lstatSync(targetPath).isDirectory()) return m.reply(res.error);

        const buffer = await readFile(targetPath);
        const mime = mimes.lookup(targetPath) || "application/octet-stream";
        const fileName = basename(targetPath);

        if (/image/.test(mime)) return await sock.sendMessage(m.from, { image: buffer, caption: fileName }, { quoted: m });
        if (/video/.test(mime)) return await sock.sendMessage(m.from, { video: buffer, caption: fileName }, { quoted: m });
        return await sock.sendMessage(m.from, { document: buffer, fileName, mimetype: mime }, { quoted: m });
      }

      if (flag === "-rm") {
        if (!subArgs.length) return m.reply(res.format(m.prefix, `${command} -rm`, ["<path_berkas>", "-rf <path_folder>"], "Gunakan -rf untuk folder: -rm -rf <path>", "Menghapus berkas atau direktori dokumen"));

        if (subArgs[0] === "-rf") {
          const folder = subArgs.slice(1).join(" ");
          if (!folder) return m.reply(res.warn("Tentukan path direktori folder yang ingin dihapus."));
          const targetPath = resolve(join(ROOT_DIR, folder));
          if (!isSafePath(targetPath) || targetPath === ROOT_DIR) return m.reply(res.owner);
          if (!fs.existsSync(targetPath)) return m.reply(res.empty("Direktori tidak ditemukan."));

          await rm(targetPath, { recursive: true, force: true });
          return m.reply(res.success(`Sukses menghapus folder:\nPath: \`doc/${relative(ROOT_DIR, targetPath)}\``));
        }

        const targetPath = resolve(join(ROOT_DIR, subArgs.join(" ")));
        if (!isSafePath(targetPath)) return m.reply(res.warn("Akses modifikasi ditolak."));
        if (!fs.existsSync(targetPath)) return m.reply(res.empty("Berkas tidak ditemukan."));
        if (fs.lstatSync(targetPath).isDirectory()) {
          return m.reply(res.warn(`Target adalah direktori. Gunakan: ${m.prefix}${command} -rm -rf ${subArgs.join(" ")}`));
        }

        await unlink(targetPath);
        return m.reply(res.success("Berkas dokumen berhasil dihapus secara permanen."));
      }

      return m.reply(res.warn(`Flag "${flag}" tidak dikenali. Ketik ${m.prefix}${command} untuk bantuan.`));
    } catch (err) {
      console.error("[FILE_MANAGER_CRASH]", err);
      return m.reply(`Terjadi kesalahan sistem berkas: ${err.message}`);
    }
  },
};

export default [evalPlugin, execPlugin, filemanagerPlugin];

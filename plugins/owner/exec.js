import { execFile } from "node:child_process";
import fs from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, isAbsolute, resolve, sep } from "node:path";
import { res } from "../../src/response.js";
import { replyFull } from "../../src/lib/devtools.js";

const WORKSPACE_DIR = process.cwd();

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

export default execPlugin;

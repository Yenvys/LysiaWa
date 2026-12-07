import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import util from "node:util";
import axios from "axios";
import DATA_PATHS from "../paths.js";

const execFileAsync = util.promisify(execFile);
const BIN_DIR = DATA_PATHS.binDir;

let activeProc = null;
let stopRequested = false;

function resolveAssetForPlatform() {
  if (process.platform === "win32") {
    return process.arch === "arm64" ? "cloudflared-windows-arm64.exe" : "cloudflared-windows-amd64.exe";
  }
  if (process.platform === "darwin") {
    return process.arch === "arm64" ? "cloudflared-darwin-arm64.tgz" : "cloudflared-darwin-amd64.tgz";
  }
  if (process.arch === "arm64") return "cloudflared-linux-arm64";
  if (process.arch === "arm") return "cloudflared-linux-arm";
  return "cloudflared-linux-amd64";
}

function normalizeTunnelToken(raw) {
  const s = String(raw || "").trim();
  if (!s) return "";
  const match = s.match(/(?:--token|install)\s+([A-Za-z0-9._-]{40,})/i);
  if (match?.[1]) return match[1].trim();
  return s.replace(/^["']|["']$/g, "").trim();
}

async function ensureCloudflaredBinary(logger) {
  try {
    await execFileAsync("cloudflared", ["--version"], { timeout: 6000 });
    return "cloudflared";
  } catch {}

  const asset = resolveAssetForPlatform();
  if (asset.endsWith(".tgz")) {
    throw new Error("Untuk macOS, install cloudflared lewat Homebrew (`brew install cloudflared`).");
  }

  const fileName = process.platform === "win32" ? "cloudflared.exe" : "cloudflared";
  const localPath = path.join(BIN_DIR, fileName);

  if (fs.existsSync(localPath) && fs.statSync(localPath).size > 5_000_000) {
    return localPath;
  }

  fs.mkdirSync(BIN_DIR, { recursive: true });
  const tmpFile = `${localPath}.tmp`;
  const url = `https://github.com/cloudflare/cloudflared/releases/latest/download/${asset}`;
  logger?.info?.("Mengunduh binary cloudflared untuk Cloudflare Tunnel...");

  try {
    const resp = await axios.get(url, {
      responseType: "stream",
      timeout: 180000,
      maxRedirects: 5,
      headers: { "User-Agent": "Mozilla/5.0" },
    });

    const writer = fs.createWriteStream(tmpFile);
    resp.data.pipe(writer);
    await new Promise((resolve, reject) => {
      writer.on("finish", resolve);
      writer.on("error", reject);
      resp.data.on("error", (err) => {
        writer.destroy();
        reject(err);
      });
    });

    fs.renameSync(tmpFile, localPath);
    if (process.platform !== "win32") fs.chmodSync(localPath, 0o755);
    logger?.info?.("Binary cloudflared siap digunakan.");
    return localPath;
  } catch (err) {
    try {
      if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
    } catch {}
    throw err;
  }
}

export async function startCloudflareTunnel({ logger } = {}) {
  const token = normalizeTunnelToken(process.env.CF_TUNNEL_TOKEN);
  if (!token) return null;

  stopRequested = false;

  let binPath;
  try {
    binPath = await ensureCloudflaredBinary(logger);
  } catch (err) {
    logger?.error?.("CF_TUNNEL", `Gagal menyiapkan cloudflared: ${err?.message || err}`);
    return null;
  }

  let loggedConnect = false;

  let reconnectTimer = null;
  const scheduleRestart = () => {
    if (stopRequested || reconnectTimer) return;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      launch();
    }, 10000);
    reconnectTimer.unref?.();
  };

  const launch = () => {
    if (stopRequested) return;
    const child = spawn(binPath, ["tunnel", "--no-autoupdate", "run"], {
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, TUNNEL_TOKEN: token },
      windowsHide: true,
    });
    activeProc = child;

    const onOutput = (chunk) => {
      const text = String(chunk || "");
      if (!loggedConnect && /Registered tunnel connection|Connection .* registered/i.test(text)) {
        loggedConnect = true;
        logger?.info?.("Cloudflare Tunnel terhubung ke edge Cloudflare.");
      }
      if (/failed|error|unauthorized|invalid/i.test(text)) {
        const cleanLine = text
          .split(/\r?\n/)
          .find((l) => /failed|error|unauthorized|invalid/i.test(l))
          ?.replaceAll(token, "[TOKEN]");
        if (cleanLine && !/context canceled/i.test(cleanLine)) {
          logger?.warn?.("CF_TUNNEL", cleanLine.slice(0, 220));
        }
      }
    };

    child.stdout?.on("data", onOutput);
    child.stderr?.on("data", onOutput);

    child.on("error", (err) => {
      if (activeProc === child) activeProc = null;
      logger?.error?.("CF_TUNNEL", `Gagal menjalankan cloudflared: ${err?.message || err}`);
      scheduleRestart();
    });

    child.on("exit", (code) => {
      if (activeProc === child) activeProc = null;
      if (stopRequested) return;
      logger?.warn?.("CF_TUNNEL", `Tunnel berhenti (code=${code}), menyambung ulang dalam 10s...`);
      scheduleRestart();
    });
  };

  const cleanup = () => {
    stopRequested = true;
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    try {
      activeProc?.kill("SIGKILL");
    } catch {}
  };
  const onSignal = () => {
    cleanup();
    process.exit(0);
  };
  process.once("exit", cleanup);
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);

  launch();
  return cleanup;
}

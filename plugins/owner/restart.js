import { exec } from "node:child_process";
import { promisify } from "node:util";
import { res } from "../../src/response.js";

const execPromise = promisify(exec);

const restartPlugin = {
  cmd: ["restart", "reboot", "update", "gitpull", "pull"],
  category: "owner",
  desc: "Memperbarui bot dari repositori GitHub dan memulai ulang sistem",
  exec: async (m, { sock }) => {
    if (!m.isOwner) return m.reply(res.owner);

    await sock.sendMessage(m.from, { react: { text: "⏳", key: m.key } });
    const waitMsg = await m.reply("_Memeriksa pembaruan dan menyiapkan restart bot..._");

    let updateLog = "";
    let isUpdated = false;

    try {
      const { stdout, stderr } = await execPromise("git pull origin main");
      const output = (stdout || stderr || "").trim();
      if (output.includes("Already up to date") || output.includes("Sudah dalam versi terbaru")) {
        updateLog = "Sudah dalam versi terbaru.";
      } else {
        updateLog = output.slice(0, 300);
        isUpdated = true;
        if (output.includes("package.json")) globalThis.__celInstallPending = true;
      }
    } catch (err) {
      console.warn("[RESTART UPDATE WARN]", err.message);
      updateLog = "Update Git dilewati (proses tetap dimulai ulang).";
    }

    // Tetap ditandai sampai berhasil: .update berikutnya melihat "Already up to date" padahal paketnya belum terpasang.
    if (globalThis.__celInstallPending) {
      try {
        // --no-save: package-lock.json yang berubah sendiri akan menggagalkan git pull berikutnya.
        await execPromise("npm install --no-save --no-audit --no-fund");
        globalThis.__celInstallPending = false;
      } catch (err) {
        await sock.sendMessage(m.from, { react: { text: "❌", key: m.key } });
        return sock.sendMessage(m.from, {
          text: res.error(`Kode baru sudah diunduh, tetapi pemasangan paket gagal. Restart dibatalkan. Coba lagi dengan ${m.prefix}update.\n\n${err.message.slice(-500)}`),
          edit: waitMsg.key,
        });
      }
    }

    let caption = `*RESTART & AUTO UPDATE*\n\n`;
    caption += `> *Status Git:* ${isUpdated ? "Pembaruan diterapkan" : "Versi terbaru"}\n`;
    if (updateLog) caption += `> *Detail:* ${updateLog}\n\n`;
    caption += `_Memulai ulang proses bot sekarang..._`;

    await sock.sendMessage(m.from, { react: { text: "✅", key: m.key } });
    await sock.sendMessage(m.from, { text: caption.trim(), edit: waitMsg.key });

    setTimeout(() => process.exit(0), 1200);
  },
};

export default restartPlugin;

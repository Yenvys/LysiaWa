import os from "node:os";
import { Tools } from "../../src/utils.js";
import { formatUptime } from "../../src/utils.js";

const info = {
  cmd: ["stats", "info", "i"],
  category: "system",
  desc: "Menampilkan informasi detail spesifikasi bot",
  exec: async (m) => {
    const totalMem = os.totalmem();
    const usedMem = totalMem - os.freemem();
    const cpus = os.cpus();

    const infoText = `*♯ SYSTEM STATS*
> Hostname : ${os.hostname()}
> OS : ${os.type()} ${os.release()}
> Platform : ${os.platform()}
> OS Uptime : ${formatUptime(os.uptime())}
*♯ CPU & MEMORY*
> CPU Model : ${cpus[0]?.model?.trim() || "Unknown"}
> CPU Cores : ${cpus.length} core(s)
> RAM Total : ${Tools.formatSize(totalMem)}
> RAM Used : ${Tools.formatSize(usedMem)}
> Mem Usage : ${Tools.formatSize(process.memoryUsage().rss)}
*♯ RUNTIME*
> Node.js : ${process.version}
> V8 Engine : ${process.versions.v8}
> Bot Time : ${formatUptime(process.uptime())}`.trim();

    await m.reply(infoText);
  },
};

export default info;

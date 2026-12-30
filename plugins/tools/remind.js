import { res } from "../../src/response.js";
import {
  addReminder,
  clearReminders,
  deleteReminder,
  getDueReminders,
  listReminders,
  rescheduleReminder,
} from "../../src/database.js";
import { getQuotedText, normJid, Tools } from "../../src/utils.js";
import { canManage } from "../../src/utils.js";

const WIB_OFFSET_MS = 7 * 3600 * 1000;
const DAY_MS = 24 * 3600 * 1000;

const MAX_REMINDERS = 10;

const DURATION_MULTIPLIERS = {
  s: 1000,
  dtk: 1000,
  detik: 1000,
  m: 60 * 1000,
  mnt: 60 * 1000,
  menit: 60 * 1000,
  j: 3600 * 1000,
  h: 3600 * 1000,
  jam: 3600 * 1000,
  hr: DAY_MS,
  d: DAY_MS,
  hari: DAY_MS,
};

function formatWibDateTime(epochMs) {
  const wib = new Date(epochMs + WIB_OFFSET_MS);
  const dd = String(wib.getUTCDate()).padStart(2, "0");
  const mm = String(wib.getUTCMonth() + 1).padStart(2, "0");
  const hh = String(wib.getUTCHours()).padStart(2, "0");
  const min = String(wib.getUTCMinutes()).padStart(2, "0");
  const days = ["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"];
  const dayName = days[wib.getUTCDay()];
  return `${dayName}, ${dd}/${mm} ${hh}:${min} WIB`;
}

function wibClockToEpoch(hour, minute, dayOffset = 0, now = Date.now()) {
  const wibNow = new Date(now + WIB_OFFSET_MS);
  const utcCandidate =
    Date.UTC(
      wibNow.getUTCFullYear(),
      wibNow.getUTCMonth(),
      wibNow.getUTCDate() + dayOffset,
      hour,
      minute,
      0,
      0
    ) - WIB_OFFSET_MS;
  if (dayOffset === 0 && utcCandidate <= now) return utcCandidate + DAY_MS;
  return utcCandidate;
}

function parseDurationPrefix(input) {
  // Cocokkan gabungan seperti "1j30m", "2h15m", "10 menit", "45s"
  let cursor = input.trim();
  let totalMs = 0;
  let matchedAny = false;

  const tokenRe = /^(\d+)\s*(detik|dtk|menit|mnt|jam|hari|hr|s|m|j|h|d)(?=\s|\d|$)/i;
  while (cursor) {
    const m = cursor.match(tokenRe);
    if (!m) break;
    const amount = Number(m[1]);
    const unit = m[2].toLowerCase();
    const mult = DURATION_MULTIPLIERS[unit];
    if (!mult || amount <= 0) break;
    totalMs += amount * mult;
    matchedAny = true;
    cursor = cursor.slice(m[0].length).trimStart();
  }

  return matchedAny ? { durationMs: totalMs, rest: cursor.trim() } : null;
}

function parseReminderInput(rawInput, now = Date.now()) {
  let working = String(rawInput || "").trim();
  if (!working) return null;

  let repeatMode = false;
  let dailyMode = false;
  const repeatMatch = working.match(/^(?:tiap|setiap|every|harian|daily)\b\s*(.*)$/i);
  if (repeatMatch) {
    repeatMode = true;
    dailyMode = /^(?:harian|daily)\b/i.test(working);
    working = (repeatMatch[1] || "").trim();
  }

  // 1. Format durasi relatif (misal: 30m, 2j15m, 10 detik)
  const dur = parseDurationPrefix(working);
  if (dur) {
    return {
      dueAt: now + dur.durationMs,
      repeatMs: repeatMode ? dur.durationMs : 0,
      message: dur.rest,
    };
  }

  // 2. Format hari relatif + jam opsional (besok / lusa [HH:MM | pagi/siang/sore/malam])
  const dayMatch = working.match(
    /^(besok|lusa)(?:\s+(?:jam\s+|pukul\s+)?(?:(\d{1,2})[:.](\d{2})|(pagi|siang|sore|malam)))?(?:\s+(.*))?$/i
  );
  if (dayMatch) {
    const dayOffset = dayMatch[1].toLowerCase() === "lusa" ? 2 : 1;
    let hour = 8;
    let minute = 0;
    if (dayMatch[2] !== undefined) {
      hour = Number(dayMatch[2]);
      minute = Number(dayMatch[3]);
    } else if (dayMatch[4]) {
      const periodHours = { pagi: 8, siang: 12, sore: 16, malam: 20 };
      hour = periodHours[dayMatch[4].toLowerCase()] ?? 8;
    }
    if (hour > 23 || minute > 59) return null;
    return {
      dueAt: wibClockToEpoch(hour, minute, dayOffset, now),
      repeatMs: repeatMode || dailyMode ? DAY_MS : 0,
      message: (dayMatch[5] || "").trim(),
    };
  }

  // 3. Format jam spesifik (misal: 20:30, 07.00, jam 21:00)
  const clockMatch = working.match(/^(?:(?:jam|pukul)\s+)?(\d{1,2})[:.](\d{2})(?:\s*(?:wib))?(?:\s+(.*))?$/i);
  if (clockMatch) {
    const hour = Number(clockMatch[1]);
    const minute = Number(clockMatch[2]);
    if (hour > 23 || minute > 59) return null;
    return {
      dueAt: wibClockToEpoch(hour, minute, 0, now),
      repeatMs: repeatMode || dailyMode ? DAY_MS : 0,
      message: (clockMatch[3] || "").trim(),
    };
  }

  return null;
}

const MAX_SEND_TRIES = 10;
const sendTries = new Map();
let sending = false;

async function processDueReminders() {
  const sock = globalThis.__celRemindSock;
  if (sending || !sock?.ws?.isOpen) return;

  sending = true;
  try {
    const now = Date.now();
    for (const r of getDueReminders(now)) {
      const userTag = normJid(r.user_jid);
      const repeatNote = r.repeat_ms > 0 ? "\n_Pengingat berulang dijadwalkan otomatis berikutnya._" : "";
      const text = `⏰ *PENGINGAT*\n\n@${userTag}, waktunya: *${r.message}*${repeatNote}`;
      try {
        await sock.sendMessage(r.chat_jid, { text, mentions: [r.user_jid] });
      } catch (err) {
        console.error("[REMIND_SEND_ERR]", err.message);
        const tries = (sendTries.get(r.id) || 0) + 1;
        sendTries.set(r.id, tries);
        if (tries < MAX_SEND_TRIES) continue;
      }

      sendTries.delete(r.id);
      if (r.repeat_ms > 0) {
        let nextDue = r.due_at + r.repeat_ms;
        while (nextDue <= now) nextDue += r.repeat_ms;
        rescheduleReminder(r.id, nextDue);
      } else {
        deleteReminder(r.id);
      }
    }
  } finally {
    sending = false;
  }
}

const remind = {
  cmd: ["remind", "reminder", "ingetin", "alarm"],
  category: "tools",
  desc: "Asisten pengingat pribadi & grup dengan timer fleksibel (WIB)",
  attach: async (sock) => {
    globalThis.__celRemindSock = sock;
    if (!globalThis.__celRemindTimer) {
      globalThis.__celRemindTimer = setInterval(() => {
        processDueReminders().catch((e) => console.error("[REMIND_LOOP_ERR]", e.message));
      }, 10000);
      setTimeout(() => {
        processDueReminders().catch(() => {});
      }, 2500);
    }
  },
  exec: async (m, { sock, args, query, command }) => {
    const sub = (args[0] || "").toLowerCase();

    if (sub === "list" || sub === "daftar") {
      const rows = listReminders(m.from);
      if (!rows.length) {
        return m.reply(res.empty("Belum ada pengingat aktif di chat ini."));
      }
      const now = Date.now();
      const lines = rows.map((r) => {
        const remain = Math.max(0, Math.floor((r.due_at - now) / 1000));
        const repeatTag = r.repeat_ms > 0 ? " 🔁" : "";
        return `• *#${r.id}*${repeatTag} _${formatWibDateTime(r.due_at)}_ (${Tools.runtime(remain)})\n  ${r.message}`;
      });
      return m.reply(`*DAFTAR PENGINGAT (${rows.length})*\n\n${lines.join("\n\n")}\n\n_Hapus: ${m.prefix}${command} del <id>_`);
    }

    if (sub === "del" || sub === "hapus" || sub === "delete" || sub === "batal") {
      const id = Number(args[1]);
      if (!Number.isInteger(id) || id <= 0) {
        return m.reply(res.format(m.prefix, `${command} del <id>`, "1"));
      }
      const target = listReminders(m.from).find((r) => r.id === id);
      if (!target) return m.reply(res.empty(`Pengingat #${id} tidak ditemukan di chat ini.`));
      if (!canManage(m, target.user_jid)) return m.reply(res.warn("Hanya pembuat pengingat, admin, atau owner yang bisa menghapusnya."));
      deleteReminder(id, m.from);
      await m.react("🗑️");
      return m.reply(res.success(`Pengingat *#${id}* dibatalkan.`));
    }

    if (sub === "clear" || sub === "reset") {
      if (m.isGroup && !m.isOwner && !m.isAdmin) return m.reply(res.admin);
      const count = clearReminders(m.from);
      await m.react("🗑️");
      return m.reply(res.success(`Membersihkan *${count}* pengingat di chat ini.`));
    }

    const raw = (query || args.join(" ") || "").trim();
    const parsed = parseReminderInput(raw);
    if (!parsed) {
      return m.reply(
        res.format(
          m.prefix,
          `${command} <waktu> <pesan>`,
          [
            "30m angkat jemuran",
            "2j15m rapat kelompok",
            "20:30 minum obat",
            "besok 07:00 bawa KTP",
            "tiap 1d belajar 15 menit",
          ],
          "Bisa juga reply pesan lalu ketik `.remind 15m`.\n" +
            `• Lihat list: \`${m.prefix}${command} list\`\n` +
            `• Hapus: \`${m.prefix}${command} del <id>\``,
          "Pengingat Otomatis (WIB)"
        )
      );
    }

    if (parsed.repeatMs > 0 && parsed.repeatMs < 3_600_000) {
      return m.reply(res.warn("Pengingat berulang paling cepat tiap 1 jam."));
    }
    if (listReminders(m.from).filter((r) => r.user_jid === m.sender).length >= MAX_REMINDERS) {
      return m.reply(res.warn(`Maksimal ${MAX_REMINDERS} pengingat aktif per orang di tiap chat. Hapus salah satu dulu.`));
    }

    const finalMsg = parsed.message || getQuotedText(m);
    if (!finalMsg) {
      return m.reply(res.warn(`Tulis isi pengingatnya setelah waktu, contoh: *${m.prefix}${command} 30m cek kompor*`));
    }

    const id = addReminder({
      chatJid: m.from,
      userJid: m.sender,
      message: finalMsg,
      dueAt: parsed.dueAt,
      repeatMs: parsed.repeatMs,
    });

    const remainSec = Math.max(1, Math.floor((parsed.dueAt - Date.now()) / 1000));
    await m.react("⏰");
    return m.reply(
      res.success(
        `Siap, nanti diingetin! (*#${id}*)\n` +
          `> *Waktu:* ${formatWibDateTime(parsed.dueAt)} (_${Tools.runtime(remainSec)} lagi_)\n` +
          (parsed.repeatMs > 0 ? `> *Berulang:* Ya\n` : "") +
          `> *Catatan:* ${finalMsg}`
      )
    );
  },
};

export default remind;

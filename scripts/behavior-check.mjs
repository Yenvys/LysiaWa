// Uji perilaku memakai kode asli. Datanya di folder sementara dan internetnya diganti tiruan,
// jadi data/ milik bot tidak tersentuh. Jalankan: npm run check
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { after, beforeEach } from "node:test";
import { fileURLToPath } from "node:url";
import axios from "axios";
import { proto } from "baileys";
import sharp from "sharp";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "cel-uji-"));
// Harus sebelum kode bot dimuat: src/paths.js mengunci lokasi data/ dari folder kerja.
process.chdir(TMP);
process.env.NODE_ENV = "production"; // tanpa pemantau perubahan plugin
process.env.PATH = ""; // yt-dlp yang terpasang di komputer tidak ikut dipakai
delete process.env.OWNER_NUMBERS;
for (const level of ["log", "info", "warn", "error"]) console[level] = () => {};

const load = (file) => import(new URL(`../${file}`, import.meta.url));

// ---------- Internet tiruan ----------
let requested = [];
let respond = () => null; // (url) => { status, headers, body }

async function fakeNet(url, onRedirect) {
  requested.push(String(url));
  const hit = respond(String(url));
  if (!hit) throw new Error(`Uji tanpa internet: ${url}`);
  const next = hit.headers?.location;
  if (!next || !onRedirect) return hit;
  onRedirect(new URL(next));
  return fakeNet(next, onRedirect);
}
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, opts = {}) => {
  const hit = await fakeNet(url, opts.redirect !== "manual" && (() => {}));
  const body = hit.body && !Buffer.isBuffer(hit.body) ? JSON.stringify(hit.body) : hit.body;
  return new Response(body, { status: hit.status ?? 200, headers: hit.headers });
};
axios.defaults.adapter = async (config) => {
  const hit = await fakeNet(axios.getUri(config), config.maxRedirects !== 0 && (config.beforeRedirect ?? (() => {})));
  return { data: hit.body, status: hit.status ?? 200, statusText: "", headers: hit.headers ?? {}, config, request: {} };
};

// ---------- WhatsApp tiruan ----------
const GROUP = "120363000000000001@g.us";
const OTHER_GROUP = "120363000000000002@g.us";
const USER = "620000000001@s.whatsapp.net";
const BOT = "620000000500@s.whatsapp.net";
const OWNER = "620000000099";
const OWNER_LID = "99000000000099@lid";

function fakeSock(extra = {}) {
  const calls = [];
  const spy = (name, result) => async (...args) => {
    calls.push({ name, args });
    return result;
  };
  return {
    calls,
    did: (name) => calls.filter((c) => c.name === name).map((c) => c.args),
    ev: new EventEmitter(),
    ws: { isOpen: true },
    user: { id: BOT },
    sendMessage: spy("sendMessage", { key: { id: "TERKIRIM", remoteJid: GROUP, fromMe: true } }),
    relayMessage: spy("relayMessage", "TERKIRIM"),
    updateBlockStatus: spy("updateBlockStatus"),
    groupParticipantsUpdate: spy("groupParticipantsUpdate", []),
    chatModify: spy("chatModify"),
    updateProfileName: spy("updateProfileName"),
    groupMetadata: async (id) => ({
      id,
      subject: "Grup Uji",
      participants: [
        { id: BOT, admin: "admin" },
        { id: USER, admin: null },
      ],
    }),
    ...extra,
  };
}

function fakeMsg(extra = {}) {
  const replies = [];
  return {
    from: GROUP,
    sender: USER,
    isGroup: true,
    isOwner: false,
    isAdmin: false,
    isBotAdmin: true,
    prefix: ".",
    key: { id: "PESAN", remoteJid: GROUP, participant: USER },
    text: "",
    body: "",
    mentionedJid: [],
    quoted: null,
    replies,
    reply: async (text) => {
      replies.push(String(text));
      return { key: { id: "BALASAN" } };
    },
    react: async () => {},
    ...extra,
  };
}

const plugin = async (file, cmd) =>
  [].concat((await load(file)).default).find((p) => [].concat(p.cmd ?? []).includes(cmd));

async function run(file, cmd, m, { sock = fakeSock(), input = "", handler } = {}) {
  const args = input.split(" ").filter(Boolean);
  Object.assign(m, { args, query: input });
  await (await plugin(file, cmd)).exec(m, { sock, handler, command: cmd, args, query: input, text: input });
  return m.replies.join("\n");
}

const settle = () => new Promise((r) => setTimeout(r, 30));
const quietLog = { info() {}, warn() {}, error() {}, cmd() {}, universal() {}, color: (_code, text) => text };
const newHandler = async () => new (await load("src/handler.js")).Handler({ pluginDir: TMP, logger: quietLog });

const { config } = await load("src/config.js");
const { getGroupSettings, updateGroupSettings, getWhitelistedGroups, addReminder, listReminders } = await load("src/database.js");
const UserRPG = (await load("src/rpg/schema.js")).default;

beforeEach(() => {
  requested = [];
  respond = () => null;
  config.ownerNumbers = [OWNER];
  config.botName = "Lysia";
});

after(async () => {
  (await load("src/database.js")).default.close();
  process.chdir(ROOT);
  fs.rmSync(TMP, { recursive: true, force: true });
});

// ---------- .rvo ----------
const sha256 = (buf) => crypto.createHash("sha256").update(buf).digest();

// Foto sekali lihat yang disandikan seperti di server WhatsApp.
function viewOncePhoto(text) {
  const plain = Buffer.from(text);
  const mediaKey = crypto.randomBytes(32);
  const keys = Buffer.from(crypto.hkdfSync("sha256", mediaKey, Buffer.alloc(0), "WhatsApp Image Keys", 112));
  const iv = keys.subarray(0, 16);
  const cipher = crypto.createCipheriv("aes-256-cbc", keys.subarray(16, 48), iv);
  const enc = Buffer.concat([cipher.update(plain), cipher.final()]);
  const mac = crypto.createHmac("sha256", keys.subarray(48, 80)).update(iv).update(enc).digest().subarray(0, 10);
  const body = Buffer.concat([enc, mac]);
  const imageMessage = {
    mimetype: "image/jpeg",
    directPath: `/v/${sha256(plain).toString("hex")}`,
    mediaKey,
    fileSha256: sha256(plain),
    fileEncSha256: sha256(body),
    fileLength: plain.length,
    viewOnce: true,
  };
  return { plain, body, directPath: imageMessage.directPath, message: { viewOnceMessageV2: { message: { imageMessage } } } };
}

const emptyViewOnce = { viewOnceMessageV2: { message: { imageMessage: { viewOnce: true, mimetype: "image/jpeg" } } } };
const quoteViewOnce = (id) => ({
  id,
  sender: "620000000002@s.whatsapp.net",
  isViewOnce: true,
  message: emptyViewOnce,
  key: { id, remoteJid: GROUP, participant: "620000000002@s.whatsapp.net" },
});
const sentImages = (sock) => sock.did("sendMessage").map(([, content]) => content.image).filter(Boolean).map(String);

test(".rvo tidak mengirim foto sekali lihat dari obrolan lain", async () => {
  const secret = viewOncePhoto("foto rahasia dari obrolan lain");
  respond = (url) => (url.includes(secret.directPath) ? { body: secret.body } : null);
  const sock = fakeSock();
  await (await plugin("plugins/tools/rvo.js", "rvo")).attach(sock);
  proto.Message.decode(proto.Message.encode(secret.message).finish());

  await run("plugins/tools/rvo.js", "rvo", fakeMsg({ quoted: quoteViewOnce("TAK-PERNAH-SAMPAI") }), { sock });
  assert.deepEqual(sentImages(sock), []);
});

test(".rvo mengirim foto sekali lihat yang dibalas", async () => {
  const photo = viewOncePhoto("foto yang dibalas");
  respond = (url) => (url.includes(photo.directPath) ? { body: photo.body } : null);
  const sock = fakeSock();
  (await load("src/helper.js")).store.bind(sock.ev, sock);
  await (await plugin("plugins/tools/rvo.js", "rvo")).attach(sock);
  sock.ev.emit("messages.upsert", {
    type: "notify",
    messages: [{ key: { id: "VO-1", remoteJid: GROUP, participant: "620000000002@s.whatsapp.net" }, message: photo.message }],
  });

  await run("plugins/tools/rvo.js", "rvo", fakeMsg({ quoted: quoteViewOnce("VO-1") }), { sock });
  assert.deepEqual(sentImages(sock), ["foto yang dibalas"]);
});

// ---------- .claude ----------
const UUID = "11111111-1111-4111-8111-111111111111";

test(".claude menolak selain owner tanpa menghubungi akun Claude", async () => {
  fs.writeFileSync("data/config/claude_config.json", JSON.stringify({ cookie: "sessionKey=uji", orgId: UUID, chatId: UUID }));
  assert.match(await run("plugins/ai/claude.js", "claude", fakeMsg(), { input: "halo" }), /khusus untuk Owner/);
  assert.deepEqual(requested, []);
});

test("Claude tidak memakai obrolan terakhir owner saat obrolan bot belum diatur", async () => {
  fs.writeFileSync("data/config/claude_config.json", JSON.stringify({ cookie: "sessionKey=uji", orgId: UUID }));
  respond = () => ({ body: [{ uuid: "22222222-2222-4222-8222-222222222222", name: "Obrolan pribadi" }] });
  const { ensureConfigReady } = await load("src/scrape/claude.js");
  await assert.rejects(ensureConfigReady(), /CHAT_ID Claude belum diatur/);
});

// ---------- Alamat dalam jaringan ----------
const INSIDE = "http://127.0.0.1:8080/a.png";
const PUBLIC = "http://93.184.216.34/a.png";
const inside = () => requested.filter((url) => url.startsWith("http://127.0.0.1"));
const redirect = (location) => ({ status: 302, headers: { location } });
const newPhoto = () => sharp({ create: { width: 40, height: 30, channels: 3, noise: { type: "gaussian", mean: 128, sigma: 40 } } }).jpeg().toBuffer();

for (const [file, cmd, input] of [
  ["plugins/downloader/facebook.js", "fb", `${INSIDE}?facebook.com`],
  ["plugins/downloader/facebook.js", "fb", `${INSIDE}/share/?facebook.com`],
  ["plugins/downloader/facebook.js", "fb", "https://www.facebook.com/reel/1"],
  ["plugins/admin/setgc.js", "tema", INSIDE],
  ["plugins/admin/setgc.js", "tema", PUBLIC],
  ["plugins/media/hd.js", "swhd", PUBLIC],
  ["plugins/media/musicvid.js", "musicvid", `lagu media=${PUBLIC}`],
]) {
  test(`.${cmd} ${input} tidak membuka alamat dalam jaringan`, async () => {
    respond = (url) => (url === PUBLIC || url === "https://www.facebook.com/reel/1" ? redirect(INSIDE) : null);
    await run(file, cmd, fakeMsg({ isAdmin: true }), { input });
    assert.deepEqual(inside(), []);
  });
}

test("paket stiker tidak membuka alamat dalam jaringan", async () => {
  const { downloadStickerPack } = await load("src/lib/stickerpack.js");
  await assert.rejects(downloadStickerPack(fakeSock(), { url: INSIDE }));
  assert.deepEqual(inside(), []);
});

test(".fb tetap mengikuti tautan pendek Facebook", async () => {
  const photo = await newPhoto();
  respond = (url) =>
    ({
      "https://fb.watch/abc": redirect("https://www.facebook.com/watch?v=1"),
      "https://www.facebook.com/watch?v=1": redirect("https://m.facebook.com/watch?v=1"),
      "https://m.facebook.com/watch?v=1": { body: '<meta property="og:image" content="https://scontent.xx.fbcdn.net/a.jpg">' },
      "https://scontent.xx.fbcdn.net/a.jpg": { body: photo },
    })[url];
  const sock = fakeSock();
  await run("plugins/downloader/facebook.js", "fb", fakeMsg(), { sock, input: "https://fb.watch/abc" });
  assert.deepEqual(sock.did("sendMessage").map(([, c]) => c.image).filter(Boolean), [photo]);
});

test(".swhd memproses foto dari tautan umum dan menolak yang di atas 100 MB", async () => {
  const photo = await newPhoto();
  respond = (url) => (url === PUBLIC ? { body: photo, headers: { "content-type": "image/jpeg" } } : null);
  const sock = fakeSock();
  await run("plugins/media/hd.js", "swhd", fakeMsg(), { sock, input: PUBLIC });
  assert.ok(sock.did("sendMessage").some(([, c]) => c.document), "foto HD tidak terkirim");

  respond = (url) => (url === PUBLIC ? { body: Buffer.alloc(101 * 1024 * 1024), headers: { "content-type": "image/jpeg" } } : null);
  assert.match(await run("plugins/media/hd.js", "swhd", fakeMsg(), { input: PUBLIC }), /melebihi batas 100 MB/);
});

test(".remini memperbesar foto sendiri dan tidak mengunggahnya ke tempat umum", async () => {
  const photo = await newPhoto();
  const sock = fakeSock();
  await run("plugins/media/hd.js", "remini", fakeMsg({ quoted: { mimetype: "image/jpeg", download: async () => photo } }), { sock });
  assert.ok(!requested.some((url) => url.includes("catbox")), "foto diunggah ke catbox");
  const { width } = await sharp(sock.did("sendMessage").map(([, c]) => c.image).find(Boolean)).metadata();
  assert.equal(width, 80);
});

test("poster yang gagal digambar memberi tahu pengguna dan tidak menyumbat antrean", async () => {
  const quoted = { mimetype: "image/jpeg", download: async () => Buffer.from("bukan foto") };
  for (const sender of [USER, "620000000002@s.whatsapp.net"]) {
    const sock = fakeSock();
    await run("plugins/media/musicvid.js", "pm3", fakeMsg({ sender, quoted }), { sock, input: "Teks | Lagu" });
    assert.match(sock.did("sendMessage").map(([, c]) => c.text).join("\n"), /Foto tidak valid/);
  }
});

// ---------- Defender ----------
let msgCount = 0;
const incoming = (message, extra = {}) => ({
  key: { id: `MASUK-${++msgCount}`, remoteJid: GROUP, participant: extra.sender ?? USER, ...extra.key },
  pushName: "Anggota",
  messageTimestamp: Math.floor(Date.now() / 1000),
  message,
});
const deletedMessages = (sock) => sock.did("sendMessage").filter(([, content]) => content.delete);

test("album 30 foto tidak dihapus, dan pengirimnya tidak diblokir atau dikeluarkan", async () => {
  const handler = await newHandler();
  const sock = fakeSock();
  for (let i = 0; i < 30; i++) {
    const association = { associationType: 1, parentMessageKey: { id: "ALBUM", remoteJid: GROUP } };
    await handler._handleIncomingMessage(
      sock,
      incoming({ imageMessage: { mimetype: "image/jpeg" }, messageContextInfo: { messageAssociation: association } }, { sender: "620000000010@s.whatsapp.net" })
    );
  }
  assert.deepEqual([sock.did("updateBlockStatus"), sock.did("groupParticipantsUpdate"), deletedMessages(sock)], [[], [], []]);
});

test("8 foto yang diteruskan sekaligus dianggap wajar", async () => {
  const handler = await newHandler();
  const sock = fakeSock();
  for (let i = 0; i < 8; i++) {
    await handler._handleIncomingMessage(
      sock,
      incoming({ imageMessage: { mimetype: "image/jpeg", jpegThumbnail: Buffer.alloc(3000, 200) } }, { sender: "620000000013@s.whatsapp.net" })
    );
  }
  assert.deepEqual([sock.did("updateBlockStatus"), deletedMessages(sock)], [[], []]);
});

test("15 pesan cepat dianggap wajar", async () => {
  const handler = await newHandler();
  const sock = fakeSock();
  for (let i = 0; i < 15; i++) await handler._handleIncomingMessage(sock, incoming({ conversation: `halo ${i}` }, { sender: "620000000011@s.whatsapp.net" }));
  assert.deepEqual([sock.did("updateBlockStatus"), deletedMessages(sock)], [[], []]);
});

test("banjir pesan hanya dihapus, pengirimnya tidak diblokir atau dikeluarkan", async () => {
  const handler = await newHandler();
  const sock = fakeSock();
  for (let i = 0; i < 40; i++) await handler._handleIncomingMessage(sock, incoming({ conversation: `spam ${i}` }, { sender: "620000000012@s.whatsapp.net" }));
  assert.ok(deletedMessages(sock).length > 0, "pesan banjir tidak dihapus");
  assert.deepEqual([sock.did("updateBlockStatus"), sock.did("groupParticipantsUpdate")], [[], []]);
});

test("status dengan jenis baru cukup diabaikan, pembuatnya tidak diblokir", async () => {
  const handler = await newHandler();
  const sock = fakeSock();
  await handler._handleIncomingMessage(sock, incoming({ pollCreationMessageV3: { name: "Makan apa?" } }, { key: { remoteJid: "status@broadcast" } }));
  assert.deepEqual(sock.calls, []);
});

test("pesan perusak WhatsApp tetap diblokir dan dikeluarkan", async () => {
  const handler = await newHandler();
  const sock = fakeSock();
  await handler._handleIncomingMessage(sock, incoming({ conversation: "ꦾ".repeat(80) }, { sender: USER }));
  assert.deepEqual(sock.did("updateBlockStatus"), [[USER, "block"]]);
  assert.deepEqual(sock.did("groupParticipantsUpdate"), [[GROUP, [USER], "remove"]]);
});

test("anti-link membiarkan tautan grup sendiri dan menghapus tautan grup lain sekali saja", async () => {
  const chat = "120363000000000007@g.us";
  getGroupSettings(chat);
  updateGroupSettings(chat, "whitelist", 1);
  updateGroupSettings(chat, "antilink", 1);
  const handler = await newHandler();
  handler.plugins.set("antilink", await plugin("plugins/admin/anti.js", "antilink"));
  const deletions = async (link) => {
    const sock = fakeSock({ groupInviteCode: async () => "KODEGRUP" });
    await handler._handleIncomingMessage(sock, incoming({ conversation: `https://chat.whatsapp.com/${link}` }, { sender: USER, key: { remoteJid: chat } }));
    return deletedMessages(sock).length;
  };
  assert.equal(await deletions("invite/KODEGRUP"), 0);
  assert.equal(await deletions("GRUPLAIN"), 1);
});

// ---------- Anti-kudeta & kickall ----------
async function antiKudetaRemovals(event) {
  getGroupSettings(GROUP);
  updateGroupSettings(GROUP, "antikudeta", 1);
  const sock = fakeSock();
  await (await plugin("plugins/admin/anti.js", "antikudeta")).attach(sock);
  sock.ev.emit("group-participants.update", { id: GROUP, participants: [{ id: "620000000020@s.whatsapp.net" }], action: "remove", ...event });
  await settle();
  return sock.did("groupParticipantsUpdate").filter(([, , action]) => action === "remove").map(([, targets]) => targets[0]);
}

test("anti-kudeta mengenali owner yang nomornya disamarkan WhatsApp (LID)", async () => {
  assert.deepEqual(await antiKudetaRemovals({ author: OWNER_LID, authorPn: `${OWNER}@s.whatsapp.net` }), []);
});

test("anti-kudeta tetap mengeluarkan admin lain yang mengeluarkan anggota", async () => {
  assert.deepEqual(await antiKudetaRemovals({ author: "88000000000088@lid", authorPn: "620000000088@s.whatsapp.net" }), ["88000000000088@lid"]);
});

test(".kickall tidak mengeluarkan owner, bot, dan admin", async () => {
  const sock = fakeSock({
    groupMetadata: async () => ({
      subject: "Grup Uji",
      participants: [
        { id: "50000000000500@lid", phoneNumber: BOT, admin: null },
        { id: OWNER_LID, phoneNumber: `${OWNER}@s.whatsapp.net`, admin: null },
        { id: "70000000000070@lid", phoneNumber: "620000000070@s.whatsapp.net", admin: "admin" },
        { id: "60000000000060@lid", phoneNumber: "620000000060@s.whatsapp.net", admin: null },
      ],
    }),
  });
  await run("plugins/admin/kick.js", "kickall", fakeMsg({ isAdmin: true }), { sock });
  assert.deepEqual(sock.did("groupParticipantsUpdate"), [[GROUP, ["60000000000060@lid"], "remove"]]);
});

test(".kick menolak owner yang nomornya disamarkan WhatsApp (LID)", async () => {
  const from = "120363000000000006@g.us";
  const sock = fakeSock({
    groupMetadata: async () => ({ subject: "Grup Uji", participants: [{ id: "91000000000091@lid", phoneNumber: `${OWNER}@s.whatsapp.net`, admin: null }] }),
  });
  await run("plugins/admin/kick.js", "kick", fakeMsg({ from, isAdmin: true, mentionedJid: ["91000000000091@lid"] }), { sock });
  assert.deepEqual(sock.did("groupParticipantsUpdate"), []);
});

// ---------- Pengingat ----------
test("pengingat tidak hilang saat gagal terkirim", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout"] });
  const tick = async () => {
    t.mock.timers.tick(10_000);
    for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
  };
  const remind = await plugin("plugins/tools/remind.js", "remind");
  const due = (chatJid) => addReminder({ chatJid, userJid: USER, message: "minum obat", dueAt: Date.now() - 1000 });
  let online = false;
  let sent = 0;
  const sock = {
    ws: { isOpen: true },
    sendMessage: async (jid) => {
      if (!online || jid === OTHER_GROUP) throw new Error("Connection Closed");
      sent++;
    },
  };
  await remind.attach(sock);

  due(GROUP);
  await tick();
  assert.equal(listReminders(GROUP).length, 1, "pengingat terhapus padahal gagal terkirim");

  online = true;
  await tick();
  await tick();
  assert.deepEqual([sent, listReminders(GROUP).length], [1, 0]);

  // Grup yang sudah tidak bisa dikirimi tidak dicoba selamanya.
  due(OTHER_GROUP);
  for (let i = 0; i < 30; i++) await tick();
  assert.equal(listReminders(OTHER_GROUP).length, 0);

  // Bot sedang terputus: tunggu, jangan dihitung gagal.
  sock.ws.isOpen = false;
  due(GROUP);
  for (let i = 0; i < 30; i++) await tick();
  assert.deepEqual([sent, listReminders(GROUP).length], [1, 1]);
});

test("pengingat berulang di bawah 1 jam dan pengingat ke-11 ditolak", async () => {
  const chat = "120363000000000003@g.us";
  const remind = (input, extra) => run("plugins/tools/remind.js", "remind", fakeMsg({ from: chat, ...extra }), { input });
  await remind("tiap 59 menit spam");
  assert.equal(listReminders(chat).length, 0);
  for (let i = 0; i < 11; i++) await remind("tiap 1 jam minum");
  assert.equal(listReminders(chat).length, 10);
  await remind("tiap 1 jam makan", { sender: "620000000002@s.whatsapp.net" });
  assert.equal(listReminders(chat).length, 11);
});

test("catatan dan pengingat hanya bisa diubah pembuatnya, admin, atau owner", async () => {
  const chat = "120363000000000006@g.us";
  const other = { sender: "620000000002@s.whatsapp.net" };
  const act = (cmd, input, extra) => run(`plugins/tools/${cmd}.js`, cmd, fakeMsg({ from: chat, ...extra }), { input });
  const { getNote } = await load("src/database.js");

  await act("note", "save aturan asli");
  await act("note", "save aturan palsu", other);
  await act("note", "del aturan", other);
  assert.equal(getNote(chat, "aturan")?.content, "asli");
  await act("note", "save aturan baru", { ...other, isAdmin: true });
  assert.equal(getNote(chat, "aturan")?.content, "baru");

  await act("remind", "tiap 1 jam minum");
  const { id } = listReminders(chat)[0];
  assert.match(await act("remind", `del ${id}`, other), /Hanya pembuat/);
  assert.equal(listReminders(chat).length, 1);
  await act("remind", `del ${id}`);
  assert.equal(listReminders(chat).length, 0);
});

// ---------- Anti-delete ----------
test("anti-delete memunculkan pesan yang ditarik penulisnya, bukan yang dihapus admin", async () => {
  const { store } = await load("src/helper.js");
  updateGroupSettings(GROUP, "antidelete", 1);
  const handler = await newHandler();
  const restored = async (deleter) => {
    const sock = fakeSock();
    const original = incoming({ conversation: "isi rahasia" });
    await handler._handleIncomingMessage(sock, original);
    store.rawMessages.set(original.key.id, original);
    const key = { id: original.key.id, remoteJid: GROUP, participant: USER };
    await handler._handleIncomingMessage(sock, incoming({ protocolMessage: { type: 0, key } }, deleter));
    return sock.did("sendMessage").some(([, c]) => c.text?.includes("PESAN TERHAPUS"));
  };
  assert.equal(await restored({ sender: USER }), true);
  assert.equal(await restored({ sender: "620000000003@s.whatsapp.net" }), false);
  // Penghapusnya sama, tetapi WhatsApp menampilkan nomor samaran.
  assert.equal(await restored({ sender: "11111@lid", key: { participantAlt: USER } }), true);
  updateGroupSettings(GROUP, "antidelete", 0);
});

// ---------- Sponsor ----------
async function campaignTargets({ log, waMessage }) {
  const { startCampaign, getCampaignState } = await load("src/lib/sponsor/campaign.js");
  fs.rmSync("data/storage/sponsor/logs", { recursive: true, force: true });
  fs.mkdirSync("data/storage/sponsor/logs", { recursive: true });
  fs.writeFileSync("data/storage/sponsor/logs/cmp_1.json", JSON.stringify(log));
  const sent = [];
  const sock = { user: { id: BOT }, onWhatsApp: async (jid) => [{ exists: true, jid }], sendMessage: async (jid) => sent.push(jid) };
  const contacts = [{ whatsapp: "620000000031" }, { whatsapp: "620000000032" }];
  startCampaign({ getSock: sock, contacts, waMessage });
  await settle();
  const { stopCampaign } = await load("src/lib/sponsor/campaign.js");
  stopCampaign();
  while (["running", "paused"].includes(getCampaignState().status)) await settle();
  return sent;
}
const crashedLog = {
  status: "running",
  dryRun: false,
  waMessage: "Halo, mau jadi sponsor?",
  entries: [{ target: "620000000031", status: "sent" }],
};

test("kampanye sponsor yang terputus dilanjutkan tanpa mengirim ulang", async () => {
  assert.deepEqual(await campaignTargets({ log: crashedLog, waMessage: crashedLog.waMessage }), ["620000000032@s.whatsapp.net"]);
});

test("kampanye sponsor dengan pesan baru dimulai dari kontak pertama", async () => {
  assert.deepEqual(await campaignTargets({ log: crashedLog, waMessage: "Tawaran lain" }), ["620000000031@s.whatsapp.net"]);
});

// ---------- Pengaturan owner ----------
test(".setnamebot dan .owner add tersimpan tanpa mengubah kode bot", async () => {
  const code = 'export const config = { ownerNumbers: ["1"], botName: "Lysia" };';
  fs.mkdirSync("src", { recursive: true });
  fs.writeFileSync("src/config.js", code);
  const handler = await newHandler();
  await handler.initGlobalSettings();
  const { setnamebotPlugin } = await load("plugins/owner/setnamebot.js");
  await setnamebotPlugin.exec(fakeMsg({ isOwner: true }), { sock: fakeSock(), handler, command: "setnamebot", args: ["Mawar"], query: "Mawar", text: "Mawar" });
  await run("plugins/owner/owner.js", "owner", fakeMsg({ isOwner: true }), { handler, input: "add 620000000077" });
  assert.equal(fs.readFileSync("src/config.js", "utf8"), code);

  // Bot dinyalakan ulang.
  Object.assign(config, { botName: "Lysia", ownerNumbers: [OWNER] });
  await (await newHandler()).initGlobalSettings();
  assert.deepEqual([config.botName, config.ownerNumbers], ["Mawar", [OWNER, "620000000077"]]);
  fs.rmSync("data/config/settings.json");
});

test(".owner del tidak mengaku berhasil untuk nomor yang tertulis di .env", async (t) => {
  t.after(() => delete process.env.OWNER_NUMBERS);
  process.env.OWNER_NUMBERS = "620000000088";
  const handler = await newHandler();
  const reply = await run("plugins/owner/owner.js", "owner", fakeMsg({ isOwner: true, sender: `${OWNER}@s.whatsapp.net` }), { handler, input: "del 620000000088" });
  assert.match(reply, /OWNER_NUMBERS/);
  assert.doesNotMatch(reply, /dicabut/i);
});

test("pengaturan yang rusak tidak ditimpa, dan kegagalan menyimpan diberitahukan", async (t) => {
  t.after(() => fs.rmSync("data/config/settings.json"));
  fs.mkdirSync("data/config", { recursive: true });
  fs.writeFileSync("data/config/settings.json", '{"botName": "Maw');
  await assert.rejects((await newHandler()).changeConfig({ botName: "Mawar" }), /Pengaturan gagal disimpan/);
  assert.equal(fs.readFileSync("data/config/settings.json", "utf8"), '{"botName": "Maw');
});

test(".update batal memulai ulang bila pemasangan paket gagal", async (t) => {
  const bin = path.join(TMP, "bin");
  fs.mkdirSync(bin);
  const fake = (name, win, sh) => {
    fs.writeFileSync(path.join(bin, `${name}.cmd`), `@echo off\r\n${win}\r\n`);
    fs.writeFileSync(path.join(bin, name), `#!/bin/sh\n${sh}\n`, { mode: 0o755 });
  };
  fake("git", "echo package.json", "echo package.json");
  fake("npm", "exit /b 1", "exit 1");
  process.env.PATH = bin;
  const exit = t.mock.method(process, "exit", () => {});
  t.after(() => {
    process.env.PATH = "";
    delete globalThis.__celInstallPending;
  });
  const sock = fakeSock();
  const update = () => run("plugins/owner/restart.js", "update", fakeMsg({ isOwner: true }), { sock });
  await update();
  fake("git", "echo Already up to date.", "echo Already up to date.");
  await update(); // paketnya masih belum terpasang
  await new Promise((r) => setTimeout(r, 1300));
  assert.equal(exit.mock.callCount(), 0);
  assert.equal(sock.did("sendMessage").filter(([, c]) => /Restart dibatalkan/.test(c.text)).length, 2);
});

test(".eval menjalankan kode sekali saja walau kodenya gagal", async () => {
  globalThis.evalRuns = 0;
  await run("plugins/owner/eval.js", "eval", fakeMsg({ isOwner: true }), { input: "globalThis.evalRuns++; throw new Error('x')" });
  assert.equal(globalThis.evalRuns, 1);
  assert.equal(await run("plugins/owner/eval.js", "eval", fakeMsg({ isOwner: true }), { input: "return await Promise.resolve(7)" }), "7");
});

test(".sablacklist ditolak untuk admin grup yang bukan owner", async () => {
  assert.match(await run("plugins/owner/sablacklist.js", "sablacklist", fakeMsg({ isAdmin: true }), { input: "list" }), /khusus untuk Owner/);
});

test(".wl add menyimpan grup yang belum pernah dikenal bot", async () => {
  const jid = "120363000000000004@g.us";
  await run("plugins/owner/whitelist.js", "wl", fakeMsg({ isOwner: true }), { input: `add ${jid}` });
  assert.ok(getWhitelistedGroups().some((g) => g.jid === jid));
});

test(".welcome on memberi tahu bila sambutan belum akan terkirim", async () => {
  const chat = "120363000000000005@g.us";
  const turnOn = () => run("plugins/admin/welcome.js", "welcome", fakeMsg({ from: chat, isAdmin: true }), { input: "on" });
  assert.match(await turnOn(), /whitelist/i);
  updateGroupSettings(chat, "whitelist", 1);
  assert.doesNotMatch(await turnOn(), /whitelist/i);
});

test(".bcgc batal bila medianya gagal diunduh", async () => {
  const sock = fakeSock({ groupFetchAllParticipating: async () => ({ [OTHER_GROUP]: { id: OTHER_GROUP, subject: "Lain" } }) });
  const quoted = { id: "FOTO", mimetype: "image/jpeg", message: { imageMessage: { mimetype: "image/jpeg" } } };
  await run("plugins/owner/broadcastgc.js", "bcgc", fakeMsg({ isOwner: true, quoted }), { sock, input: "Pengumuman" });
  assert.deepEqual(sock.did("sendMessage").filter(([jid]) => jid === OTHER_GROUP), []);
});

// ---------- RPG ----------
async function newPlayer(data) {
  const player = new UserRPG(data);
  await player.save();
  return async () => UserRPG.findOne({ noWa: data.noWa });
}

test(".jajan ke diri sendiri tidak menambah uang", async () => {
  const player = await newPlayer({ noWa: "620000000041@s.whatsapp.net", yen: 5000 });
  (await load("src/rpg/family.js")).createMarriage("620000000041@s.whatsapp.net", "620000000042@s.whatsapp.net");
  const m = fakeMsg({ sender: "620000000041@s.whatsapp.net", mentionedJid: ["620000000041@s.whatsapp.net"] });
  await run("plugins/rpg/keluarga.js", "jajan", m, { input: "@620000000041 5000" });
  assert.equal((await player()).yen, 5000);
});

for (const [file, cmd, input] of [
  ["plugins/rpg/market.js", "buy", "constructor"],
  ["plugins/rpg/bisnis.js", "bisnis", "buka constructor"],
  ["plugins/rpg/inv.js", "use", "constructor"],
]) {
  test(`.${cmd} ${input} tidak mengosongkan uang atau stamina`, async () => {
    const noWa = `6200000000${50 + cmd.length}@s.whatsapp.net`;
    const player = await newPlayer({ noWa, yen: 5000, stamina: 60 });
    await run(file, cmd, fakeMsg({ sender: noWa }), { input });
    const { yen, stamina } = await player();
    assert.deepEqual({ yen, stamina }, { yen: 5000, stamina: 60 });
  });
}

test("nominal bertitik terbaca utuh dan nominal negatif ditolak", async () => {
  const noWa = "620000000061@s.whatsapp.net";
  const player = await newPlayer({ noWa, yen: 8000, bank: 0 });
  const deposit = (input) => run("plugins/rpg/deposit.js", "deposit", fakeMsg({ sender: noWa }), { input });
  await deposit("-500");
  await deposit("abc");
  assert.equal((await player()).bank, 0);
  await deposit("5.000");
  assert.equal((await player()).bank, 5000);
  await deposit("all");
  assert.equal((await player()).bank, 8000);
});

test("batas waktu .kerja yang lama tidak membatalkan tugas berikutnya", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
  const { jobs } = await load("src/rpg/jobs.js");
  const noWa = "620000000062@s.whatsapp.net";
  await newPlayer({ noWa, pekerjaan: Object.values(jobs)[0].nama, stamina: 100 });
  const sock = fakeSock();
  const work = () => run("plugins/rpg/kerja.js", "kerja", fakeMsg({ sender: noWa }), { sock });
  await work();
  t.mock.timers.tick(6000);
  await work();
  t.mock.timers.tick(7000);
  assert.ok(sock.workSession[noWa], "tugas kedua ikut dibatalkan");
  t.mock.timers.tick(6000);
  assert.equal(sock.workSession[noWa], undefined);
});

test("XP berlebih menaikkan beberapa level sekaligus", async () => {
  const { applyLevelUps } = await load("src/rpg/core.js");
  const player = { level: 1, exp: 350, yen: 0 };
  assert.match(applyLevelUps(player), /\*1\* ➔ \*3\*/);
  assert.deepEqual(player, { level: 3, exp: 50, yen: 2500 });
});

// ---------- Media ----------
test("unduhan tanpa ukuran dihentikan saat melewati batas", async () => {
  const { safeFetch } = await load("src/utils.js");
  respond = () => ({ body: Buffer.alloc(2 * 1024 * 1024) });
  await assert.rejects((await safeFetch(PUBLIC, { maxBytes: 1024 * 1024 })).arrayBuffer(), /melebihi batas 1 MB/);
});

test("nama situs yang mengarah ke jaringan dalam ditolak saat menyambung", async () => {
  const { publicOnlyAgent } = await load("src/utils.js");
  const err = await realFetch("http://localhost:8099/", { dispatcher: publicOnlyAgent }).then(() => null, (e) => e);
  assert.match(String(err?.cause?.message), /lokal|private|privat|internal|dilarang|diblokir/i);
});

test("pekerjaan video antre satu per satu dan yang gagal tidak menyumbat", async () => {
  const { enqueueHeavy } = await load("src/helper.js");
  let active = 0;
  let peak = 0;
  const job = (fail) => enqueueHeavy(async () => {
    peak = Math.max(peak, ++active);
    await settle();
    active--;
    if (fail) throw new Error("gagal");
  });
  const results = await Promise.allSettled([job(), job(true), job()]);
  assert.deepEqual([peak, results.map((r) => r.status)], [1, ["fulfilled", "rejected", "fulfilled"]]);
});

test(".compress mengembalikan foto dokumen sebagai dokumen", async () => {
  const photo = await newPhoto();
  const sock = fakeSock();
  const quoted = { type: "documentMessage", msg: { mimetype: "image/jpeg", fileName: "scan ktp.jpeg" }, download: async () => photo };
  await run("plugins/media/compress.js", "compress", fakeMsg({ quoted }), { sock });
  const sent = sock.did("sendMessage").map(([, c]) => c).find((c) => c.document || c.image);
  assert.deepEqual([sent.fileName, sent.mimetype, sent.image], ["scan ktp.jpg", "image/jpeg", undefined]);
});

test(".convert -totxt menolak PDF dan tetap membaca berkas teks", async () => {
  const read = (body, mimetype) =>
    run("plugins/media/convert.js", "convert", fakeMsg({ quoted: { mimetype, msg: { mimetype }, download: async () => Buffer.from(body) } }), { input: "-totxt" });
  assert.match(await read("%PDF-1.7 abc", "application/pdf"), /Hanya berkas teks/);
  assert.match(await read("halo dunia ✨", "text/plain"), /halo dunia ✨/);
});

// ---------- Lagu ----------
test(".song dengan judul berakhiran angka dicari utuh, dan pilihannya tetap berlaku", async () => {
  respond = (url) => (url.includes("action=search") ? { body: { success: true, data: { results: [{ title: "Dammit", artist: "Blink", url: "u" }] } } } : null);
  const song = (input) => run("plugins/search/song.js", "song", fakeMsg(), { input }).catch(() => {});
  await song("Blink 182");
  assert.match(requested[0], /query=Blink%20182/);
  requested = [];
  await song("Blink 182 1");
  assert.match(requested[0], /action=download&query=Blink%20182&/);
});

test("audio YouTube memakai sumber berikutnya bila berkas pertama rusak", async (t) => {
  t.mock.method((await load("src/omdown.js")).OmDownloader.prototype, "resolve", async () => ({ formats: [{ kind: "audio", dl: "x" }] }));
  t.mock.method((await load("src/omdown.js")).OmDownloader.prototype, "downloadBuffer", async () => Buffer.from("<html>"));
  t.mock.method((await load("src/scrape/ytmusic.js")).default, "download", async () => ({ title: "Lagu", buffer: Buffer.alloc(5000) }));
  const { downloadYoutubeAudio } = await load("src/scrape/youtubeAudio.js");
  assert.equal((await downloadYoutubeAudio("https://youtu.be/aaaaaaaaaaa")).title, "Lagu");
});

const ytSearchResult = {
  contents: {
    twoColumnSearchResultsRenderer: {
      primaryContents: {
        sectionListRenderer: {
          contents: [{ itemSectionRenderer: { contents: [{ videoRenderer: { videoId: "aaaaaaaaaaa", title: { runs: [{ text: "Lagu Satu" }] } } }] } }],
        },
      },
    },
  },
};
test("sesi tautan .yt yang kedaluwarsa hanya diberitahukan saat formatnya dipilih", async () => {
  const sock = fakeSock({ ytdlLinkSession: { [`${GROUP}|${USER}`]: { url: "https://youtu.be/aaaaaaaaaaa", expired: 0 } } });
  const { after: onChat } = await plugin("plugins/downloader/yt.js", "yt");
  const answer = async (extra) => {
    const m = fakeMsg(extra);
    await onChat(m, { sock });
    return m.replies.join("");
  };
  assert.equal(await answer({ text: "mp3 player saya rusak" }), "");
  assert.equal(await answer({ text: "mp3", from: OTHER_GROUP }), "");
  assert.match(await answer({ text: "mp3" }), /kedaluwarsa/);
});

const spotifyResult = { tracks: [{ id: "satu", title: "Lagu Satu", artist: "Penyanyi", durationMs: 1000 }] };

for (const [file, cmd, choice] of [
  ["plugins/downloader/yt.js", "yt", "1 -mp3"],
  ["plugins/search/spotify.js", "spotify", "1"],
]) {
  test(`pilihan nomor .${cmd} hanya berlaku di obrolan yang sama dan untuk angka saja`, async () => {
    respond = (url) => (url.includes("youtubei/v1/search") ? { body: ytSearchResult } : url.includes("Search/Spotify") ? { body: spotifyResult } : null);
    const sock = fakeSock();
    await run(file, cmd, fakeMsg(), { sock, input: "lagu satu" });
    const { after: onChat } = await plugin(file, cmd);
    const startsDownload = async (extra) => {
      sock.calls.length = 0;
      await onChat(fakeMsg(extra), { sock });
      return sock.calls.length > 0;
    };
    assert.equal(await startsDownload({ text: "1 jam lagi ya" }), false);
    assert.equal(await startsDownload({ text: choice, from: OTHER_GROUP }), false);
    assert.equal(await startsDownload({ text: choice }), true);
  });
}

// ---------- .gemini ----------
const geminiPiece = (text, id = "1") => {
  const inner = JSON.stringify([null, [`c_${id}`, `r_${id}`], null, null, [[`rc_${id}`, [text]]]]);
  return `99\n${JSON.stringify([["wrb.fr", null, inner]])}\n`;
};
const geminiRefused = `)]}'\n\n202\n${JSON.stringify([["wrb.fr", null, null, null, null, [13, null, [["BardErrorInfo", [1097]]]]]])}\n`;

// Mencatat isi setiap pertanyaan yang sampai ke Gemini; answers dipakai berurutan.
function fakeGemini(t, answers) {
  const asked = [];
  t.mock.method(globalThis, "fetch", async (url, { body }) => {
    if (url.includes("batchexecute")) return new Response("", { headers: { "set-cookie": "NID=uji; path=/" } });
    if (url.includes("content-push")) return new Response("/id-berkas");
    asked.push(JSON.parse(JSON.parse(body.get("f.req"))[1]));
    return new Response(answers.shift());
  });
  return asked;
}
const gemini = (input, extra) => run("plugins/ai/gemini.js", "gemini", fakeMsg(extra), { input });

test(".gemini melanjutkan obrolan orang yang sama saja, dan reset memulai dari awal", async (t) => {
  const asked = fakeGemini(t, [geminiPiece("Hal") + geminiPiece("Halo **Budi**"), ...Array(3).fill(geminiPiece("ok"))]);
  assert.match(await gemini("-i kayak bajak laut | nama gw Budi"), /Halo \*Budi\*$/);
  await gemini("siapa gw?");
  await gemini("siapa gw?", { sender: "620000000003@s.whatsapp.net" });
  await gemini("reset");
  await gemini("siapa gw?");

  assert.equal(asked[0].length, 42);
  assert.equal(asked[0][0][0], "nama gw Budi");
  assert.match(asked[0][24][2], /kayak bajak laut$/);
  assert.deepEqual(asked[1][2], ["c_1", "r_1", "rc_1"]);
  assert.match(asked[1][24][2], /kayak bajak laut$/);
  for (const fresh of [asked[2], asked[3]]) {
    assert.equal(fresh[2][0], "");
    assert.doesNotMatch(fresh[24][2], /bajak laut/);
  }
});

test(".gemini mengirim file yang dibalas dan mengingatnya di pertanyaan berikutnya", async (t) => {
  const asked = fakeGemini(t, [geminiPiece("4821"), geminiPiece("Sari")]);
  const quoted = { mimetype: "application/pdf", msg: { fileName: "laporan.pdf" }, download: async () => Buffer.from("isi") };
  const sender = "620000000004@s.whatsapp.net";
  await gemini("", { sender, quoted });
  await gemini("siapa manajernya?", { sender });
  assert.equal(asked[0][0][0], "Jelaskan isi kiriman ini.");
  for (const request of asked) assert.deepEqual(request[0][3], [[["/id-berkas", 3, null, "application/pdf"], "laporan.pdf"]]);
});

test(".gemini memulai obrolan baru bila yang lama ditolak Google, dan menyebut kode penolakannya", async (t) => {
  const asked = fakeGemini(t, [geminiPiece("satu"), geminiRefused, geminiPiece("dua"), geminiRefused, geminiRefused]);
  const sender = "620000000005@s.whatsapp.net";
  await gemini("halo", { sender });
  assert.match(await gemini("lanjut", { sender }), /dua\n\n> Obrolan sebelumnya .* dimulai dari awal/);
  assert.equal(asked[2][2][0], "");
  assert.match(await gemini("lagi", { sender }), /kode 1097/);
});

test("jawaban Gemini diubah ke format WhatsApp tanpa merusak kode", async () => {
  const { markdownToWhatsApp } = await load("src/lib/webChat.js");
  for (const [markdown, expected] of [
    ["**tebal** dan *miring*", "*tebal* dan _miring_"],
    ["***dua-duanya***", "*_dua-duanya_*"],
    ["**malas (*lazy*)** itu", "*malas (_lazy_)* itu"],
    ["## Judul **penting**", "*Judul penting*"],
    ["*   **Satu:** isi\n    * dua", "- *Satu:* isi\n    - dua"],
    ["2*3*4 = 24, 5 * 6 * 7", "2*3*4 = 24, 5 * 6 * 7"],
    ["pakai `a ** b ** c`", "pakai `a ** b ** c`"],
    ["[Tokio](https://tokio.rs)", "Tokio (https://tokio.rs)"],
    ["satu\n\n---\n\ndua", "satu\n\ndua"],
    ["kucing\n\nhttp://googleusercontent.com/lmdx_content/AbC\n\nlagi?", "kucing\n\nlagi?"],
    ["```c\n*p = *q;\n\n\n# c\n```\nok", "```\n*p = *q;\n\n\n# c\n```\nok"],
    ["Namanya **Paijo**[cite: 1], umurnya 3.", "Namanya *Paijo*, umurnya 3."],
  ]) {
    assert.equal(markdownToWhatsApp(markdown), expected, markdown);
  }
});

// ---------- .gpt ----------
// Bentuk aslinya: awal teks datang bersama pesannya, sisanya sebagai tambalan.
const gptStream = (...pieces) =>
  [
    { v: { message: { id: "tanya", author: { role: "user" }, recipient: "all", content: { content_type: "text", parts: ["bukan jawaban"] } }, conversation_id: "obrolan" } },
    { v: { message: { id: "jawab", author: { role: "assistant" }, recipient: "all", content: { content_type: "text", parts: [pieces[0]] } }, conversation_id: "obrolan" } },
    ...pieces.slice(1).map((v) => ({ v: [{ p: "/message/content/parts/0", o: "append", v }, { p: "/message/metadata/x", o: "append", v: "bukan jawaban" }] })),
  ].map((event) => `data: ${JSON.stringify(event)}\n\n`).join("") + "data: [DONE]\n";

function fakeGpt(t, answers) {
  const asked = [];
  t.mock.method(globalThis, "fetch", async (url, { body }) => {
    if (url.endsWith("/chat-requirements/prepare")) return Response.json({ proofofwork: { required: true, seed: "0.1", difficulty: "0fffff" } });
    if (!url.endsWith("/f/conversation")) return Response.json({ token: "uji" });
    asked.push(JSON.parse(body));
    const answer = answers.shift();
    return typeof answer === "number" ? new Response("{}", { status: answer }) : new Response(answer);
  });
  return asked;
}
const gpt = (input, extra) => run("plugins/ai/chatgpt.js", "gpt", fakeMsg(extra), { input });

test(".gpt menampilkan jawaban utuh tanpa tanda sumber, lalu melanjutkan obrolannya", async (t) => {
  const asked = fakeGpt(t, [gptStream("Halo", ", **Budi**!", ' <Cite refs={["turn1news1"]}/>'), gptStream("ok")]);
  assert.match(await gpt("-i kayak bajak laut | nama gw Budi"), /\n\nHalo, \*Budi\*!$/);
  await gpt("-s siapa gw?");
  assert.match(asked[0].messages[0].content.parts[0], /kayak bajak laut\]\n\nPesan user: nama gw Budi$/);
  assert.equal(asked[0].force_use_search, undefined);
  assert.deepEqual([asked[1].conversation_id, asked[1].parent_message_id], ["obrolan", "jawab"]);
  assert.equal(asked[1].messages[0].content.parts[0], "siapa gw?");
  assert.equal(asked[1].force_use_search, true);
});

test(".gpt memulai obrolan baru hanya bila yang lama hilang, dan menolak file selain foto", async (t) => {
  const asked = fakeGpt(t, [gptStream("satu"), 404, gptStream("dua"), 429]);
  const sender = "620000000006@s.whatsapp.net";
  await gpt("halo", { sender });
  assert.match(await gpt("lanjut", { sender }), /dua\n\n> Obrolan sebelumnya .* dimulai dari awal/);
  assert.equal(asked[2].conversation_id, undefined);
  assert.match(await gpt("lagi", { sender }), /Batas pemakaian/);
  const quoted = { mimetype: "application/pdf", msg: {}, download: async () => Buffer.from("isi") };
  assert.match(await gpt("rangkum", { sender, quoted }), /cuma bisa baca foto/);
  assert.equal(asked.length, 4);
});

test("mengedit bagian perintah gabungan langsung terpakai tanpa restart", async () => {
  const dir = path.join(TMP, "plugin-uji");
  const [part, whole] = ["bagian.js", "gabungan.js"].map((name) => path.join(dir, name));
  const savePart = (result) => fs.writeFileSync(part, `export const bagian = { cmd: ["bagian"], exec: () => ${result} };`);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "package.json"), '{ "type": "module" }');
  savePart(1);
  fs.writeFileSync(whole, 'import { bagian } from "./bagian.js"; export default { cmd: ["gabungan"], exec: () => bagian.exec() };');
  const handler = await newHandler();
  assert.deepEqual(await Promise.all([part, whole].map((loc) => handler._loadPlugin(loc))), [true, true]);
  assert.deepEqual([...handler.aliases.keys()], ["gabungan"]);
  assert.equal(handler.aliases.get("gabungan").exec(), 1);

  savePart(2);
  await settle();
  await handler._loadPlugin(part);
  assert.equal(handler.aliases.get("gabungan").exec(), 2);
});

// ---------- .inspect, .robloxstalk, dan game baru ----------
test(".inspect memanggil info grup/saluran Baileys sesuai tautan tanpa API eksternal", async () => {
  const sock = fakeSock({
    groupGetInviteInfo: async (code) => ({
      id: "120363000@g.us",
      subject: `Grup ${code}`,
      owner: USER,
      size: 12,
      creation: 1700000000,
      desc: "Deskripsi grup",
    }),
    newsletterMetadata: async (type, key) => ({
      id: `${key}@newsletter`,
      name: `Saluran ${type}`,
      subscribers: 99,
      verification: "UNVERIFIED",
      state: "ACTIVE",
    }),
  });

  await run("plugins/tools/inspect.js", "inspect", fakeMsg(), {
    sock,
    input: "https://chat.whatsapp.com/ABC123",
  });
  assert.match(sock.did("sendMessage").at(-1)[1].text, /Grup ABC123/);

  const replyCh = await run("plugins/tools/inspect.js", "inspect", fakeMsg(), {
    sock,
    input: "https://whatsapp.com/channel/CH999",
  });
  assert.match(replyCh, /Saluran invite/);
});

test(".robloxstalk mengambil profil resmi Roblox melalui API publik", async () => {
  respond = (url) => {
    if (url.includes("users.roblox.com/v1/users/search")) {
      return { body: { data: [{ id: 123, name: "Linkmon99", hasVerifiedBadge: true }] } };
    }
    if (url.includes("users.roblox.com/v1/users/123")) {
      return { body: { id: 123, name: "Linkmon99", displayName: "Linkmon", created: "2020-01-01T00:00:00Z", description: "Halo" } };
    }
    if (url.includes("thumbnails.roblox.com")) {
      return { body: { data: [{ imageUrl: "https://tr.rbxcdn.com/avatar.png" }] } };
    }
    if (url.includes("/count")) return { body: { count: 42 } };
    if (url.includes("presence.roblox.com")) {
      return { body: { userPresences: [{ userPresenceType: 1, lastLocation: "Website" }] } };
    }
    return { body: { data: [] } };
  };

  const sock = fakeSock();
  await run("plugins/tools/robloxstalk.js", "robloxstalk", fakeMsg(), { sock, input: "Linkmon99" });
  const sent = sock.did("sendMessage").find((args) => args[1]?.image);
  assert.ok(sent);
  assert.equal(sent[1].image.url, "https://tr.rbxcdn.com/avatar.png");
  assert.match(sent[1].caption, /Linkmon99/);
  assert.match(sent[1].caption, /Friends:\* 42/);
});

test(".caklontong, .family100, .suit, .dungeon, dan .fisht berjalan penuh", async () => {
  const sock = fakeSock();

  // caklontong (quizpack)
  const cak = await plugin("plugins/games/quizpack.js", "caklontong");
  await cak.exec(fakeMsg(), { sock });
  const qMsg = sock.did("sendMessage").at(-1)[1].text;
  assert.match(qMsg, /CAK LONTONG/);
  await cak.after(fakeMsg({ body: "nyerah", quoted: { id: "TERKIRIM", sender: BOT } }), { sock });
  assert.match(sock.did("sendMessage").at(-1)[1].text, /Menyerah!/);

  // family100
  const f100 = await plugin("plugins/games/family100.js", "family100");
  await f100.exec(fakeMsg(), { sock });
  assert.match(sock.did("sendMessage").at(-1)[1].text, /FAMILY 100/);
  await f100.after(fakeMsg({ body: "nyerah", quoted: { id: "TERKIRIM", sender: BOT } }), { sock });
  assert.match(sock.did("sendMessage").at(-1)[1].text, /Menyerah!/);

  // suitpvp
  const p2 = "620000000002@s.whatsapp.net";
  const suit = await plugin("plugins/games/suitpvp.js", "suit");
  await suit.exec(fakeMsg({ mentionedJid: [p2] }), { sock, command: "suit" });
  assert.equal(await suit.before(fakeMsg({ sender: p2, body: "gas" }), { sock }), true);
  assert.equal(await suit.before(fakeMsg({ isGroup: false, from: USER, sender: USER, body: "batu" }), { sock }), true);
  assert.equal(await suit.before(fakeMsg({ isGroup: false, from: p2, sender: p2, body: "gunting" }), { sock }), true);
  assert.match(sock.did("sendMessage").at(-1)[1].text, /HASIL SUIT PVP/);

  // dungeon & fisht
  await new UserRPG({ noWa: USER, level: 5, stamina: 100, yen: 1000 }).save();
  const dg = await plugin("plugins/games/adventure.js", "dungeon");
  const mLobby = fakeMsg();
  await dg.exec(mLobby, { sock });
  assert.match(mLobby.replies[0], /LOBI DUNGEON/);
  const mPick = fakeMsg({ body: "1", quoted: { id: "BALASAN", sender: BOT } });
  await dg.after(mPick, { sock });
  assert.match(mPick.replies[0], /MEMASUKI/);
  const mFight = fakeMsg({ body: "serang", quoted: { id: "BALASAN", sender: BOT } });
  await dg.after(mFight, { sock });
  assert.match(mFight.replies[0], /KEMENANGAN|KALAH/);

  const fishtReply = await run("plugins/games/fisht.js", "fisht", fakeMsg(), { input: "mancing" });
  assert.match(fishtReply, /HASIL TANGKAPAN/);
  const viewReply = await run("plugins/games/fisht.js", "fisht", fakeMsg(), { input: "view" });
  assert.match(viewReply, /Tangkapan masuk ke tas/);
});

test(".lens mem-parse hasil visual, exact, harga, dan mendeteksi halaman captcha", async () => {
  const { parseLensHtml, isChallengePage } = await load("plugins/search/lens.js");
  const mockHtml = `<!doctype html><html><body>
    <script>google.ldi = {"dimg_1": "https://encrypted-tbn0.gstatic.com/images?q\\u003dtbn:ANd9GcABC"};</script>
    <div class="vEWxFf RCxtQc my5z3d">
      <a class="LBcIee" href="https://tokopedia.com/produk/kucing-oren">
        <div class="Yt787">Mainan Kucing Bulu Oren</div>
        <div class="R8BTeb">tokopedia.com</div>
      </a>
      <img id="dimg_1" src="data:image/gif;base64,R0lGOD">
      <div>Rp 45.000</div>
    </div>
    <div class="YxbOwd">
      <a class="ngTNl" href="https://example.com/gambar-asli.jpg"></a>
      <div class="ZhosBf">Foto kucing oren asli</div>
      <div class="LbKnXb"><div class="xuPcX">example.com</div></div>
      <div class="oYQBg"><span>1024 x 768</span></div>
    </div>
    <a class="Kg0xqe" href="/search?q=kucing+oren"><div class="I9S4yc">kucing oren</div></a>
  </body></html>`;

  const parsed = parseLensHtml(mockHtml);
  assert.equal(parsed.visual_matches.length, 1);
  assert.equal(parsed.visual_matches[0].title, "Mainan Kucing Bulu Oren");
  assert.equal(parsed.visual_matches[0].price, "Rp 45.000");
  assert.equal(parsed.visual_matches[0].thumbnail, "https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcABC");
  assert.equal(parsed.exact_matches[0].size, "1024 x 768");
  assert.equal(parsed.related_searches[0].title, "kucing oren");
  assert.equal(isChallengePage("<html>Our systems have detected unusual traffic</html>", ""), "captcha");

  respond = (url) => {
    if (url.startsWith("https://lens.google.com/v3/upload")) {
      return { status: 302, headers: { location: "https://www.google.com/search?vsrid=TEST" }, body: "" };
    }
    if (url.startsWith("https://www.google.com/search?vsrid=TEST")) {
      return { status: 200, headers: {}, body: mockHtml };
    }
    return null;
  };

  const reply = await run("plugins/search/lens.js", "lens", fakeMsg({
    quoted: { mimetype: "image/jpeg", msg: {}, download: async () => sharp({ create: { width: 8, height: 8, channels: 3, background: "#ffffff" } }).jpeg().toBuffer() },
  }));
  assert.match(reply, /HASIL GOOGLE LENS/);
  assert.match(reply, /Mainan Kucing Bulu Oren/);
  assert.match(reply, /Rp 45\.000/);
  assert.match(reply, /Foto kucing oren asli/);
});

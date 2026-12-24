import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import DATA_PATHS from "../../src/paths.js";
import { res } from "../../src/response.js";
import { getActiveSock } from "../../src/client.js";
import { groupCache } from "../../src/helper.js";

const execFileAsync = promisify(execFile);

const DEFAULT_TARGET_JID = "120363414081933691@g.us";
const WATCH_INTERVAL_MS = 60_000;
const MAX_AGE_SECS = 3600;
const MAX_SEEN = 150;
const MAX_SEND_PER_TICK = 3;
const BACKOFF_FAIL_THRESHOLD = 3;
const BACKOFF_SKIP_TICKS = 5;

const DEFAULT_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36";

const THREADS_QUERY = "claude referral";
const THREADS_SEARCH_URL = "https://www.threads.com/search?q=claude%20referral&serp_type=default";
const THREADS_GRAPHQL_URL = "https://www.threads.com/graphql/query";

const X_SEARCH_URL = "https://x.com/search?q=https%3A%2F%2Fclaude.ai%2Freferral%2F&f=live";
const LIGHTPANDA_TIMEOUT_MS = 25_000;
const MAX_TCO_PER_ARTICLE = 4;

const STATE_FILE = DATA_PATHS.rfrStateFile;
const X_COOKIES_FILE = DATA_PATHS.xCookiesFile;

const WATCHER_KEY = "__celRfrWatcher";

const unixNow = () => Math.floor(Date.now() / 1000);

function envNonEmpty(name) {
  const val = String(process.env[name] || "").trim();
  return val || null;
}

function writeFileAtomic(filePath, content, mode) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, content, "utf-8");
  if (mode && process.platform !== "win32") {
    try {
      fs.chmodSync(tmpPath, mode);
    } catch {}
  }
  fs.renameSync(tmpPath, filePath);
}

function loadState() {
  try {
    const raw = JSON.parse(fs.readFileSync(STATE_FILE, "utf-8"));
    return {
      enabled: Boolean(raw?.enabled),
      target: typeof raw?.target === "string" && raw.target.trim() ? raw.target.trim() : null,
      seen: Array.isArray(raw?.seen) ? raw.seen.filter((u) => typeof u === "string") : [],
    };
  } catch {
    return { enabled: false, target: null, seen: [] };
  }
}

function saveState(state) {
  writeFileAtomic(STATE_FILE, JSON.stringify(state, null, 2));
}

function markReferralsSeen(state, urls) {
  let changed = false;
  for (const url of urls) {
    if (!state.seen.includes(url)) {
      state.seen.push(url);
      changed = true;
    }
  }
  if (state.seen.length > MAX_SEEN) {
    state.seen = state.seen.slice(-MAX_SEEN);
    changed = true;
  }
  if (changed) saveState(state);
}

function getTargetJid(state) {
  return state.target || DEFAULT_TARGET_JID;
}

function formatTargetLabel(jid) {
  const subject = groupCache.get(jid)?.subject;
  return subject ? `${subject} (${jid})` : jid;
}

function normalizePhoneDigits(raw) {
  const digits = String(raw || "").replace(/\D+/g, "");
  if (digits.startsWith("08") && digits.length >= 9) return `62${digits.slice(1)}`;
  return digits;
}

export function parseTargetJid(raw, currentChatJid) {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return { error: "Target tidak boleh kosong." };

  const lower = trimmed.toLowerCase();
  if (["here", "sini", "disini", "this"].includes(lower)) {
    if (!currentChatJid || currentChatJid === "status@broadcast") {
      return { error: "Chat saat ini tidak valid sebagai target kirim." };
    }
    return { jid: currentChatJid };
  }

  if (trimmed.includes("@")) {
    const parts = trimmed.split("@");
    if (parts.length !== 2 || /\s/.test(trimmed)) {
      return { error: "Format JID tidak valid." };
    }
    const [user, serverRaw] = parts;
    const server = serverRaw.toLowerCase();
    if (server === "g.us") {
      return user && /^[0-9-]+$/.test(user)
        ? { jid: `${user}@g.us` }
        : { error: "Format JID grup (@g.us) tidak valid." };
    }
    if (server === "s.whatsapp.net") {
      const digits = normalizePhoneDigits(user);
      return digits.length >= 7
        ? { jid: `${digits}@s.whatsapp.net` }
        : { error: "Format JID nomor (@s.whatsapp.net) tidak valid." };
    }
    if (server === "lid") {
      const lidUser = user.split(":")[0] || "";
      return /^\d+$/.test(lidUser)
        ? { jid: `${lidUser}@lid` }
        : { error: "Format JID @lid tidak valid." };
    }
    return { error: "Domain JID harus @g.us, @s.whatsapp.net, atau @lid." };
  }

  if (!/^[0-9+\- ().]+$/.test(trimmed)) {
    return {
      error: "Format target tidak valid. Gunakan JID (@g.us / @s.whatsapp.net / @lid), nomor WA, atau 'here'.",
    };
  }
  const rawDigits = trimmed.replace(/\D+/g, "");
  if (!trimmed.includes("+") && rawDigits.startsWith("120363") && rawDigits.length >= 15 && rawDigits.length <= 25) {
    return { jid: `${rawDigits}@g.us` };
  }
  const digits = normalizePhoneDigits(trimmed);
  if (digits.length >= 8 && digits.length <= 15) {
    return { jid: `${digits}@s.whatsapp.net` };
  }
  return { error: "Nomor atau ID grup tidak valid." };
}

export function isRecentReferral(takenAt, now = unixNow()) {
  return takenAt > 0 && now - takenAt < MAX_AGE_SECS;
}

function formatAgeShort(takenAt, now = unixNow()) {
  if (!takenAt || takenAt <= 0) return "baru";
  const diff = Math.max(0, now - takenAt);
  if (diff < 60) return `${diff} dtk lalu`;
  if (diff < 3600) return `${Math.floor(diff / 60)} mnt lalu`;
  return `${Math.floor(diff / 3600)} jam lalu`;
}

function unescapeUrlText(raw) {
  return String(raw || "")
    .replaceAll("\\u0026", "&")
    .replaceAll("\\u002F", "/")
    .replaceAll("\\u002f", "/")
    .replaceAll("\\u003D", "=")
    .replaceAll("\\u003d", "=")
    .replaceAll("\\u003F", "?")
    .replaceAll("\\u003f", "?")
    .replaceAll("\\u0025", "%")
    .replaceAll("\\u002B", "+")
    .replaceAll("\\u002b", "+")
    .replaceAll("\\/", "/")
    .replaceAll("&amp;", "&")
    .replaceAll("&quot;", '"')
    .replaceAll("&#x27;", "'")
    .replaceAll("&#39;", "'")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">");
}

export function extractClaudeReferrals(raw) {
  const normalized = unescapeUrlText(raw)
    .replace(/%3a/gi, ":")
    .replace(/%2f/gi, "/");
  const out = [];
  const needle = "claude.ai/referral/";
  let from = 0;

  while (true) {
    const idx = normalized.indexOf(needle, from);
    if (idx === -1) break;
    const slugStart = idx + needle.length;
    const slugMatch = normalized.slice(slugStart).match(/^[A-Za-z0-9_-]+/);
    const slug = slugMatch ? slugMatch[0] : "";
    const after = normalized.slice(slugStart + slug.length);
    const truncated = after.startsWith("…") || after.startsWith("...");
    if (slug.length >= 6 && !truncated) {
      const url = `https://claude.ai/referral/${slug}`;
      if (!out.includes(url)) out.push(url);
    }
    from = slugStart;
  }

  return out.filter((u) => !out.some((other) => other.length > u.length && other.startsWith(u)));
}

function extractJsonObjectAfter(text, needle) {
  const startIdx = text.indexOf(needle);
  if (startIdx === -1) return null;
  const braceIdx = text.indexOf("{", startIdx);
  if (braceIdx === -1) return null;

  let depth = 0;
  let inStr = false;
  let escaped = false;
  for (let i = braceIdx; i < text.length; i++) {
    const ch = text[i];
    if (inStr) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return text.slice(braceIdx, i + 1);
    }
  }
  return null;
}

function extractLsdToken(html) {
  const marker = '"LSD",[],{"token":"';
  const idx = html.indexOf(marker);
  if (idx === -1) return null;
  const start = idx + marker.length;
  const end = html.indexOf('"', start);
  if (end === -1) return null;
  const tok = html.slice(start, end);
  return tok || null;
}

export function extractSearchQueryParams(html) {
  const marker = '"queryID":"';
  let searchFrom = 0;
  while (true) {
    const idx = html.indexOf(marker, searchFrom);
    if (idx === -1) return null;
    const idStart = idx + marker.length;
    const idEnd = html.indexOf('"', idStart);
    if (idEnd === -1) return null;
    const docId = html.slice(idStart, idEnd);
    const afterId = html.slice(idEnd);
    if (afterId.startsWith('","variables":') && /^\d+$/.test(docId)) {
      const varsRaw = extractJsonObjectAfter(afterId, '"variables":');
      if (varsRaw) {
        try {
          return { docId, vars: JSON.parse(varsRaw) };
        } catch {}
      }
    }
    searchFrom = idStart;
  }
}

function collectSetCookies(headers) {
  const rawList =
    typeof headers.getSetCookie === "function"
      ? headers.getSetCookie()
      : (headers.get("set-cookie") || "").split(/,(?=\s*[^;=,\s]+=)/);
  return rawList
    .map((raw) => String(raw).split(";")[0].trim())
    .filter((kv) => kv.includes("="));
}

export function parseThreadsSearchJson(rawJson) {
  let root;
  try {
    root = JSON.parse(rawJson);
  } catch (e) {
    throw new Error(`respons GraphQL Threads bukan JSON valid: ${e.message}`);
  }
  const edges = root?.data?.searchResults?.edges;
  if (!Array.isArray(edges)) {
    if (root?.errors) {
      throw new Error(`GraphQL Threads mengembalikan error: ${JSON.stringify(root.errors).slice(0, 180)}`);
    }
    throw new Error(`GraphQL Threads tanpa data.searchResults.edges: ${String(rawJson).slice(0, 180)}`);
  }

  const hits = [];
  const seenUrls = new Set();

  for (const edge of edges) {
    const items = edge?.node?.thread?.thread_items;
    if (!Array.isArray(items)) continue;
    for (const item of items) {
      const post = item?.post;
      const username = String(post?.user?.username || "").trim();
      const code = String(post?.code || "").trim();
      const takenAt = Number(post?.taken_at || 0);
      if (!username || !code) continue;

      const serialized = JSON.stringify(post);
      for (const referralUrl of extractClaudeReferrals(serialized)) {
        if (!seenUrls.has(referralUrl)) {
          seenUrls.add(referralUrl);
          hits.push({
            referralUrl,
            username,
            postUrl: `https://www.threads.com/@${username}/post/${code}`,
            takenAt: Number.isFinite(takenAt) ? takenAt : 0,
          });
        }
      }
    }
  }

  hits.sort((a, b) => b.takenAt - a.takenAt);
  return hits;
}

async function fetchThreadsReferrals() {
  const pageResp = await fetch(THREADS_SEARCH_URL, {
    headers: {
      "User-Agent": DEFAULT_UA,
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "Accept-Language": "en-US,en;q=0.9",
      "Sec-Fetch-Mode": "navigate",
    },
    signal: AbortSignal.timeout(20_000),
  });
  if (pageResp.status >= 400) {
    throw new Error(`halaman search Threads HTTP ${pageResp.status}`);
  }
  const html = await pageResp.text();
  const lsd = extractLsdToken(html);
  if (!lsd) throw new Error("token LSD Threads tidak ditemukan");

  const params = extractSearchQueryParams(html);
  if (!params) throw new Error("queryID/variables search Threads tidak ditemukan");

  const vars = { ...params.vars, query: THREADS_QUERY, recent: 1 };
  const cookies = collectSetCookies(pageResp.headers);
  const csrf = cookies.find((c) => c.startsWith("csrftoken="))?.slice("csrftoken=".length) || "";

  const headers = {
    "User-Agent": DEFAULT_UA,
    "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
    "X-FB-LSD": lsd,
    "X-IG-App-ID": "238260118697367",
    "X-FB-Friendly-Name": "BarcelonaSearchResultsWWWQuery",
    Origin: "https://www.threads.com",
    Referer: THREADS_SEARCH_URL,
    "Sec-Fetch-Site": "same-origin",
    "Sec-Fetch-Mode": "cors",
    "Sec-Fetch-Dest": "empty",
  };
  if (csrf) headers["X-CSRFToken"] = csrf;
  if (cookies.length) headers.Cookie = cookies.join("; ");

  const body = new URLSearchParams({
    lsd,
    doc_id: params.docId,
    variables: JSON.stringify(vars),
    fb_api_caller_class: "RelayModern",
    fb_api_req_friendly_name: "BarcelonaSearchResultsWWWQuery",
  });

  const gqlResp = await fetch(THREADS_GRAPHQL_URL, {
    method: "POST",
    headers,
    body,
    signal: AbortSignal.timeout(20_000),
  });
  if (gqlResp.status >= 400) {
    throw new Error(`GraphQL search Threads HTTP ${gqlResp.status}`);
  }
  return parseThreadsSearchJson(await gqlResp.text());
}

function findLightpandaBin() {
  const custom = envNonEmpty("LIGHTPANDA_BIN");
  if (custom && fs.existsSync(custom) && fs.statSync(custom).isFile()) return custom;

  const usrLocal = "/usr/local/bin/lightpanda";
  if (fs.existsSync(usrLocal) && fs.statSync(usrLocal).isFile()) return usrLocal;

  const pathEnv = process.env.PATH || "";
  const names = process.platform === "win32" ? ["lightpanda.exe", "lightpanda"] : ["lightpanda"];
  for (const dir of pathEnv.split(path.delimiter)) {
    if (!dir) continue;
    for (const name of names) {
      const candidate = path.join(dir, name);
      try {
        if (fs.statSync(candidate).isFile()) return candidate;
      } catch {}
    }
  }
  return null;
}

function isXConfigured() {
  return Boolean(envNonEmpty("X_AUTH_TOKEN") && envNonEmpty("X_CT0") && findLightpandaBin());
}

function getXStatusLabel() {
  const hasCookies = Boolean(envNonEmpty("X_AUTH_TOKEN") && envNonEmpty("X_CT0"));
  const hasBin = Boolean(findLightpandaBin());
  if (hasCookies && hasBin) return "AKTIF (Lightpanda)";
  if (!hasCookies && hasBin) return "OFF (isi X_AUTH_TOKEN & X_CT0 di .env)";
  if (hasCookies && !hasBin) return "OFF (binary lightpanda tidak ditemukan)";
  return "OFF (belum ada cookie X & lightpanda)";
}

function ensureXCookieFile(authToken, ct0) {
  fs.mkdirSync(path.dirname(X_COOKIES_FILE), { recursive: true });
  try {
    const arr = JSON.parse(fs.readFileSync(X_COOKIES_FILE, "utf-8"));
    if (
      Array.isArray(arr) &&
      arr.find((c) => c?.name === "auth_token")?.value === authToken &&
      Boolean(arr.find((c) => c?.name === "ct0")?.value)
    ) {
      return X_COOKIES_FILE;
    }
  } catch {}

  const payload = [
    { name: "auth_token", value: authToken, domain: ".x.com", path: "/", secure: true, httpOnly: true },
    { name: "ct0", value: ct0, domain: ".x.com", path: "/", secure: true, httpOnly: false },
  ];
  writeFileAtomic(X_COOKIES_FILE, JSON.stringify(payload), 0o600);
  return X_COOKIES_FILE;
}

function commitRefreshedCookieJar(jarTmpPath) {
  try {
    const arr = JSON.parse(fs.readFileSync(jarTmpPath, "utf-8"));
    const valid =
      Array.isArray(arr) &&
      Boolean(arr.find((c) => c?.name === "auth_token")?.value) &&
      Boolean(arr.find((c) => c?.name === "ct0")?.value);
    if (valid) {
      if (process.platform !== "win32") {
        try {
          fs.chmodSync(jarTmpPath, 0o600);
        } catch {}
      }
      fs.renameSync(jarTmpPath, X_COOKIES_FILE);
      return;
    }
  } catch {}
  try {
    fs.rmSync(jarTmpPath, { force: true });
  } catch {}
}

function extractStatusLink(article) {
  const re = /href="\/([^"/]+)\/status\/(\d+)"/g;
  let m;
  while ((m = re.exec(article)) !== null) {
    const user = m[1];
    const id = m[2];
    if (!["i", "home", "search", "explore"].includes(user) && /^[A-Za-z0-9_]+$/.test(user)) {
      return { username: user, statusId: id };
    }
  }
  return null;
}

function extractTcoUrls(text) {
  const out = [];
  const re = /https:\/\/t\.co\/([A-Za-z0-9]{4,})/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    const url = `https://t.co/${m[1]}`;
    if (!out.includes(url)) out.push(url);
  }
  return out;
}

function extractTimeEpoch(article) {
  const m = article.match(/datetime="([^"]+)"/);
  if (!m) return 0;
  const ms = Date.parse(m[1]);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : 0;
}

async function resolveRedirectUrl(url) {
  try {
    const resp = await fetch(url, {
      headers: { "User-Agent": DEFAULT_UA },
      redirect: "manual",
      signal: AbortSignal.timeout(10_000),
    });
    const loc = resp.headers.get("location");
    if (loc && loc.startsWith("http")) return loc;
  } catch {}
  return url;
}

export async function parseXSearchHtml(html, resolveTco = false) {
  const hits = [];
  const seenUrls = new Set();
  const chunks = String(html || "").split("<article").slice(1);

  for (const chunk of chunks) {
    const article = chunk.split("</article>")[0] || chunk;
    const status = extractStatusLink(article);
    if (!status) continue;

    const takenAt = extractTimeEpoch(article);
    const postUrl = `https://x.com/${status.username}/status/${status.statusId}`;
    const foundRefs = extractClaudeReferrals(article);

    if (resolveTco) {
      const tcoList = extractTcoUrls(article).slice(0, MAX_TCO_PER_ARTICLE);
      for (const tco of tcoList) {
        const target = await resolveRedirectUrl(tco);
        for (const refUrl of extractClaudeReferrals(target)) {
          if (!foundRefs.includes(refUrl)) foundRefs.push(refUrl);
        }
      }
    }

    for (const referralUrl of foundRefs) {
      if (!seenUrls.has(referralUrl)) {
        seenUrls.add(referralUrl);
        hits.push({ referralUrl, username: status.username, postUrl, takenAt });
      }
    }
  }

  hits.sort((a, b) => b.takenAt - a.takenAt);
  return hits;
}

async function fetchXReferrals() {
  const authToken = envNonEmpty("X_AUTH_TOKEN");
  const ct0 = envNonEmpty("X_CT0");
  const bin = findLightpandaBin();
  if (!authToken || !ct0 || !bin) return [];

  const cookiePath = ensureXCookieFile(authToken, ct0);
  const jarTmp = `${X_COOKIES_FILE}.jar.tmp`;
  try {
    fs.rmSync(jarTmp, { force: true });
  } catch {}

  try {
    const { stdout } = await execFileAsync(
      bin,
      [
        "fetch",
        "--cookie",
        cookiePath,
        "--cookie-jar",
        jarTmp,
        "--dump",
        "html",
        "--wait-until",
        "networkalmostidle",
        "--wait-ms",
        "8000",
        "--log-level",
        "error",
        X_SEARCH_URL,
      ],
      { timeout: LIGHTPANDA_TIMEOUT_MS, maxBuffer: 10 * 1024 * 1024 }
    );

    const html = String(stdout || "");
    if (html.includes("jf/onboarding/web") || html.includes("Continue with phone")) {
      throw new Error("sesi cookie X tidak valid / perlu login ulang (X_AUTH_TOKEN & X_CT0)");
    }

    commitRefreshedCookieJar(jarTmp);
    return await parseXSearchHtml(html, true);
  } catch (err) {
    if (err.killed && err.signal === "SIGTERM") {
      throw new Error("lightpanda X search timeout");
    }
    const detail = String(err.stderr || err.message || err).trim().slice(0, 180);
    throw new Error(err.message?.startsWith("sesi cookie X") ? err.message : `lightpanda X exit gagal: ${detail}`);
  } finally {
    try {
      fs.rmSync(jarTmp, { force: true });
    } catch {}
  }
}

function getRuntime() {
  if (!globalThis[WATCHER_KEY]) {
    globalThis[WATCHER_KEY] = {
      timer: null,
      sock: null,
      inFlight: false,
      threadsFails: 0,
      threadsSkip: 0,
      xFails: 0,
      xSkip: 0,
    };
  }
  return globalThis[WATCHER_KEY];
}

async function runWatcherTick() {
  const rt = getRuntime();
  if (rt.inFlight) return;

  const state = loadState();
  const sock = rt.sock || getActiveSock();
  if (!state.enabled || !sock?.ws?.isOpen) return;

  const tryThreads = rt.threadsSkip > 0 ? (rt.threadsSkip--, false) : true;
  const tryX = isXConfigured() && (rt.xSkip > 0 ? (rt.xSkip--, false) : true);
  if (!tryThreads && !tryX) return;

  rt.inFlight = true;
  try {
    const combined = [];

    if (tryThreads) {
      try {
        const items = await fetchThreadsReferrals();
        rt.threadsFails = 0;
        for (const h of items) combined.push({ source: "Threads", hit: h });
      } catch (err) {
        rt.threadsFails++;
        console.warn("[RFR] Threads scrape gagal:", err.message);
        if (rt.threadsFails >= BACKOFF_FAIL_THRESHOLD) {
          rt.threadsSkip = BACKOFF_SKIP_TICKS;
          console.warn(`[RFR] Threads backoff ${BACKOFF_SKIP_TICKS} menit setelah ${rt.threadsFails} gagal beruntun`);
        }
      }
    }

    if (tryX) {
      try {
        const items = await fetchXReferrals();
        rt.xFails = 0;
        for (const h of items) combined.push({ source: "X", hit: h });
      } catch (err) {
        rt.xFails++;
        console.warn("[RFR] X (Lightpanda) scrape gagal:", err.message);
        if (rt.xFails >= BACKOFF_FAIL_THRESHOLD) {
          rt.xSkip = BACKOFF_SKIP_TICKS;
          console.warn(`[RFR] X backoff ${BACKOFF_SKIP_TICKS} menit setelah ${rt.xFails} gagal beruntun`);
        }
      }
    }

    const now = unixNow();
    const dedup = new Set();
    const fresh = combined
      .filter(({ hit }) => isRecentReferral(hit.takenAt, now))
      .sort((a, b) => b.hit.takenAt - a.hit.takenAt)
      .filter(({ hit }) => {
        if (dedup.has(hit.referralUrl)) return false;
        dedup.add(hit.referralUrl);
        return true;
      });

    if (!fresh.length) return;

    const latestState = loadState();
    const unseen = fresh.filter(({ hit }) => !latestState.seen.includes(hit.referralUrl));
    if (!unseen.length) return;

    const toSend = unseen.slice(0, MAX_SEND_PER_TICK);
    const blocks = toSend.map(
      ({ source, hit }) =>
        `> • *Link:* ${hit.referralUrl}\n> • *Sumber:* ${source} · @${hit.username} (${formatAgeShort(hit.takenAt, now)})\n> • *Post:* ${hit.postUrl}`
    );
    const text = `*CLAUDE REFERRAL UPDATE*\n${blocks.join("\n>\n")}`;
    const targetJid = getTargetJid(latestState);

    const liveSock = rt.sock || getActiveSock();
    if (!liveSock?.ws?.isOpen) return;

    await liveSock.sendMessage(targetJid, { text });
    markReferralsSeen(latestState, toSend.map(({ hit }) => hit.referralUrl));
    console.log(`[RFR] Berhasil kirim ${toSend.length} referral ke ${targetJid}`);
  } catch (err) {
    console.warn("[RFR] Watcher tick gagal:", err.message);
  } finally {
    rt.inFlight = false;
  }
}

function ensureWatcherStarted(sock) {
  const rt = getRuntime();
  if (sock) rt.sock = sock;
  if (rt.timer) clearInterval(rt.timer);
  rt.timer = setInterval(() => {
    void runWatcherTick();
  }, WATCH_INTERVAL_MS);
  if (typeof rt.timer.unref === "function") rt.timer.unref();
}

function triggerImmediateCheck() {
  const rt = getRuntime();
  rt.threadsSkip = 0;
  rt.xSkip = 0;
  void runWatcherTick();
}

async function runDiagnosticReport(state) {
  const now = unixNow();
  const formatResult = (items) => {
    const freshCount = items.filter((h) => isRecentReferral(h.takenAt, now)).length;
    const latest = items.length ? formatAgeShort(items[0].takenAt, now) : "-";
    return `OK · ${items.length} hit (${freshCount} < 1 jam, terbaru: ${latest})`;
  };

  let threadsLine;
  try {
    threadsLine = formatResult(await fetchThreadsReferrals());
  } catch (err) {
    threadsLine = `GAGAL · ${err.message}`;
  }

  let xLine;
  if (isXConfigured()) {
    try {
      xLine = formatResult(await fetchXReferrals());
    } catch (err) {
      xLine = `GAGAL · ${err.message}`;
    }
  } else {
    xLine = getXStatusLabel();
  }

  const target = formatTargetLabel(getTargetJid(state));
  const status = state.enabled ? "AKTIF" : "NONAKTIF";
  return (
    `*CEK RFR WATCHER*\n` +
    `> • *Status:* _${status}_ · *Seen:* ${state.seen.length}\n` +
    `> • *Target:* _${target}_\n` +
    `> • *Threads:* ${threadsLine}\n` +
    `> • *X:* ${xLine}`
  );
}

export default {
  cmd: ["rfr"],
  category: "owner",
  desc: "Auto-pantau link referral Claude terbaru dari Threads & X tiap 1 menit",
  attach: async (sock) => {
    ensureWatcherStarted(sock);
  },
  exec: async (m, { args = [], command = "rfr", sock }) => {
    if (!m.isOwner) return m.reply(res.owner);
    ensureWatcherStarted(sock);

    const state = loadState();
    const sub = String(args[0] || "").toLowerCase();
    const target = formatTargetLabel(getTargetJid(state));
    const xStatus = getXStatusLabel();

    if (["on", "1", "aktif", "enable", "start"].includes(sub)) {
      if (state.enabled) {
        return m.reply(
          res.warn(
            `*Claude Referral Watcher* sudah *AKTIF*.\n> • Target: _${target}_\n> • Interval: _1 menit_ (umur < 1 jam)\n> • Sumber X: _${xStatus}_`
          )
        );
      }
      state.enabled = true;
      saveState(state);
      triggerImmediateCheck();
      await m.react("✅").catch(() => {});
      return m.reply(
        res.success(
          `*Claude Referral Watcher* diaktifkan.\n> • Target: _${target}_\n> • Interval: _1 menit_ (umur < 1 jam, cek pertama berjalan sekarang)\n> • Sumber X: _${xStatus}_`
        )
      );
    }

    if (["off", "0", "mati", "disable", "stop"].includes(sub)) {
      if (!state.enabled) {
        return m.reply(res.warn("*Claude Referral Watcher* sudah *NONAKTIF*."));
      }
      state.enabled = false;
      saveState(state);
      await m.react("✅").catch(() => {});
      return m.reply(res.success("*Claude Referral Watcher* dinonaktifkan."));
    }

    if (["check", "cek", "test", "status"].includes(sub)) {
      await m.react("⏳").catch(() => {});
      const report = await runDiagnosticReport(state);
      await m.react("✅").catch(() => {});
      return m.reply(report);
    }

    if (["target", "tujuan", "set", "to"].includes(sub)) {
      const raw = args.slice(1).join(" ").trim();
      if (!raw) {
        return m.reply(
          `*TARGET RFR WATCHER*\n` +
            `> • *Target aktif:* _${target}_\n` +
            `> • *Ubah:* _${m.prefix}${command} target <jid|nomor|here|reset>_`
        );
      }
      if (["reset", "default"].includes(raw.toLowerCase())) {
        state.target = null;
        saveState(state);
        const next = formatTargetLabel(getTargetJid(state));
        await m.react("✅").catch(() => {});
        return m.reply(res.success(`Target *RFR Watcher* direset ke default.\n> • Target: _${next}_`));
      }
      const parsed = parseTargetJid(raw, m.from);
      if (parsed.error) return m.reply(res.warn(parsed.error));

      state.target = parsed.jid;
      saveState(state);
      const next = formatTargetLabel(getTargetJid(state));
      await m.react("✅").catch(() => {});
      return m.reply(res.success(`Target *RFR Watcher* diperbarui.\n> • Target: _${next}_`));
    }

    return m.reply(
      res.format(
        m.prefix,
        `${command} <on|off|check|target [jid|nomor|here|reset]>`,
        [
          `${command} on`,
          `${command} off`,
          `${command} check`,
          `${command} target here`,
          `${command} target 120363...@g.us`,
          `${command} target reset`,
        ],
        [
          `Status saat ini: _${state.enabled ? "AKTIF" : "NONAKTIF"}_`,
          `Target kirim: _${target}_`,
          "Filter umur: _< 1 jam_ · Interval: _1 menit_",
          `Threads: _AKTIF_ · X: _${xStatus}_`,
        ].join("\n"),
        "Claude Threads & X Watcher"
      )
    );
  },
};

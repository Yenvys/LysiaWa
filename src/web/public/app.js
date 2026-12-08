const state = {
  activeTab: "groups",
  prefix: ".",
  uptimeBase: null,
  uptimeSyncedAt: 0,
  groups: [],
  groupsLoaded: false,
  groupsError: null,
  commands: [],
  commandsLoaded: false,
  commandsError: null,
  selectedCategory: "semua",
  query: "",
  lastFocusBeforeModal: null,
};

const els = {
  introLoader: document.getElementById("introLoader"),
  introBar: document.getElementById("introBar"),
  introCaption: document.getElementById("introCaption"),
  loaderTitle: document.getElementById("loaderTitle"),
  brandInitial: document.getElementById("brandInitial"),
  botNameLabel: document.getElementById("botNameLabel"),
  pageTitle: document.getElementById("pageTitle"),
  heroJoinBtn: document.getElementById("heroJoinBtn"),
  statusDot: document.getElementById("statusDot"),
  statusText: document.getElementById("statusText"),
  ledgerMode: document.getElementById("ledgerMode"),
  ledgerGroupName: document.getElementById("ledgerGroupName"),
  ledgerGroupMembers: document.getElementById("ledgerGroupMembers"),
  ledgerState: document.getElementById("ledgerState"),
  ledgerUptime: document.getElementById("ledgerUptime"),
  ledgerPrefix: document.getElementById("ledgerPrefix"),
  ledgerCommands: document.getElementById("ledgerCommands"),
  ledgerMenuHint: document.getElementById("ledgerMenuHint"),
  tablistWrap: document.querySelector(".tablist-wrap"),
  tabGroups: document.getElementById("tabGroups"),
  tabCommands: document.getElementById("tabCommands"),
  groupCountPill: document.getElementById("groupCountPill"),
  commandCountPill: document.getElementById("commandCountPill"),
  searchLabel: document.getElementById("searchLabel"),
  searchInput: document.getElementById("searchInput"),
  clearSearchBtn: document.getElementById("clearSearchBtn"),
  refreshBtn: document.getElementById("refreshBtn"),
  panelGroups: document.getElementById("panelGroups"),
  panelCommands: document.getElementById("panelCommands"),
  groupsStateBox: document.getElementById("groupsStateBox"),
  groupsGrid: document.getElementById("groupsGrid"),
  categoryBar: document.getElementById("categoryBar"),
  commandsStateBox: document.getElementById("commandsStateBox"),
  commandsList: document.getElementById("commandsList"),
  openInviteBtn: document.getElementById("openInviteBtn"),
  footerInviteBtn: document.getElementById("footerInviteBtn"),
  inviteModal: document.getElementById("inviteModal"),
  closeInviteBtn: document.getElementById("closeInviteBtn"),
  cancelInviteBtn: document.getElementById("cancelInviteBtn"),
  inviteForm: document.getElementById("inviteForm"),
  inviteLink: document.getElementById("inviteLink"),
  inviteName: document.getElementById("inviteName"),
  inviteNote: document.getElementById("inviteNote"),
  inviteFeedback: document.getElementById("inviteFeedback"),
  submitInviteBtn: document.getElementById("submitInviteBtn"),
  copyToast: document.getElementById("copyToast"),
};

function formatDuration(totalSeconds) {
  const s = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const parts = [];
  if (d > 0) parts.push(`${d} hari`);
  if (h > 0) parts.push(`${h} jam`);
  if (m > 0) parts.push(`${m} menit`);
  if (!parts.length || (d === 0 && h === 0)) parts.push(`${sec} detik`);
  return parts.join(" ");
}

function getInitials(name) {
  const words = String(name || "")
    .replace(/[^A-Za-z0-9\s]/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!words.length) return "GC";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0]}${words[1][0]}`.toUpperCase();
}

let toastTimer = null;
function showToast(message) {
  if (!els.copyToast) return;
  els.copyToast.textContent = message;
  els.copyToast.hidden = false;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    els.copyToast.hidden = true;
  }, 2200);
}

function isSafeHttpUrl(url) {
  return typeof url === "string" && /^https?:\/\//i.test(url.trim());
}

function renderStateBox(boxEl, { title, desc, descParts = null, isError = false, actions = [] }) {
  boxEl.className = isError ? "state-box is-error" : "state-box";
  boxEl.innerHTML = "";

  const h = document.createElement("p");
  h.className = "state-title";
  h.textContent = title;
  boxEl.appendChild(h);

  const p = document.createElement("p");
  p.className = "state-desc";
  if (Array.isArray(descParts)) {
    for (const part of descParts) {
      if (part && typeof part === "object" && "code" in part) {
        const codeEl = document.createElement("code");
        codeEl.textContent = String(part.code);
        p.appendChild(codeEl);
      } else {
        p.appendChild(document.createTextNode(String(part ?? "")));
      }
    }
  } else {
    p.textContent = String(desc ?? "");
  }
  boxEl.appendChild(p);

  if (actions.length) {
    const wrap = document.createElement("div");
    wrap.className = "state-actions";
    for (const act of actions) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = act.primary ? "btn btn-primary" : "btn btn-secondary";
      btn.textContent = act.label;
      btn.addEventListener("click", act.onClick);
      wrap.appendChild(btn);
    }
    boxEl.appendChild(wrap);
  }
  boxEl.hidden = false;
}

async function fetchStatus() {
  try {
    const resp = await fetch("/api/status", { cache: "no-store" });
    if (!resp.ok) throw new Error("Gagal mengambil status bot.");
    const data = await resp.json();

    if (data.name) {
      els.botNameLabel.textContent = data.name;
      els.loaderTitle.textContent = data.name;
      els.brandInitial.textContent = data.name.slice(0, 1).toUpperCase();
      els.pageTitle.textContent = "Ruang obrolan yang terhubung dengan ";
      const emEl = document.createElement("em");
      emEl.textContent = `${data.name}.`;
      els.pageTitle.appendChild(emEl);
      document.title = `${data.name} · Direktori Grup WhatsApp`;
    }

    if (isSafeHttpUrl(data.defaultGroupUrl)) {
      els.heroJoinBtn.href = data.defaultGroupUrl;
      els.heroJoinBtn.hidden = false;
    } else if (!state.groups.length) {
      els.heroJoinBtn.hidden = true;
    }

    state.prefix = data.prefix || ".";
    els.ledgerPrefix.textContent = state.prefix;
    if (els.ledgerMenuHint) els.ledgerMenuHint.textContent = `${state.prefix}menu`;
    if (els.ledgerMode && data.mode) els.ledgerMode.textContent = data.mode;

    if (typeof data.uptime === "number") {
      state.uptimeBase = data.uptime;
      state.uptimeSyncedAt = Date.now();
      els.ledgerUptime.textContent = formatDuration(data.uptime);
    }

    if (typeof data.commandCount === "number") {
      els.ledgerCommands.textContent = `${data.commandCount} aktif`;
    }

    els.statusDot.classList.remove("is-online", "is-offline", "is-loading");
    if (data.online) {
      els.statusDot.classList.add("is-online");
      els.statusText.textContent = "Terhubung";
      els.ledgerState.textContent = "Aktif";
    } else if (data.reconnecting) {
      els.statusDot.classList.add("is-loading");
      els.statusText.textContent = "Menyambung ulang";
      els.ledgerState.textContent = "Menyambung";
    } else {
      els.statusDot.classList.add("is-offline");
      els.statusText.textContent = "Terputus";
      els.ledgerState.textContent = "Terputus";
    }
  } catch {
    els.statusDot.classList.remove("is-online", "is-loading");
    els.statusDot.classList.add("is-offline");
    els.statusText.textContent = "Tidak terjangkau";
    els.ledgerState.textContent = "Offline";
  }
}

async function fetchGroups({ refresh = false } = {}) {
  if (!state.groupsLoaded || refresh) {
    els.groupsGrid.hidden = true;
    renderStateBox(els.groupsStateBox, {
      title: "Memuat daftar grup publik...",
      desc: "Mengambil informasi grup dan tautan undangan terbaru.",
    });
  }

  try {
    const url = refresh ? "/api/groups?refresh=1" : "/api/groups";
    const resp = await fetch(url, { cache: "no-store" });
    const body = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      throw new Error(body.error || "Daftar grup belum bisa dimuat saat ini.");
    }
    state.groups = Array.isArray(body.groups) ? body.groups : [];
    state.groupsError = null;
    state.groupsLoaded = true;
    els.groupCountPill.textContent = String(state.groups.length);
    els.groupCountPill.hidden = false;
    syncGroupStats();
  } catch (err) {
    state.groupsError = err.message || "Gagal memuat daftar grup.";
    state.groupsLoaded = true;
    syncGroupStats();
  }

  renderGroups();
}

function syncGroupStats() {
  if (!els.ledgerGroupName || !els.ledgerGroupMembers) return;

  if (!state.groups.length) {
    els.ledgerGroupName.textContent = state.groupsError ? "Belum tersedia" : "Belum ada grup";
    els.ledgerGroupMembers.textContent = "-";
    return;
  }

  const primary = state.groups.find((g) => g.featured) || state.groups[0];
  els.ledgerGroupName.textContent =
    state.groups.length > 1 ? `${primary.name} (+${state.groups.length - 1})` : primary.name;

  if (isSafeHttpUrl(primary.inviteUrl) && els.heroJoinBtn) {
    els.heroJoinBtn.href = primary.inviteUrl;
    els.heroJoinBtn.hidden = false;
  }

  const knownCounts = state.groups.map((g) => g.members).filter((n) => typeof n === "number");
  if (knownCounts.length) {
    const total = knownCounts.reduce((acc, n) => acc + n, 0);
    els.ledgerGroupMembers.textContent = `${total} anggota`;
  } else {
    els.ledgerGroupMembers.textContent = "Menunggu koneksi WA";
  }
}

function renderGroups() {
  if (state.groupsError) {
    els.groupsGrid.hidden = true;
    renderStateBox(els.groupsStateBox, {
      title: "Daftar grup belum dapat dimuat",
      desc: state.groupsError,
      isError: true,
      actions: [
        { label: "Coba Muat Ulang", primary: true, onClick: () => fetchGroups({ refresh: true }) },
      ],
    });
    return;
  }

  const q = state.query.toLowerCase();
  const filtered = q
    ? state.groups.filter(
        (g) =>
          g.name.toLowerCase().includes(q) ||
          (g.desc && g.desc.toLowerCase().includes(q))
      )
    : state.groups;

  if (!state.groups.length) {
    els.groupsGrid.hidden = true;
    renderStateBox(els.groupsStateBox, {
      title: "Belum ada grup yang dipublikasikan",
      descParts: [
        "Admin di grup yang sudah memiliki bot ini dapat mengetik ",
        { code: `${state.prefix}webgc on` },
        " agar grupnya muncul di sini, atau ajukan undangan untuk grup baru.",
      ],
      actions: [
        { label: "Undang ke Grup Baru", primary: true, onClick: () => openModal(els.openInviteBtn) },
        { label: "Lihat Daftar Perintah", primary: false, onClick: () => switchTab("commands") },
      ],
    });
    return;
  }

  if (!filtered.length) {
    els.groupsGrid.hidden = true;
    renderStateBox(els.groupsStateBox, {
      title: "Tidak ada grup yang cocok",
      desc: "Coba gunakan kata kunci lain atau hapus filter pencarian untuk melihat semua grup.",
      actions: [
        {
          label: "Reset Pencarian",
          primary: false,
          onClick: () => {
            els.searchInput.value = "";
            setSearchQuery("");
            els.searchInput.focus();
          },
        },
      ],
    });
    return;
  }

  els.groupsStateBox.hidden = true;
  els.groupsGrid.innerHTML = "";
  els.groupsGrid.classList.toggle("is-single", filtered.length === 1);

  filtered.forEach((group, idx) => {
    const card = document.createElement("article");
    card.className = "group-card";
    card.style.setProperty("--stagger", `${Math.min(idx, 8) * 45}ms`);

    const topWrap = document.createElement("div");

    const head = document.createElement("div");
    head.className = "group-head";

    const avatar = document.createElement("div");
    avatar.className = "group-avatar";
    avatar.setAttribute("aria-hidden", "true");
    avatar.textContent = getInitials(group.name);

    const img = document.createElement("img");
    img.alt = "";
    img.loading = "lazy";
    img.src = `/api/groups/${encodeURIComponent(group.id)}/photo`;
    img.addEventListener("load", () => img.classList.add("is-loaded"));
    img.addEventListener("error", () => img.remove());
    avatar.appendChild(img);

    const meta = document.createElement("div");
    meta.className = "group-meta";

    const nameEl = document.createElement("h2");
    nameEl.className = "group-name";
    nameEl.textContent = group.name;

    const membersEl = document.createElement("p");
    membersEl.className = "group-members";
    if (typeof group.members === "number") {
      membersEl.textContent = `${group.members} anggota terdaftar`;
    } else {
      membersEl.textContent = group.featured ? "Grup komunitas resmi" : "Terhubung dengan Lysia";
    }

    meta.append(nameEl, membersEl);
    head.append(avatar, meta);

    const descEl = document.createElement("p");
    descEl.className = "group-desc";
    descEl.textContent = group.desc || "Belum ada deskripsi yang ditulis pada grup ini.";

    topWrap.append(head, descEl);

    const footer = document.createElement("div");
    footer.className = "group-footer";

    if (filtered.length === 1) {
      const caption = document.createElement("p");
      caption.className = "group-cta-caption";
      caption.textContent = "Buka tautan resmi untuk langsung masuk ke ruang obrolan di WhatsApp.";
      footer.appendChild(caption);
    }

    if (isSafeHttpUrl(group.inviteUrl)) {
      const link = document.createElement("a");
      link.className = "btn btn-primary group-join-btn";
      link.href = group.inviteUrl;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = "Gabung ke Grup";
      footer.appendChild(link);
    } else {
      const span = document.createElement("span");
      span.className = "group-unavailable";
      span.textContent = "Tautan undangan belum tersedia";
      footer.appendChild(span);
    }

    card.append(topWrap, footer);
    els.groupsGrid.appendChild(card);
  });

  els.groupsGrid.hidden = false;
}

async function fetchCommands() {
  try {
    const resp = await fetch("/api/commands", { cache: "no-store" });
    const body = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(body.error || "Gagal memuat daftar perintah.");

    state.commands = Array.isArray(body.commands) ? body.commands : [];
    state.commandsError = null;
    state.commandsLoaded = true;
    els.commandCountPill.textContent = String(state.commands.length);
    els.commandCountPill.hidden = false;
    renderCategoryChips();
  } catch (err) {
    state.commandsError = err.message || "Gagal memuat daftar perintah.";
    state.commandsLoaded = true;
  }

  renderCommands();
}

function renderCategoryChips() {
  const cats = ["semua", ...new Set(state.commands.map((c) => c.category))];
  if (cats.length <= 1) {
    els.categoryBar.hidden = true;
    return;
  }

  els.categoryBar.innerHTML = "";
  for (const cat of cats) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = cat === state.selectedCategory ? "cat-chip is-active" : "cat-chip";
    btn.textContent = cat === "semua" ? "Semua" : cat === "admin" ? "Admin Grup" : cat;
    btn.setAttribute("aria-pressed", cat === state.selectedCategory ? "true" : "false");
    btn.addEventListener("click", () => {
      state.selectedCategory = cat;
      renderCategoryChips();
      renderCommands();
    });
    els.categoryBar.appendChild(btn);
  }
  els.categoryBar.hidden = false;
}

function renderCommands() {
  if (state.commandsError) {
    els.commandsList.hidden = true;
    renderStateBox(els.commandsStateBox, {
      title: "Daftar perintah gagal dimuat",
      desc: state.commandsError,
      isError: true,
      actions: [{ label: "Coba Lagi", primary: true, onClick: () => fetchCommands() }],
    });
    return;
  }

  if (!state.commands.length) {
    els.commandsList.hidden = true;
    renderStateBox(els.commandsStateBox, {
      title: "Belum ada perintah publik",
      desc: "Daftar perintah akan tampil otomatis setelah plugin bot selesai dimuat.",
    });
    return;
  }

  const q = state.query.toLowerCase();
  const filtered = state.commands.filter((cmd) => {
    if (state.selectedCategory !== "semua" && cmd.category !== state.selectedCategory) {
      return false;
    }
    if (!q) return true;
    return (
      cmd.name.toLowerCase().includes(q) ||
      cmd.desc.toLowerCase().includes(q) ||
      cmd.aliases.some((a) => a.toLowerCase().includes(q))
    );
  });

  if (!filtered.length) {
    els.commandsList.hidden = true;
    renderStateBox(els.commandsStateBox, {
      title: "Perintah tidak ditemukan",
      desc: "Tidak ada perintah yang cocok dengan filter atau kata kunci saat ini.",
      actions: [
        {
          label: "Reset Filter",
          primary: false,
          onClick: () => {
            state.selectedCategory = "semua";
            els.searchInput.value = "";
            setSearchQuery("");
            renderCategoryChips();
          },
        },
      ],
    });
    return;
  }

  els.commandsStateBox.hidden = true;
  els.commandsList.innerHTML = "";

  filtered.forEach((cmd, idx) => {
    const item = document.createElement("article");
    item.className = "cmd-card";
    item.style.setProperty("--stagger", `${Math.min(idx, 10) * 24}ms`);

    const topWrap = document.createElement("div");

    const top = document.createElement("div");
    top.className = "cmd-top";

    const fullCmd = `${state.prefix}${cmd.name}`;
    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = "cmd-copy-btn";
    copyBtn.textContent = fullCmd;
    copyBtn.setAttribute("aria-label", `Salin perintah ${fullCmd}`);
    copyBtn.addEventListener("click", async () => {
      copyBtn.classList.add("is-copied");
      setTimeout(() => copyBtn.classList.remove("is-copied"), 900);
      try {
        await navigator.clipboard.writeText(fullCmd);
        showToast(`Perintah ${fullCmd} disalin`);
      } catch {
        showToast(`Ketik ${fullCmd} di chat WhatsApp`);
      }
    });

    const catEl = document.createElement("span");
    catEl.className = "cmd-cat";
    catEl.textContent = cmd.category === "admin" ? "admin grup" : cmd.category;

    top.append(copyBtn, catEl);

    const desc = document.createElement("p");
    desc.className = "cmd-desc";
    desc.style.marginTop = "10px";
    desc.textContent = cmd.desc || "Tanpa deskripsi tambahan.";

    topWrap.append(top, desc);
    item.appendChild(topWrap);

    if (cmd.aliases.length) {
      const alias = document.createElement("p");
      alias.className = "cmd-aliases";
      alias.textContent = `Alias: ${cmd.aliases.map((a) => `${state.prefix}${a}`).join(", ")}`;
      item.appendChild(alias);
    }

    els.commandsList.appendChild(item);
  });

  els.commandsList.hidden = false;
}

function switchTab(tabName, { focusTab = false } = {}) {
  state.activeTab = tabName;
  const isGroups = tabName === "groups";

  els.tablistWrap.dataset.active = tabName;

  els.tabGroups.classList.toggle("is-active", isGroups);
  els.tabGroups.setAttribute("aria-selected", isGroups ? "true" : "false");
  els.tabGroups.tabIndex = isGroups ? 0 : -1;

  els.tabCommands.classList.toggle("is-active", !isGroups);
  els.tabCommands.setAttribute("aria-selected", !isGroups ? "true" : "false");
  els.tabCommands.tabIndex = !isGroups ? 0 : -1;

  els.panelGroups.hidden = !isGroups;
  els.panelCommands.hidden = isGroups;

  if (isGroups) {
    els.searchLabel.textContent = "Cari nama atau deskripsi grup";
    els.searchInput.placeholder = "Cari nama atau topik grup...";
    renderGroups();
    if (focusTab) els.tabGroups.focus();
  } else {
    els.searchLabel.textContent = "Cari nama atau fungsi perintah";
    els.searchInput.placeholder = "Cari perintah (contoh: ytdl, sticker, remind)...";
    if (!state.commandsLoaded) fetchCommands();
    else renderCommands();
    if (focusTab) els.tabCommands.focus();
  }
}

function setSearchQuery(val) {
  state.query = val.trim();
  els.clearSearchBtn.hidden = state.query.length === 0;
  if (state.activeTab === "groups") renderGroups();
  else renderCommands();
}

function openModal(triggerEl) {
  state.lastFocusBeforeModal = triggerEl || document.activeElement;
  els.inviteFeedback.hidden = true;
  els.inviteModal.hidden = false;
  els.inviteModal.setAttribute("aria-hidden", "false");
  document.body.style.overflow = "hidden";
  setTimeout(() => els.inviteLink.focus(), 20);
}

function closeModal() {
  if (els.inviteModal.hidden) return;
  els.inviteModal.hidden = true;
  els.inviteModal.setAttribute("aria-hidden", "true");
  document.body.style.overflow = "";
  if (state.lastFocusBeforeModal && typeof state.lastFocusBeforeModal.focus === "function") {
    state.lastFocusBeforeModal.focus();
  }
}

function setFeedback(text, isOk) {
  els.inviteFeedback.textContent = text;
  els.inviteFeedback.className = isOk ? "form-feedback is-ok" : "form-feedback is-error";
  els.inviteFeedback.hidden = false;
}

// Event Listeners
els.tabGroups.addEventListener("click", () => switchTab("groups"));
els.tabCommands.addEventListener("click", () => switchTab("commands"));

els.tablistWrap.addEventListener("keydown", (e) => {
  if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
    e.preventDefault();
    const next = state.activeTab === "groups" ? "commands" : "groups";
    switchTab(next, { focusTab: true });
  }
});

els.searchInput.addEventListener("input", (e) => setSearchQuery(e.target.value));
els.clearSearchBtn.addEventListener("click", () => {
  els.searchInput.value = "";
  setSearchQuery("");
  els.searchInput.focus();
});

els.refreshBtn.addEventListener("click", async () => {
  els.refreshBtn.disabled = true;
  await Promise.all([
    fetchStatus(),
    state.activeTab === "groups" ? fetchGroups({ refresh: true }) : fetchCommands(),
  ]);
  els.refreshBtn.disabled = false;
  showToast("Data berhasil diperbarui");
});

els.openInviteBtn.addEventListener("click", () => openModal(els.openInviteBtn));
els.footerInviteBtn.addEventListener("click", () => openModal(els.footerInviteBtn));
els.closeInviteBtn.addEventListener("click", closeModal);
els.cancelInviteBtn.addEventListener("click", closeModal);

els.inviteModal.addEventListener("click", (e) => {
  if (e.target === els.inviteModal) closeModal();
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !els.inviteModal.hidden) {
    e.preventDefault();
    closeModal();
  }
});

els.inviteForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const link = els.inviteLink.value.trim();
  const name = els.inviteName.value.trim();
  const note = els.inviteNote.value.trim();

  if (!/https?:\/\/chat\.whatsapp\.com\/(?:invite\/)?[A-Za-z0-9_-]{10,}/i.test(link)) {
    setFeedback("Masukkan tautan grup WhatsApp yang valid (diawali https://chat.whatsapp.com/).", false);
    els.inviteLink.focus();
    return;
  }

  els.submitInviteBtn.disabled = true;
  els.submitInviteBtn.textContent = "Mengirim...";
  els.inviteFeedback.hidden = true;

  try {
    const resp = await fetch("/api/invite", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ link, name, note }),
    });
    const body = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      setFeedback(body.error || "Gagal mengirim permintaan.", false);
      return;
    }
    els.inviteForm.reset();
    setFeedback("Permintaan berhasil dikirim ke pemilik bot di WhatsApp.", true);
  } catch {
    setFeedback("Koneksi ke server terputus. Coba kirim ulang sebentar lagi.", false);
  } finally {
    els.submitInviteBtn.disabled = false;
    els.submitInviteBtn.textContent = "Kirim Permintaan";
  }
});

// Live Uptime Ticker
setInterval(() => {
  if (state.uptimeBase === null || document.hidden) return;
  const elapsed = Math.floor((Date.now() - state.uptimeSyncedAt) / 1000);
  els.ledgerUptime.textContent = formatDuration(state.uptimeBase + elapsed);
}, 1000);

setInterval(() => {
  if (!document.hidden) fetchStatus();
}, 30000);

// Initial Boot with Opening Progress Animation
async function boot() {
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const startedAt = Date.now();

  if (els.introBar) els.introBar.style.width = "64%";

  const initPromise = Promise.allSettled([fetchStatus(), fetchGroups(), fetchCommands()]);
  const timeoutGuard = new Promise((resolve) => setTimeout(resolve, 2200));
  await Promise.race([initPromise, timeoutGuard]);

  if (els.introBar) els.introBar.style.width = "100%";
  if (els.introCaption) els.introCaption.textContent = "Siap ditampilkan";

  const minHold = reducedMotion ? 0 : Math.max(0, 650 - (Date.now() - startedAt));
  await new Promise((resolve) => setTimeout(resolve, minHold));

  document.body.classList.add("is-ready");
  if (els.introLoader) {
    els.introLoader.classList.add("is-leaving");
    setTimeout(() => {
      els.introLoader.hidden = true;
    }, reducedMotion ? 0 : 380);
  }
}

boot();

/**
 * Entry SPA: layout (sidebar + pill job berjalan), router hash, koneksi SSE `/api/events` dengan reconnect otomatis,
 * dan toast global (job selesai, hasil OAuth ditangani halaman Akun).
 */
import { api } from "./api.js";
import { errorBox, h, icon, JOB_KIND_LABEL, mount, PLATFORM_LABEL, spinner, toast } from "./ui.js";

const NAV = [
  { key: "videos", href: "#/", label: "Video", icon: "video" },
  { key: "create", href: "#/buat", label: "Buat video", icon: "plus" },
  { key: "naskah", href: "#/naskah", label: "Naskah", icon: "file" },
  { key: "jobs", href: "#/proses", label: "Proses", icon: "activity" },
  { key: "autopilot", href: "#/autopilot", label: "Autopilot", icon: "zap" },
  { key: "accounts", href: "#/akun", label: "Akun", icon: "link" },
  { key: "settings", href: "#/pengaturan", label: "Pengaturan", icon: "settings" },
];

/** [regex path, modul halaman, key nav aktif] */
const ROUTES = [
  [/^\/?$/, "videos", "videos"],
  [/^\/video\/([^/]+)\/?$/, "video", "videos"],
  [/^\/buat\/?$/, "create", "create"],
  [/^\/naskah\/?$/, "scripts", "naskah"],
  [/^\/naskah\/([^/]+)\/?$/, "script", "naskah"],
  [/^\/naskah\/([^/]+)\/suara\/?$/, "narration", "naskah"],
  [/^\/naskah\/([^/]+)\/video\/?$/, "produce", "naskah"],
  [/^\/proses\/?$/, "jobs", "jobs"],
  [/^\/proses\/([^/]+)\/?$/, "job", "jobs"],
  [/^\/autopilot\/?$/, "autopilot", "autopilot"],
  [/^\/akun\/?$/, "accounts", "accounts"],
  [/^\/pengaturan\/?$/, "settings", "settings"],
];

const store = { meta: null, jobs: new Map(), connections: [] };
const listeners = new Map();

function emit(type, data) {
  for (const fn of listeners.get(type) ?? []) {
    try {
      fn(data);
    } catch (error) {
      console.error(error);
    }
  }
}

function subscribe(type, fn) {
  if (!listeners.has(type)) listeners.set(type, new Set());
  listeners.get(type).add(fn);
  return () => listeners.get(type)?.delete(fn);
}

// ---------- layout ----------

const navLinks = new Map();
const navCounts = new Map();

function renderNav() {
  const list = document.getElementById("nav-list");
  mount(
    list,
    NAV.map((item) => {
      const count = h("span", { class: "nav-count", hidden: true });
      const link = h(
        "a",
        { class: "nav-link", href: item.href },
        icon(item.icon, 18),
        h("span", { class: "nav-label", text: item.label }),
        count,
      );
      navLinks.set(item.key, link);
      navCounts.set(item.key, count);
      return h("li", null, link);
    }),
  );
}

function setActiveNav(key) {
  for (const [navKey, link] of navLinks) {
    if (navKey === key) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
}

function setNavCount(key, text, title) {
  const el = navCounts.get(key);
  if (!el) return;
  el.hidden = !text;
  el.textContent = text ?? "";
  if (title) el.title = title;
}

function runningJobs() {
  return [...store.jobs.values()]
    .filter((job) => job.state === "running")
    .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
}

function renderJobPill() {
  const slot = document.getElementById("job-pill");
  const running = runningJobs();
  setNavCount("jobs", running.length ? String(running.length) : null, `${running.length} proses berjalan`);
  if (!running.length) {
    slot.replaceChildren();
    return;
  }
  const job = running[0];
  mount(
    slot,
    h(
      "a",
      { class: "job-pill", href: `#/proses/${encodeURIComponent(job.id)}`, title: "Lihat proses yang sedang berjalan" },
      h("span", { class: "job-pill-dot", "aria-hidden": "true" }),
      h(
        "span",
        { class: "job-pill-body" },
        h("span", { class: "job-pill-kind", text: `${JOB_KIND_LABEL[job.kind] ?? job.kind} berjalan` }),
        h("span", { class: "job-pill-title", text: job.title }),
        job.lastLog && h("span", { class: "job-pill-log", text: job.lastLog.message }),
        running.length > 1 && h("span", { class: "job-pill-more", text: `+${running.length - 1} proses lain` }),
      ),
    ),
  );
}

function renderConnectionCount() {
  const connected = store.connections.filter((c) => c.connected).length;
  const problems = store.connections.some((c) => c.connected && (c.problems.length || (c.checked && !c.ok)));
  setNavCount(
    "accounts",
    store.connections.length ? `${connected}/${store.connections.length}` : null,
    `${connected} dari ${store.connections.length} platform terhubung${problems ? " (ada masalah)" : ""}`,
  );
  navCounts.get("accounts")?.classList.toggle("nav-count-warn", problems);
}

async function loadConnections() {
  try {
    store.connections = await api.get("/api/connections");
    renderConnectionCount();
  } catch {
    // Badge jumlah koneksi hanya pemanis; halaman Akun menampilkan error-nya sendiri.
  }
}

async function loadJobs() {
  const jobs = await api.get("/api/jobs");
  store.jobs = new Map(jobs.map((job) => [job.id, job]));
  renderJobPill();
}

// ---------- SSE ----------

let eventSource = null;
let reconnectDelay = 1000;
let hadError = false;

function setLiveStatus(state) {
  const el = document.getElementById("live-status");
  el.dataset.state = state;
  el.textContent = state === "live" ? "Live" : state === "connecting" ? "Menyambung…" : "Terputus, menyambung ulang…";
}

function onJobEvent(job) {
  const prev = store.jobs.get(job.id);
  store.jobs.set(job.id, { ...prev, ...job });
  renderJobPill();
  if (prev?.state === "running" && job.state !== "running") notifyJobEnd(job);
}

function notifyJobEnd(job) {
  const kind = JOB_KIND_LABEL[job.kind] ?? job.kind;
  const result = job.result && typeof job.result === "object" ? job.result : null;
  const videoId = result ? (result.videoId ?? job.videoId) : job.videoId;
  const draftId = result?.draftId ?? job.draftId;
  const action =
    (job.kind === "take" || job.kind === "preview") && draftId
      ? { label: "Buka tahap Suara", href: `#/naskah/${encodeURIComponent(draftId)}/suara` }
      : job.state === "done" && result?.draftId
        ? { label: "Buka naskah", href: `#/naskah/${encodeURIComponent(result.draftId)}` }
        : job.state === "done" && videoId && job.kind !== "publish"
          ? { label: "Lihat video", href: `#/video/${encodeURIComponent(videoId)}` }
          : { label: "Lihat proses", href: `#/proses/${encodeURIComponent(job.id)}` };
  if (job.state === "done") toast(`${kind} selesai: ${job.title}`, "ok", action);
  else if (job.state === "failed") toast(`${kind} gagal: ${job.title}${job.error ? `\n${job.error}` : ""}`, "err", action);
  else if (job.state === "interrupted") toast(`${kind} terputus: ${job.title}${job.error ? `\n${job.error}` : ""}`, "info", action);
  else toast(`${kind} dibatalkan: ${job.title}`, "info", action);
}

function connectEvents() {
  eventSource?.close();
  const source = new EventSource("/api/events");
  eventSource = source;
  setLiveStatus(hadError ? "lost" : "connecting");
  source.addEventListener("open", async () => {
    setLiveStatus("live");
    reconnectDelay = 1000;
    if (!hadError) return;
    hadError = false;
    try {
      await Promise.all([loadJobs(), loadConnections()]);
    } catch {
      // Gagal sinkron ulang; halaman tetap bisa refresh manual.
    }
    emit("resync");
  });
  source.addEventListener("error", () => {
    hadError = true;
    setLiveStatus("lost");
    if (source.readyState === EventSource.CLOSED) {
      source.close();
      setTimeout(connectEvents, reconnectDelay);
      reconnectDelay = Math.min(reconnectDelay * 2, 15000);
    }
  });
  const parse = (event) => {
    try {
      return JSON.parse(event.data || "{}");
    } catch {
      return {};
    }
  };
  source.addEventListener("job", (event) => {
    const job = parse(event);
    if (!job.id) return;
    onJobEvent(job);
    emit("job", job);
  });
  source.addEventListener("log", (event) => {
    const data = parse(event);
    if (!data.jobId || !data.entry) return;
    const job = store.jobs.get(data.jobId);
    if (job) {
      job.lastLog = data.entry;
      renderJobPill();
    }
    emit("log", data);
  });
  source.addEventListener("videos", () => emit("videos"));
  source.addEventListener("drafts", () => emit("drafts"));
  // Suara default bisa berubah → label suara di meta ikut diperbarui untuk halaman berikutnya.
  source.addEventListener("voices", () => {
    api
      .get("/api/meta")
      .then((meta) => {
        store.meta = meta;
      })
      .catch(() => {});
    emit("voices");
  });
  source.addEventListener("connections", () => {
    loadConnections();
    emit("connections");
  });
}

// ---------- router ----------

let routeSeq = 0;
let leaveHandlers = [];

function parseHash() {
  const raw = location.hash.replace(/^#/, "") || "/";
  const [path, queryString = ""] = raw.split("?");
  return { path: path || "/", query: new URLSearchParams(queryString) };
}

function leave() {
  for (const fn of leaveHandlers) {
    try {
      fn();
    } catch (error) {
      console.error(error);
    }
  }
  leaveHandlers = [];
}

async function route() {
  const main = document.getElementById("main");
  const { path, query } = parseHash();
  const token = ++routeSeq;
  leave();

  let match = null;
  for (const [pattern, page, navKey] of ROUTES) {
    const result = pattern.exec(path);
    if (result) {
      match = { page, navKey, params: result.slice(1).map((part) => decodeURIComponent(part)) };
      break;
    }
  }
  setActiveNav(match?.navKey ?? null);

  if (!match) {
    document.title = "Halaman tidak ada · Reels Autopilot";
    mount(
      main,
      h(
        "div",
        { class: "page" },
        h("div", { class: "page-head" }, h("h1", { tabindex: "-1", text: "Halaman tidak ditemukan" })),
        h("p", null, "Alamat ini tidak ada di dashboard. ", h("a", { href: "#/", text: "Kembali ke daftar video" })),
      ),
    );
    return;
  }

  const ctx = {
    params: match.params,
    query,
    meta: store.meta,
    jobs: store.jobs,
    get connections() {
      return store.connections;
    },
    isActive: () => token === routeSeq,
    on(type, fn) {
      leaveHandlers.push(subscribe(type, (data) => token === routeSeq && fn(data)));
    },
    onLeave(fn) {
      leaveHandlers.push(fn);
    },
    every(ms, fn) {
      const timer = setInterval(fn, ms);
      leaveHandlers.push(() => clearInterval(timer));
    },
    navigate(hash) {
      location.hash = hash;
    },
    setTitle(title) {
      document.title = `${title} · Reels Autopilot`;
    },
    async refreshMeta() {
      store.meta = await api.get("/api/meta");
      ctx.meta = store.meta;
      return store.meta;
    },
  };

  const showLoading = setTimeout(() => token === routeSeq && mount(main, spinner()), 120);
  try {
    const module = await import(`./pages/${match.page}.js`);
    if (token !== routeSeq) return;
    const root = h("div", { class: "page" });
    const result = module.render(root, ctx);
    clearTimeout(showLoading);
    mount(main, root);
    await result;
  } catch (error) {
    console.error(error);
    clearTimeout(showLoading);
    if (token === routeSeq) mount(main, h("div", { class: "page" }, errorBox(error, route)));
  } finally {
    clearTimeout(showLoading);
  }
  if (token === routeSeq && document.activeElement?.closest?.(".nav, .job-pill")) {
    main.querySelector("h1")?.focus({ preventScroll: true });
  }
}

// ---------- boot ----------

let booted = false;

async function boot() {
  const main = document.getElementById("main");
  try {
    const [meta] = await Promise.all([api.get("/api/meta"), loadJobs()]);
    store.meta = meta;
    for (const platform of meta.platforms ?? []) PLATFORM_LABEL[platform.id] = platform.label;
  } catch (error) {
    mount(
      main,
      h(
        "div",
        { class: "page" },
        h("div", { class: "page-head" }, h("h1", { tabindex: "-1", text: "Dashboard belum bisa dimuat" })),
        errorBox(error, boot),
      ),
    );
    return;
  }
  loadConnections();
  if (!booted) {
    booted = true;
    window.addEventListener("hashchange", route);
  }
  route();
}

renderNav();
connectEvents();
boot();

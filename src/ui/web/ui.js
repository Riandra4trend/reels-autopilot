/**
 * Helper DOM, formatter, dan komponen kecil yang dipakai semua halaman.
 * Semua teks dinamis masuk lewat textContent / setter atribut — tidak pernah innerHTML dengan data.
 */

export const PLATFORMS = ["instagram", "youtube", "tiktok"];
export const PLATFORM_LABEL = { instagram: "Instagram", youtube: "YouTube Shorts", tiktok: "TikTok" };
export const PLATFORM_SHORT = { instagram: "IG", youtube: "YT", tiktok: "TT" };
export const POST_STATE_LABEL = { posted: "Sudah diposting", inbox: "Draft di inbox TikTok", failed: "Gagal" };
export const ENGINE_LABEL = { agent: "Animasi 3D custom", template: "Template" };
export const CONFIDENCE_LABEL = { high: "Tinggi", medium: "Sedang", low: "Rendah" };
export const JOB_KIND_LABEL = {
  script: "Tulis naskah",
  revise: "Revisi naskah",
  make: "Bikin video",
  autopilot: "Autopilot",
  publish: "Posting",
  rerender: "Render ulang",
  revoice: "Bacakan ulang",
  angles: "Ide angle brand",
  voice: "Audisi suara",
  schedule: "Jadwal",
  take: "Rekam narasi",
  preview: "Cuplikan gaya bicara",
  slogan: "Rekam slogan",
};
export const JOB_STATE_LABEL = { running: "Berjalan", done: "Selesai", failed: "Gagal", canceled: "Dibatalkan", interrupted: "Terputus" };
const LOG_LEVEL_LABEL = { info: "info", step: "langkah", ok: "ok", warn: "peringatan", error: "error" };

const SVG_NS = "http://www.w3.org/2000/svg";
const PROP_AFTER_CHILDREN = new Set(["value", "checked", "selected"]);

/**
 * Buat elemen. `props`: `class`, `text`, `dataset`, `style` (objek), `on<event>` (fungsi), properti DOM boolean,
 * atau atribut biasa. `null`/`undefined`/`false` dilewati.
 */
export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  const late = [];
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value == null || value === false) continue;
    if (key === "class") el.className = Array.isArray(value) ? value.filter(Boolean).join(" ") : value;
    else if (key === "text") el.textContent = String(value);
    else if (key === "dataset") Object.assign(el.dataset, value);
    else if (key === "style") Object.assign(el.style, value);
    else if (key.startsWith("on") && typeof value === "function") el.addEventListener(key.slice(2), value);
    else if (PROP_AFTER_CHILDREN.has(key)) late.push([key, value]);
    else if (value === true) el.setAttribute(key, "");
    else el.setAttribute(key, String(value));
  }
  append(el, children);
  for (const [key, value] of late) el[key] = value;
  return el;
}

/** Tambahkan anak (string → text node, array diratakan, null/false dilewati). */
export function append(parent, children) {
  for (const child of children.flat(Infinity)) {
    if (child == null || child === false) continue;
    parent.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return parent;
}

/** Ganti seluruh isi elemen. */
export function mount(parent, ...children) {
  parent.replaceChildren();
  return append(parent, children);
}

const ICONS = {
  video: ["M4 5h11a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z", "M16 10l5-3v10l-5-3"],
  plus: ["M12 5v14", "M5 12h14"],
  activity: ["M3 12h4l3-8 4 16 3-8h4"],
  zap: ["M13 2L4 14h7l-1 8 9-12h-7z"],
  link: ["M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1", "M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1"],
  settings: [
    "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
    "M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z",
  ],
  external: ["M14 4h6v6", "M20 4l-9 9", "M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"],
  copy: ["M9 9h10v10H9z", "M5 15V5h10"],
  refresh: ["M20 11a8 8 0 0 0-14.9-3.9L4 8", "M4 4v4h4", "M4 13a8 8 0 0 0 14.9 3.9L20 16", "M20 20v-4h-4"],
  check: ["M5 12l5 5 9-10"],
  alert: ["M12 3l10 18H2z", "M12 10v4", "M12 17.5v.5"],
  folder: ["M3 7a1 1 0 0 1 1-1h5l2 2h9a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z"],
  x: ["M6 6l12 12", "M18 6L6 18"],
  search: ["M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14z", "M21 21l-5-5"],
  mic: ["M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3z", "M5 11a7 7 0 0 0 14 0", "M12 18v3"],
  send: ["M4 12l16-8-6 16-2-7z"],
  trash: ["M4 7h16", "M9 7V4h6v3", "M6 7l1 13h10l1-13"],
  clock: ["M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z", "M12 7v5l3 2"],
  file: ["M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8z", "M14 3v5h5", "M9 13h6", "M9 17h6"],
  edit: ["M4 20h4L19 9l-4-4L4 16z", "M13.5 6.5l4 4"],
  "arrow-up": ["M12 19V5", "M6 11l6-6 6 6"],
  "arrow-down": ["M12 5v14", "M6 13l6 6 6-6"],
  play: ["M7 4l13 8-13 8z"],
  lock: ["M6 11h12v10H6z", "M8 11V7a4 4 0 0 1 8 0v4"],
};

/** Ikon SVG inline (path statis, dekoratif). */
export function icon(name, size = 16) {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  svg.classList.add("icon");
  for (const d of ICONS[name] ?? []) {
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", d);
    svg.append(path);
  }
  return svg;
}

/** URL aman untuk href: hanya http(s) atau path relatif ke server ini. */
export function safeUrl(url) {
  if (typeof url !== "string" || !url) return null;
  if (url.startsWith("/") && !url.startsWith("//")) return url;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.href : null;
  } catch {
    return null;
  }
}

/** Link eksternal (tab baru). Kalau URL tidak aman, hanya teks. */
export function extLink(url, text, props = {}) {
  const href = safeUrl(url);
  if (!href) return h("span", props, text ?? url ?? "");
  return h(
    "a",
    { ...props, href, target: "_blank", rel: "noopener noreferrer" },
    text ?? url,
    h("span", { class: "sr-only", text: " (tab baru)" }),
    icon("external", 13),
  );
}

// ---------- formatter ----------

const rtf = new Intl.RelativeTimeFormat("id", { numeric: "auto" });
const numberFmt = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 1 });

export function formatDuration(totalSec) {
  if (!Number.isFinite(totalSec)) return "–";
  const sec = Math.max(0, Math.round(totalSec));
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
}

export function formatElapsed(ms) {
  if (!Number.isFinite(ms) || ms < 0) return "–";
  const sec = Math.floor(ms / 1000);
  if (sec < 60) return `${sec} dtk`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min} mnt ${sec % 60} dtk`;
  return `${Math.floor(min / 60)} j ${min % 60} mnt`;
}

export function relativeTime(iso) {
  const time = Date.parse(iso);
  if (Number.isNaN(time)) return "–";
  const diffSec = Math.round((time - Date.now()) / 1000);
  const abs = Math.abs(diffSec);
  if (abs < 45) return "baru saja";
  if (abs < 3600) return rtf.format(Math.round(diffSec / 60), "minute");
  if (abs < 86400) return rtf.format(Math.round(diffSec / 3600), "hour");
  if (abs < 86400 * 30) return rtf.format(Math.round(diffSec / 86400), "day");
  return formatDateTime(iso, false);
}

export function formatDateTime(iso, withTime = true) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "–";
  return date.toLocaleString("id-ID", withTime ? { dateStyle: "medium", timeStyle: "short" } : { dateStyle: "medium" });
}

export function formatClock(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) return "–";
  if (bytes < 1024 * 1024) return `${numberFmt.format(bytes / 1024)} KB`;
  return `${numberFmt.format(bytes / (1024 * 1024))} MB`;
}

export const countChars = (text) => [...text].length;
export const countHashtags = (text) => (text.match(/#[\p{L}\p{N}_]+/gu) ?? []).length;

/** Waktu (ms) yang sudah dipakai job. */
export const jobElapsed = (job) => (job.endedAt ? Date.parse(job.endedAt) : Date.now()) - Date.parse(job.startedAt);

// ---------- komponen ----------

export function badge(text, tone = "neutral", props = {}) {
  return h("span", { ...props, class: ["badge", `badge-${tone}`, props.class] }, text);
}

const JOB_TONE = { running: "info", done: "ok", failed: "err", canceled: "neutral", interrupted: "warn" };
export function jobStateBadge(state) {
  return badge(JOB_STATE_LABEL[state] ?? state, JOB_TONE[state] ?? "neutral", {
    class: state === "running" ? "badge-pulse" : "",
  });
}

const POST_TONE = { posted: "ok", inbox: "warn", failed: "err" };

/** Badge platform kecil (IG/YT/TT) berwarna sesuai status posting; posted + url → link. */
export function platformBadge(platform, post) {
  const state = post?.state ?? "none";
  const label = `${PLATFORM_LABEL[platform]}: ${post ? POST_STATE_LABEL[state] : "belum diposting"}`;
  const props = { class: ["pbadge", `pbadge-${POST_TONE[state] ?? "none"}`], title: label, "aria-label": label };
  const href = state === "posted" ? safeUrl(post?.url) : null;
  if (href) return h("a", { ...props, href, target: "_blank", rel: "noopener noreferrer" }, PLATFORM_SHORT[platform]);
  return h("span", { ...props, role: "img" }, PLATFORM_SHORT[platform]);
}

export function spinner(text = "Memuat…") {
  return h("div", { class: "loading", role: "status" }, h("span", { class: "spinner", "aria-hidden": "true" }), text);
}

export function emptyState(title, text, action) {
  return h("div", { class: "empty" }, h("p", { class: "empty-title", text: title }), text && h("p", { text }), action);
}

export function callout(tone, title, ...body) {
  return h(
    "div",
    { class: ["callout", `callout-${tone}`], role: tone === "err" ? "alert" : null },
    icon(tone === "info" ? "alert" : tone === "ok" ? "check" : "alert", 18),
    h("div", { class: "callout-body" }, title && h("strong", { text: title }), ...body),
  );
}

/** Kotak error ramah dengan tombol coba lagi opsional. */
export function errorBox(error, retry) {
  const message = error instanceof Error ? error.message : String(error);
  return callout(
    "err",
    "Ada yang tidak beres",
    h("p", { class: "pre", text: message }),
    retry && h("button", { class: "btn btn-sm", type: "button", onclick: retry }, icon("refresh", 14), "Coba lagi"),
  );
}

export function pageHeader(title, subtitle, ...actions) {
  return h(
    "div",
    { class: "page-head" },
    h("div", null, h("h1", { tabindex: "-1", text: title }), subtitle && h("p", { class: "muted", text: subtitle })),
    actions.length ? h("div", { class: "page-actions" }, actions) : null,
  );
}

let fieldSeq = 0;
export const uid = (prefix = "f") => `${prefix}-${++fieldSeq}`;

/** Label + kontrol + hint. Kontrol diberi id otomatis kalau belum ada. */
export function field(label, control, hint) {
  if (!control.id) control.id = uid();
  const hintEl = hint ? h("p", { class: "hint", id: `${control.id}-hint` }, hint) : null;
  if (hintEl) control.setAttribute("aria-describedby", hintEl.id);
  return h("div", { class: "field" }, h("label", { for: control.id, text: label }), control, hintEl);
}

/** Checkbox bergaya switch dengan label. */
export function toggle(label, checked, props = {}, hint) {
  const input = h("input", { type: "checkbox", class: "switch-input", checked: Boolean(checked), ...props });
  return {
    input,
    el: h(
      "label",
      { class: "switch" },
      input,
      h("span", { class: "switch-track", "aria-hidden": "true" }),
      h("span", { class: "switch-text" }, h("span", { text: label }), hint && h("small", { class: "hint", text: hint })),
    ),
  };
}

/**
 * Tombol yang menolak klik ulang (aria-busy) selama `action` jalan. Properti `disabled` tidak disentuh supaya
 * `action` bebas mengaturnya sendiri.
 */
export function asyncButton(content, action, props = {}) {
  const btn = h("button", { type: "button", class: "btn", ...props }, content);
  btn.addEventListener("click", async (event) => {
    if (btn.getAttribute("aria-busy") === "true") return;
    btn.setAttribute("aria-busy", "true");
    try {
      await action(event);
    } finally {
      btn.removeAttribute("aria-busy");
    }
  });
  return btn;
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const area = h("textarea", { class: "sr-only", "aria-hidden": "true" });
    area.value = text;
    document.body.append(area);
    area.select();
    document.execCommand("copy");
    area.remove();
  }
  toast("Disalin ke clipboard.", "ok");
}

/** Notifikasi kecil di pojok. `action` = `{ label, href }` opsional. */
export function toast(message, tone = "info", action) {
  const region = document.getElementById("toasts");
  if (!region) return;
  const close = () => {
    el.classList.add("toast-out");
    setTimeout(() => el.remove(), 200);
  };
  const el = h(
    "div",
    { class: ["toast", `toast-${tone}`], role: tone === "err" ? "alert" : "status" },
    h("p", { class: "pre", text: message }),
    action && h("a", { class: "toast-action", href: action.href, onclick: close, text: action.label }),
    h("button", { class: "toast-close", type: "button", "aria-label": "Tutup notifikasi", onclick: close }, icon("x", 14)),
  );
  region.append(el);
  setTimeout(close, tone === "err" ? 10000 : 5000);
}

/**
 * Dialog konfirmasi modal (elemen `<dialog>`). Resolve `true` kalau dikonfirmasi.
 * `body` = node/string atau array.
 */
export function confirmDialog({ title, body, confirmText = "Lanjut", cancelText = "Batal", danger = false }) {
  return new Promise((resolve) => {
    const dialog = h(
      "dialog",
      { class: "dialog", "aria-labelledby": "dlg-title" },
      h(
        "form",
        { method: "dialog" },
        h("h2", { id: "dlg-title", text: title }),
        h("div", { class: "dialog-body" }, body),
        h(
          "div",
          { class: "dialog-actions" },
          h("button", { class: "btn", value: "cancel", text: cancelText }),
          h("button", { class: ["btn", danger ? "btn-danger" : "btn-primary"], value: "ok", text: confirmText }),
        ),
      ),
    );
    dialog.addEventListener("close", () => {
      resolve(dialog.returnValue === "ok");
      dialog.remove();
    });
    document.body.append(dialog);
    dialog.showModal();
    dialog.querySelector('button[value="ok"]').focus();
  });
}

/**
 * Tampilan log job. `add(entry)` menambah baris dan auto-scroll hanya kalau user sedang di bawah.
 * `set(entries)` mengganti semua baris. Duplikat (waktu+level+pesan sama) diabaikan.
 */
export function logView({ empty = "Belum ada log." } = {}) {
  const list = h("ol", { class: "log", role: "log", "aria-label": "Log proses", tabindex: "0" });
  const placeholder = h("li", { class: "log-empty", text: empty });
  const seen = new Set();
  list.append(placeholder);
  const line = (entry) =>
    h(
      "li",
      { class: ["log-line", `lvl-${entry.level}`] },
      h("time", { datetime: entry.time, text: formatClock(entry.time) }),
      h("span", { class: "log-level", text: LOG_LEVEL_LABEL[entry.level] ?? entry.level }),
      h("span", { class: "log-msg", text: entry.message }),
    );
  const add = (entry) => {
    const key = `${entry.time}|${entry.level}|${entry.message}`;
    if (seen.has(key)) return;
    seen.add(key);
    const atBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 48;
    placeholder.remove();
    list.append(line(entry));
    if (atBottom) list.scrollTop = list.scrollHeight;
  };
  const set = (entries) => {
    seen.clear();
    list.replaceChildren(placeholder);
    for (const entry of entries) add(entry);
    list.scrollTop = list.scrollHeight;
  };
  return { el: list, add, set };
}

/** Debounce sederhana. */
export function debounce(fn, ms) {
  let timer = 0;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), ms);
  };
}

const PRODUCTION_STEPS = [
  ["naskah", "Naskah", ""],
  ["suara", "Suara", "/suara"],
  ["video", "Video", "/video"],
];

/**
 * Stepper tahap produksi naskah: 1 Naskah · 2 Suara · 3 Video. `active` = key tahap yang sedang dibuka,
 * `done` = `{ naskah, suara, video }` (true → tahap ditandai selesai).
 */
export function productionStepper(draftId, active, done = {}) {
  const base = `#/naskah/${encodeURIComponent(draftId)}`;
  return h(
    "nav",
    { class: "stepper", "aria-label": "Tahap produksi" },
    h(
      "ol",
      null,
      PRODUCTION_STEPS.map(([key, label, suffix], index) => {
        const isActive = key === active;
        const isDone = Boolean(done[key]);
        return h(
          "li",
          { class: ["stepper-step", isActive && "is-active", isDone && "is-done"] },
          h(
            "a",
            { href: `${base}${suffix}`, "aria-current": isActive ? "step" : null },
            h("span", { class: "stepper-num", "aria-hidden": "true" }, isDone ? icon("check", 14) : String(index + 1)),
            h(
              "span",
              { class: "stepper-label" },
              h("span", { class: "sr-only", text: `Tahap ${index + 1}: ` }),
              label,
              isDone && h("span", { class: "sr-only", text: " (selesai)" }),
            ),
          ),
        );
      }),
    ),
  );
}

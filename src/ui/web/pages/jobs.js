/** Halaman `#/proses` — daftar job (berjalan dan riwayat), update live lewat SSE. */
import { api } from "../api.js";
import {
  emptyState,
  errorBox,
  formatDateTime,
  formatElapsed,
  h,
  icon,
  JOB_KIND_LABEL,
  jobElapsed,
  jobStateBadge,
  mount,
  pageHeader,
  relativeTime,
  spinner,
} from "../ui.js";

export async function render(root, ctx) {
  ctx.setTitle("Proses");
  const list = h("div", null, spinner("Memuat proses…"));
  mount(root, pageHeader("Proses", "Semua pekerjaan yang sedang dan pernah berjalan."), list);

  const jobs = new Map();

  const renderList = () => {
    const sorted = [...jobs.values()].sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
    if (!sorted.length) {
      mount(
        list,
        emptyState(
          "Belum ada proses",
          "Proses muncul di sini saat kamu bikin video, posting, atau menjalankan autopilot.",
          h("a", { class: "btn btn-primary", href: "#/buat" }, icon("plus"), "Buat video"),
        ),
      );
      return;
    }
    const running = sorted.filter((job) => job.state === "running");
    const finished = sorted.filter((job) => job.state !== "running");
    mount(
      list,
      running.length > 0 && [h("h2", { class: "section-title", text: "Sedang berjalan" }), h("ul", { class: "job-list" }, running.map(row))],
      finished.length > 0 && [h("h2", { class: "section-title", text: "Riwayat" }), h("ul", { class: "job-list" }, finished.map(row))],
    );
  };

  const load = async () => {
    try {
      const fresh = await api.get("/api/jobs");
      if (!ctx.isActive()) return;
      jobs.clear();
      for (const job of fresh) jobs.set(job.id, job);
      renderList();
    } catch (error) {
      if (ctx.isActive()) mount(list, errorBox(error, load));
    }
  };

  ctx.on("job", (job) => {
    jobs.set(job.id, { ...jobs.get(job.id), ...job });
    renderList();
  });
  ctx.on("log", ({ jobId, entry }) => {
    const job = jobs.get(jobId);
    if (!job) return;
    job.lastLog = entry;
    const el = list.querySelector(`[data-job-log="${CSS.escape(jobId)}"]`);
    if (el) el.textContent = entry.message;
  });
  ctx.on("resync", load);
  ctx.every(1000, () => {
    for (const el of list.querySelectorAll("[data-running-since]")) {
      el.textContent = formatElapsed(Date.now() - Date.parse(el.dataset.runningSince));
    }
  });

  await load();
}

function row(job) {
  const running = job.state === "running";
  return h(
    "li",
    null,
    h(
      "a",
      { class: ["job-row", `job-${job.state}`], href: `#/proses/${encodeURIComponent(job.id)}` },
      h("span", { class: "job-row-state" }, jobStateBadge(job.state)),
      h(
        "span",
        { class: "job-row-main" },
        h("span", { class: "job-row-title" }, h("span", { class: "job-kind", text: JOB_KIND_LABEL[job.kind] ?? job.kind }), job.title),
        h("span", {
          class: ["job-row-log", job.state === "failed" && "text-err"],
          dataset: { jobLog: job.id },
          text: (job.state === "failed" || job.state === "interrupted") && job.error ? job.error : (job.lastLog?.message ?? ""),
        }),
      ),
      h(
        "span",
        { class: "job-row-time" },
        h("time", { datetime: job.startedAt, title: formatDateTime(job.startedAt), text: relativeTime(job.startedAt) }),
        h("span", {
          class: "muted",
          dataset: running ? { runningSince: job.startedAt } : undefined,
          text: formatElapsed(jobElapsed(job)),
        }),
      ),
    ),
  );
}

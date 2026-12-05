/** Halaman `#/proses/<id>` — detail job: status, durasi, log live, batalkan, hasil. */
import { api, seg } from "../api.js";
import {
  asyncButton,
  badge,
  callout,
  confirmDialog,
  emptyState,
  errorBox,
  extLink,
  formatDateTime,
  formatElapsed,
  h,
  icon,
  JOB_KIND_LABEL,
  jobElapsed,
  jobStateBadge,
  logView,
  mount,
  PLATFORM_LABEL,
  spinner,
  toast,
} from "../ui.js";

const OUTCOME = {
  posted: ["Diposting", "ok"],
  inbox: ["Draft di inbox", "warn"],
  skipped: ["Dilewati", "neutral"],
  failed: ["Gagal", "err"],
};

export async function render(root, ctx) {
  const id = ctx.params[0];
  ctx.setTitle("Proses");
  mount(root, backLink(), spinner("Memuat proses…"));

  const log = logView({ empty: "Belum ada log." });
  // Log yang datang lewat SSE sebelum GET selesai ikut ditampung (duplikat diabaikan logView).
  const early = [];
  let loaded = false;
  ctx.on("log", ({ jobId, entry }) => {
    if (jobId !== id) return;
    if (loaded) log.add(entry);
    else early.push(entry);
  });

  let job;
  try {
    job = await api.get(`/api/jobs/${seg(id)}`);
  } catch (error) {
    if (!ctx.isActive()) return;
    if (error.status === 404) {
      mount(
        root,
        backLink(),
        emptyState("Proses tidak ditemukan", "Riwayat proses mungkin sudah dibersihkan saat server dashboard di-restart.", h("a", { class: "btn", href: "#/proses", text: "Lihat semua proses" })),
      );
    } else {
      mount(root, backLink(), errorBox(error, () => render(root, ctx)));
    }
    return;
  }
  if (!ctx.isActive()) return;
  log.set(job.logs);
  for (const entry of early) log.add(entry);
  loaded = true;

  const headEl = h("div", { class: "page-head" });
  const metaEl = h("dl", { class: "meta-list meta-inline" });
  const resultEl = h("div");
  const elapsedEl = h("dd");

  const renderHead = () => {
    ctx.setTitle(job.title);
    const cancel =
      job.state === "running" &&
      asyncButton(
        [icon("x", 14), "Batalkan"],
        async () => {
          const ok = await confirmDialog({
            title: "Batalkan proses ini?",
            body: h("p", { text: `“${job.title}” akan dihentikan. Hasil yang belum selesai tidak disimpan.` }),
            confirmText: "Batalkan proses",
            cancelText: "Jangan",
            danger: true,
          });
          if (!ok) return;
          try {
            Object.assign(job, await api.post(`/api/jobs/${seg(id)}/cancel`, {}));
            toast("Proses dibatalkan.", "info");
            renderAll();
          } catch (error) {
            toast(error.message, "err");
          }
        },
        { class: "btn btn-danger" },
      );
    mount(
      headEl,
      h(
        "div",
        null,
        h("p", { class: "eyebrow", text: JOB_KIND_LABEL[job.kind] ?? job.kind }),
        h("h1", { tabindex: "-1", text: job.title }),
      ),
      h("div", { class: "page-actions" }, jobStateBadge(job.state), cancel),
    );
    elapsedEl.textContent = formatElapsed(jobElapsed(job));
    mount(
      metaEl,
      h("dt", { text: "Mulai" }),
      h("dd", { text: formatDateTime(job.startedAt) }),
      job.endedAt && [h("dt", { text: "Selesai" }), h("dd", { text: formatDateTime(job.endedAt) })],
      h("dt", { text: "Durasi" }),
      elapsedEl,
      job.videoId && [h("dt", { text: "Video" }), h("dd", null, h("a", { href: `#/video/${encodeURIComponent(job.videoId)}`, text: "Buka halaman video" }))],
      job.draftId &&
        !job.videoId && [
          h("dt", { text: "Naskah" }),
          h(
            "dd",
            null,
            voiceStage()
              ? h("a", { href: `#/naskah/${encodeURIComponent(job.draftId)}/suara`, text: "Buka tahap Suara" })
              : h("a", { href: `#/naskah/${encodeURIComponent(job.draftId)}`, text: "Buka naskah" }),
          ),
        ],
    );
  };

  /** Rekam narasi & cuplikan gaya bicara dibuka dari tahap Suara naskahnya. */
  const voiceStage = () => job.kind === "take" || job.kind === "preview";

  /** Tempat melanjutkan job yang terputus: tahap naskah yang terputus, halaman videonya, atau tulis naskah lagi. */
  const resumeAction = () => {
    const draft = job.draftId && `#/naskah/${encodeURIComponent(job.draftId)}`;
    const [href, label, iconName] =
      draft && job.kind === "make"
        ? [`${draft}/video`, "Lanjutkan ke tahap Video", "video"]
        : draft && voiceStage()
          ? [`${draft}/suara`, "Lanjutkan di tahap Suara", "mic"]
          : draft
            ? [draft, "Buka naskah", "file"]
            : job.videoId
              ? [`#/video/${encodeURIComponent(job.videoId)}`, "Buka halaman video", "video"]
              : job.kind === "script"
                ? ["#/buat", "Tulis naskah lagi", "plus"]
                : [null, null, null];
    return href && h("div", { class: "row wrap" }, h("a", { class: "btn btn-primary", href }, icon(iconName), label));
  };

  const renderResult = () => {
    const parts = [];
    if (job.state === "failed") parts.push(callout("err", "Proses gagal", h("p", { class: "pre", text: job.error ?? "Tanpa keterangan." })));
    if (job.state === "canceled") parts.push(callout("info", "Proses dibatalkan", null));
    if (job.state === "interrupted") parts.push(callout("warn", "Proses terputus", h("p", { text: job.error ?? "" }), resumeAction()));
    const result = job.result && typeof job.result === "object" ? job.result : null;
    if (result && job.state === "done") {
      const actions = [];
      if (result.draftId && voiceStage()) {
        actions.push(h("a", { class: "btn btn-primary", href: `#/naskah/${encodeURIComponent(result.draftId)}/suara` }, icon("mic"), "Buka tahap Suara"));
      } else if (result.draftId) {
        actions.push(h("a", { class: "btn btn-primary", href: `#/naskah/${encodeURIComponent(result.draftId)}` }, icon("file"), "Buka naskah"));
      }
      if (result.videoId) {
        actions.push(h("a", { class: "btn btn-primary", href: `#/video/${encodeURIComponent(result.videoId)}` }, icon("video"), "Lihat video"));
      }
      if (Array.isArray(result.outcomes)) {
        for (const outcome of result.outcomes) {
          if (outcome.url) actions.push(extLink(outcome.url, `Buka di ${PLATFORM_LABEL[outcome.platform] ?? outcome.platform}`, { class: "btn" }));
        }
      }
      if (actions.length) parts.push(h("div", { class: "row wrap" }, actions));
      if (Array.isArray(result.outcomes) && result.outcomes.length) {
        parts.push(
          h(
            "div",
            { class: "table-wrap" },
            h(
              "table",
              { class: "table" },
              h("caption", { class: "sr-only", text: "Hasil posting per platform" }),
              h("thead", null, h("tr", null, ["Platform", "Hasil", "Keterangan", "Link"].map((t) => h("th", { scope: "col", text: t })))),
              h(
                "tbody",
                null,
                result.outcomes.map((outcome) => {
                  const [label, tone] = OUTCOME[outcome.result] ?? [outcome.result, "neutral"];
                  return h(
                    "tr",
                    null,
                    h("td", { text: PLATFORM_LABEL[outcome.platform] ?? outcome.platform }),
                    h("td", null, badge(label, tone)),
                    h("td", { class: "pre", text: outcome.message ?? "" }),
                    h("td", null, outcome.url ? extLink(outcome.url, "Buka") : "–"),
                  );
                }),
              ),
            ),
          ),
        );
      }
      if (Array.isArray(result.angles) && result.angles.length) {
        parts.push(
          h("h2", { class: "section-title", text: "Angle dari Claude" }),
          h(
            "ol",
            { class: "angle-list" },
            result.angles.map((angle) =>
              h("li", null, h("strong", { text: angle.title }), h("p", { class: "small", text: angle.idea }), angle.hook && h("p", { class: "small muted", text: `Hook: ${angle.hook}` })),
            ),
          ),
          h("p", { class: "hint" }, "Pilih angle di halaman ", h("a", { href: "#/buat", text: "Buat video" }), " untuk langsung memakainya."),
        );
      }
    }
    mount(resultEl, parts);
  };

  const renderAll = () => {
    renderHead();
    renderResult();
  };

  // Naskah selesai ditulis saat halaman ini terbuka → langsung buka editornya.
  const openFinishedDraft = () => {
    const draftId = job.result && typeof job.result === "object" ? job.result.draftId : null;
    if (job.kind === "script" && job.state === "done" && draftId) ctx.navigate(`#/naskah/${encodeURIComponent(draftId)}`);
  };

  ctx.on("job", (update) => {
    if (update.id !== id) return;
    const wasRunning = job.state === "running";
    Object.assign(job, update);
    renderAll();
    if (wasRunning && job.state !== "running") {
      openFinishedDraft();
      // Ambil log lengkap sekali lagi supaya tidak ada baris yang terlewat saat koneksi SSE sempat putus.
      api.get(`/api/jobs/${seg(id)}`).then((full) => ctx.isActive() && full.logs.forEach(log.add)).catch(() => {});
    }
  });
  ctx.on("resync", async () => {
    try {
      const full = await api.get(`/api/jobs/${seg(id)}`);
      if (!ctx.isActive()) return;
      const wasRunning = job.state === "running";
      job = full;
      full.logs.forEach(log.add);
      renderAll();
      if (wasRunning && job.state !== "running") openFinishedDraft();
    } catch {
      // Biarkan tampilan lama; SSE akan mencoba lagi.
    }
  });
  ctx.every(1000, () => {
    if (job.state === "running") elapsedEl.textContent = formatElapsed(jobElapsed(job));
  });

  renderAll();
  mount(
    root,
    backLink(),
    headEl,
    metaEl,
    resultEl,
    h("section", { class: "card", "aria-labelledby": "log-h" }, h("div", { class: "card-head" }, h("h2", { id: "log-h", text: "Log" })), log.el),
  );
  log.el.scrollTop = log.el.scrollHeight;
}

function backLink() {
  return h("a", { class: "back-link", href: "#/proses" }, "← Semua proses");
}

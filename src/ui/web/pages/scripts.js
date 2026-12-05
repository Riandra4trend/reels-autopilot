/** Halaman `#/naskah` — daftar naskah hasil tulisan Claude yang belum dijadikan video. */
import { api, seg } from "../api.js";
import {
  asyncButton,
  badge,
  callout,
  confirmDialog,
  debounce,
  emptyState,
  errorBox,
  formatDateTime,
  formatDuration,
  h,
  icon,
  mount,
  pageHeader,
  relativeTime,
  spinner,
  toast,
} from "../ui.js";

const IDEA_SNIPPET = 140;
const SUBTITLE = "Naskah tulisan Claude yang belum jadi video. Buka untuk mengedit, lalu buat videonya dari sana.";

export async function render(root, ctx) {
  ctx.setTitle("Naskah");
  let drafts = null;
  let writing = [];

  const subtitle = h("p", { class: "muted", text: SUBTITLE });
  const head = pageHeader("Naskah", null, h("a", { class: "btn btn-primary", href: "#/buat" }, icon("plus"), "Tulis naskah baru"));
  head.querySelector("h1").after(subtitle);
  const writingEl = h("div");
  const listEl = h("div", null, spinner("Memuat naskah…"));
  mount(root, head, writingEl, listEl);

  const renderWriting = () =>
    mount(
      writingEl,
      writing.length > 0 &&
        callout(
          "info",
          writing.length === 1 ? "Claude sedang menulis naskah" : `Claude sedang menulis ${writing.length} naskah`,
          h(
            "ul",
            null,
            writing.map((job) =>
              h(
                "li",
                null,
                job.title,
                " · ",
                h("a", { href: `#/proses/${encodeURIComponent(job.id)}`, text: "lihat proses" }),
              ),
            ),
          ),
          h("p", { class: "small", text: "Naskah baru muncul di daftar ini begitu selesai ditulis." }),
        ),
    );

  const remove = async (draft) => {
    const ok = await confirmDialog({
      title: "Hapus naskah ini?",
      body: h("p", { text: `“${draft.title}” dihapus permanen. Video yang sudah jadi tidak ikut terhapus.` }),
      confirmText: "Hapus naskah",
      danger: true,
    });
    if (!ok) return;
    try {
      await api.del(`/api/drafts/${seg(draft.id)}`, {});
      toast("Naskah dihapus.", "ok");
      drafts = drafts.filter((d) => d.id !== draft.id);
      renderList();
    } catch (error) {
      toast(error.message, "err");
    }
  };

  const row = (draft) => {
    const href = `#/naskah/${encodeURIComponent(draft.id)}`;
    const idea = draft.idea.length > IDEA_SNIPPET ? `${draft.idea.slice(0, IDEA_SNIPPET).trimEnd()}…` : draft.idea;
    const del = asyncButton([icon("trash", 14), h("span", { class: "sr-only", text: `Hapus naskah ${draft.title}` })], () => remove(draft), {
      class: "btn btn-sm btn-icon btn-danger-ghost",
      title: draft.activeJobId ? "Sedang diproses, belum bisa dihapus" : "Hapus naskah",
    });
    del.disabled = Boolean(draft.activeJobId);
    return h(
      "li",
      { class: "draft-row" },
      h(
        "div",
        { class: "draft-main" },
        h("h2", { class: "draft-title" }, h("a", { href, text: draft.title })),
        idea && h("p", { class: "draft-idea", text: idea }),
        h(
          "div",
          { class: "draft-tags" },
          draft.activeJobId && badge("Diproses", "info", { class: "badge-pulse" }),
          draft.brand && badge(draft.brandName ?? draft.brand, "brand"),
          h("span", { text: `${draft.scenes} babak` }),
          h("span", { text: `${draft.stats.words} kata · ±${formatDuration(draft.stats.estSeconds)}` }),
          h("time", {
            datetime: draft.updatedAt,
            title: `Disimpan ${formatDateTime(draft.updatedAt)}`,
            text: `diubah ${relativeTime(draft.updatedAt)}`,
          }),
          draft.errors > 0 && badge(`${draft.errors} error`, "err"),
          draft.warnings > 0 && badge(`${draft.warnings} peringatan`, "warn"),
          !draft.errors && !draft.warnings && badge("Naskah siap", "ok"),
          narrationBadge(draft.narration),
        ),
      ),
      h("div", { class: "draft-actions" }, continueLink(draft), h("a", { class: "btn btn-sm", href }, icon("edit", 14), "Buka"), del),
    );
  };

  const renderList = () => {
    if (!drafts) return;
    subtitle.textContent = drafts.length ? `${drafts.length} naskah belum jadi video. Buka untuk mengedit, lalu buat videonya dari sana.` : SUBTITLE;
    if (!drafts.length) {
      mount(
        listEl,
        emptyState(
          "Belum ada naskah",
          writing.length
            ? "Naskah yang sedang ditulis muncul di sini begitu selesai."
            : "Mulai dari ide: Claude menulis naskahnya, kamu edit, baru dijadikan video.",
          h("a", { class: "btn btn-primary", href: "#/buat" }, icon("plus"), "Tulis naskah"),
        ),
      );
      return;
    }
    mount(listEl, h("ul", { class: "draft-list", "aria-label": "Daftar naskah" }, drafts.map(row)));
  };

  const load = async () => {
    try {
      const [list, jobs] = await Promise.all([api.get("/api/drafts"), api.get("/api/jobs").catch(() => null)]);
      if (!ctx.isActive()) return;
      drafts = list;
      if (jobs) writing = jobs.filter((job) => job.kind === "script" && job.state === "running");
      renderWriting();
      renderList();
    } catch (error) {
      if (ctx.isActive() && !drafts) mount(listEl, errorBox(error, load));
    }
  };

  const reload = debounce(load, 250);
  ctx.on("drafts", reload);
  ctx.on("resync", reload);
  ctx.on("job", (job) => {
    if (job.kind === "script" || job.kind === "make" || job.kind === "take" || job.kind === "preview") reload();
  });

  await load();
}

/**
 * Tombol lanjut ke tahap yang tertinggal (sesi sebelumnya berhenti setelah naskah/suara): take siap → tahap Video,
 * sudah ada take → tahap Suara. Naskah yang masih error atau belum direkam dibuka lewat tombol Buka saja.
 */
function continueLink(draft) {
  const narration = draft.narration;
  if (draft.errors > 0 || draft.activeJobId || !narration) return null;
  const base = `#/naskah/${encodeURIComponent(draft.id)}`;
  if (narration.chosenTake != null && narration.ready) {
    return h("a", { class: "btn btn-sm btn-primary", href: `${base}/video` }, icon("video", 14), "Lanjut ke Video");
  }
  if (narration.takes > 0) return h("a", { class: "btn btn-sm btn-primary", href: `${base}/suara` }, icon("mic", 14), "Lanjut ke Suara");
  return null;
}

/** Status tahap Suara: belum ada take / take yang dipakai / take pilihan sudah basi. */
function narrationBadge(narration) {
  if (!narration) return null;
  if (narration.chosenTake != null && narration.ready) return badge(`Suara: take ${narration.chosenTake}`, "ok");
  if (narration.chosenTake != null) return badge("Suara: basi", "warn", { title: "Naskah berubah setelah take ini direkam. Rekam ulang di tahap Suara." });
  return badge("Suara: belum", "neutral", {
    title: narration.takes > 0 ? `${narration.takes} take direkam, belum ada yang dipilih` : "Belum ada take narasi",
  });
}

/**
 * Halaman `#/naskah/<id>/video` — tahap 3 (Video) dari 3: ringkasan take narasi yang dipilih di tahap Suara, lalu
 * "Buat video" (voiceover, engine, posting) dengan log proses live. Narasi tidak dibacakan ulang di sini; video
 * memakai take yang dipilih. Begitu videonya jadi, naskah dihapus server dan halaman pindah ke video tersebut.
 */
import { api, seg } from "../api.js";
import {
  asyncButton,
  badge,
  callout,
  debounce,
  errorBox,
  formatDuration,
  h,
  icon,
  JOB_KIND_LABEL,
  jobStateBadge,
  logView,
  mount,
  PLATFORM_LABEL,
  PLATFORMS,
  productionStepper,
  spinner,
  toast,
  toggle,
  uid,
} from "../ui.js";
import { backLink, showGone } from "./script.js";

/** Pilihan "Buat video" per naskah (engine, voiceover, posting). Bertahan selama tab terbuka. */
const sessions = new Map();

export async function render(root, ctx) {
  const id = ctx.params[0];
  ctx.setTitle("Buat video");
  mount(root, backLink(), spinner("Memuat naskah…"));

  let detail;
  let narration;
  let connections = [];
  try {
    [detail, narration, connections] = await Promise.all([
      api.get(`/api/drafts/${seg(id)}`),
      api.get(`/api/drafts/${seg(id)}/narration`),
      api.get("/api/connections").catch(() => []),
    ]);
  } catch (error) {
    if (!ctx.isActive()) return;
    if (error.status === 404) {
      sessions.delete(id);
      await showGone(root, ctx, id, error);
    } else mount(root, backLink(), errorBox(error, () => render(root, ctx)));
    return;
  }
  if (!ctx.isActive()) return;

  const meta = ctx.meta;
  const connected = new Set(connections.filter((c) => c.connected).map((c) => c.platform));
  if (!sessions.has(id)) sessions.set(id, { engine: null, voice: null, publish: [] });
  const session = sessions.get(id);
  session.engine ??= meta.defaults.engine;
  session.voice ??= meta.defaults.voice;
  session.publish = session.publish.filter((p) => connected.has(p));

  const state = { trackedJobId: null, trackedKind: null, jobLog: null, renderJobHead: null };
  const locked = () => Boolean(detail.activeJobId);

  // ---------- kerangka ----------
  const titleEl = h("h1", { tabindex: "-1" });
  const stepperEl = h("div");
  const jobEl = h("div");
  const takeEl = h("section", { class: "card", "aria-labelledby": "ptake-h" });
  const makeEl = h("section", { class: "card", "aria-labelledby": "pmake-h" });
  mount(
    root,
    backLink(),
    h("div", { class: "page-head" }, h("div", null, h("p", { class: "eyebrow", text: "Buat video" }), titleEl)),
    stepperEl,
    h("div", { class: "stage-page" }, jobEl, takeEl, makeEl),
  );

  // ---------- take narasi ----------
  const chosenTake = () => narration.takes.find((take) => take.number === narration.chosenTake) ?? null;

  const renderTake = () => {
    const take = narration.ready ? chosenTake() : null;
    const suaraHref = `#/naskah/${encodeURIComponent(id)}/suara`;
    if (!take) {
      const stale = narration.chosenTake !== null;
      mount(
        takeEl,
        h("div", { class: "card-head" }, h("h2", { id: "ptake-h", text: "Narasi" })),
        callout(
          "warn",
          "Pilih take narasi dulu",
          h("p", {
            text: stale
              ? "Take yang dipilih sudah basi karena naskahnya berubah. Rekam ulang dan pilih take baru di tahap Suara."
              : narration.takes.length
                ? `Ada ${narration.takes.length} take, tapi belum ada yang dipilih. Pilih satu di tahap Suara.`
                : "Belum ada take narasi. Rekam dan pilih take di tahap Suara.",
          }),
          h("p", { class: "small", text: "Atau matikan Voiceover di bawah untuk membuat video tanpa narasi." }),
          h("a", { class: "btn btn-sm", href: suaraHref }, icon("mic", 14), "Ke tahap Suara"),
        ),
      );
      return;
    }
    mount(
      takeEl,
      h(
        "div",
        { class: "card-head" },
        h("h2", { id: "ptake-h", text: "Narasi" }),
        badge(`Take ${take.number}`, "ok"),
        h("a", { class: "small", href: suaraHref, text: "Ganti di tahap Suara" }),
      ),
      h("audio", { class: "audio", controls: true, preload: "metadata", src: take.audioUrl, "aria-label": `Narasi take ${take.number}` }),
      h(
        "dl",
        { class: "meta-list" },
        h("dt", { text: "Suara" }),
        h("dd", { text: take.label }),
        h("dt", { text: "Durasi" }),
        h("dd", { text: formatDuration(take.durationMs / 1000) }),
        h("dt", { text: "Penutup" }),
        h(
          "dd",
          null,
          take.slogan === "tetap"
            ? badge("Slogan tetap", "accent")
            : take.slogan === "baru"
              ? badge("Penutup direkam baru", "neutral")
              : "Tanpa ajakan follow",
        ),
      ),
      take.fallbackReason && callout("warn", "Direkam dengan suara cadangan (Edge)", h("p", { class: "pre", text: take.fallbackReason })),
    );
  };

  // ---------- buat video ----------
  const engineGroup = h(
    "div",
    { class: "choice-grid", role: "radiogroup", "aria-label": "Engine video" },
    [
      ["agent", "Animasi 3D custom", "±25–70 menit. Claude membuat animasi khusus untuk video ini."],
      ["template", "Template cepat", "±5–15 menit. Visual dari template yang sudah ada."],
    ].map(([value, label, desc]) =>
      h(
        "label",
        { class: "choice" },
        h("input", {
          type: "radio",
          name: `engine-${id}`,
          value,
          checked: session.engine === value,
          onchange: () => {
            session.engine = value;
          },
        }),
        h(
          "span",
          { class: "choice-body" },
          h("strong", { text: label }),
          h("span", { class: "small muted", text: desc }),
          value === meta.defaults.engine && h("span", { class: "small accent-text", text: "Default" }),
        ),
      ),
    ),
  );
  const voice = toggle("Voiceover", session.voice, {}, "Pakai take narasi yang dipilih. Matikan untuk video tanpa narasi.");
  voice.input.addEventListener("change", () => {
    session.voice = voice.input.checked;
    renderMakeState();
  });

  const publishWarn = h("div");
  const renderPublishWarn = () =>
    mount(
      publishWarn,
      session.publish.length > 0 &&
        callout(
          "warn",
          "Langsung diposting tanpa review",
          h("p", {
            text: `Begitu selesai dirender, video langsung diposting ke ${session.publish.map((p) => PLATFORM_LABEL[p]).join(", ")} tanpa kamu tonton dulu.`,
          }),
        ),
    );
  const publishGroup = h(
    "fieldset",
    { class: "fieldset" },
    h("legend", { text: "Langsung posting setelah jadi" }),
    h("p", { class: "hint", text: "Opsional. Biarkan kosong kalau mau review dulu di halaman video." }),
    h(
      "div",
      { class: "row wrap" },
      PLATFORMS.map((platform) => {
        const checkId = uid("pub");
        const enabled = connected.has(platform);
        return h(
          "label",
          { class: ["check", !enabled && "is-disabled"], for: checkId },
          h("input", {
            type: "checkbox",
            id: checkId,
            disabled: !enabled,
            checked: session.publish.includes(platform),
            onchange: (event) => {
              session.publish = event.target.checked
                ? [...session.publish, platform]
                : session.publish.filter((p) => p !== platform);
              renderPublishWarn();
            },
          }),
          PLATFORM_LABEL[platform],
          !enabled && h("span", { class: "small muted", text: " (belum terhubung)" }),
        );
      }),
    ),
    connected.size < PLATFORMS.length && h("p", { class: "hint" }, "Platform yang belum terhubung bisa disambungkan di ", h("a", { href: "#/akun", text: "Akun" }), "."),
    connected.has("tiktok") && h("p", { class: "hint", text: "TikTok: video masuk sebagai draft di inbox; caption ditempel manual di aplikasi." }),
    publishWarn,
  );

  const makeError = h("div");
  const makeStateEl = h("div");
  const makeBtn = asyncButton([icon("video"), "Buat video"], () => startMake(), { class: "btn btn-primary btn-lg" });
  const makeFs = h(
    "fieldset",
    { class: "editor-lock" },
    h("legend", { class: "sr-only", text: "Pilihan pembuatan video" }),
    voice.el,
    h("fieldset", { class: "fieldset" }, h("legend", { text: "Engine" }), engineGroup),
    publishGroup,
  );
  mount(
    makeEl,
    h("div", { class: "card-head" }, h("h2", { id: "pmake-h", text: "Buat video" })),
    h("p", { class: "hint", text: "Animasi disusun lalu video dirender dari naskah dan take narasi ini. Setelah videonya jadi, naskah ini otomatis dihapus." }),
    makeFs,
    makeError,
    makeStateEl,
    h("div", { class: "row" }, makeBtn),
  );

  /** Alasan tombol "Buat video" belum bisa dipakai (null = siap). */
  const blocker = () => {
    if (locked()) {
      return state.trackedKind === "make"
        ? h("p", { class: "small muted" }, h("span", { class: "spinner spinner-sm" }), " Naskah ini sedang dibuat jadi video…")
        : h("p", { class: "small muted" }, h("span", { class: "spinner spinner-sm" }), " Ada proses lain untuk naskah ini. Tunggu selesai dulu.");
    }
    const errors = detail.check.errors.length;
    if (errors > 0) {
      return h(
        "p",
        { class: "small text-err" },
        `Masih ada ${errors} error di naskah. Betulkan dulu di `,
        h("a", { href: `#/naskah/${encodeURIComponent(id)}`, text: "tahap Naskah" }),
        ".",
      );
    }
    if (session.voice && !narration.ready) {
      return h(
        "p",
        { class: "small text-err" },
        "Pilih take narasi dulu di ",
        h("a", { href: `#/naskah/${encodeURIComponent(id)}/suara`, text: "tahap Suara" }),
        ", atau matikan Voiceover.",
      );
    }
    return null;
  };

  function renderMakeState() {
    const reason = blocker();
    makeFs.disabled = locked();
    makeBtn.disabled = Boolean(reason);
    mount(makeStateEl, reason);
  }

  async function startMake() {
    if (blocker()) return;
    makeError.replaceChildren();
    try {
      const job = await api.post(`/api/drafts/${seg(id)}/make`, {
        engine: session.engine,
        voice: session.voice,
        publish: session.publish,
      });
      if (!ctx.isActive()) return;
      detail.activeJobId = job.id;
      toast("Produksi video dimulai.", "info", { label: "Lihat proses", href: `#/proses/${encodeURIComponent(job.id)}` });
      track(job);
      renderMakeState();
    } catch (error) {
      if (ctx.isActive()) mount(makeError, errorBox(error));
    }
  }

  // ---------- log job ----------
  const track = async (jobSummary) => {
    if (state.trackedJobId === jobSummary.id) return;
    state.trackedJobId = jobSummary.id;
    state.trackedKind = jobSummary.kind ?? null;
    state.jobLog = logView({ empty: "Menunggu log…" });
    const head = h("div", { class: "card-head" });
    const outcome = h("div");
    const section = h("section", { class: "card" }, head, outcome, state.jobLog.el);
    state.renderJobHead = (job) => {
      if (job.kind && job.kind !== state.trackedKind) {
        state.trackedKind = job.kind;
        renderMakeState();
      }
      const isMake = state.trackedKind === "make";
      const heading = isMake ? "Proses pembuatan video" : (JOB_KIND_LABEL[state.trackedKind] ?? "Proses berjalan");
      section.setAttribute("aria-label", `Log ${heading.toLowerCase()}`);
      mount(
        head,
        h("h2", { text: heading }),
        jobStateBadge(job.state),
        h("a", { class: "small", href: `#/proses/${encodeURIComponent(job.id)}`, text: "Buka halaman proses" }),
      );
      mount(
        outcome,
        job.state === "failed" &&
          callout(
            "err",
            isMake ? "Video gagal dibuat" : "Proses gagal",
            h("p", { class: "pre", text: job.error ?? "Tanpa keterangan." }),
            isMake && h("p", { text: "Naskah dan take narasinya masih aman. Betulkan bila perlu, lalu coba buat video lagi." }),
          ),
        job.state === "canceled" &&
          callout("info", isMake ? "Pembuatan video dibatalkan" : "Proses dibatalkan", isMake && h("p", { text: "Naskahnya masih aman dan bisa dibuat jadi video lagi." })),
        job.state === "interrupted" &&
          callout(
            "warn",
            isMake ? "Pembuatan video terputus" : "Proses terputus",
            h("p", { text: job.error ?? "" }),
            isMake && h("p", { text: "Naskah dan take narasinya masih aman. Buat videonya lagi dari sini." }),
          ),
      );
    };
    state.renderJobHead(jobSummary);
    mount(jobEl, section);
    try {
      const job = await api.get(`/api/jobs/${seg(jobSummary.id)}`);
      if (!ctx.isActive() || state.trackedJobId !== job.id) return;
      for (const entry of job.logs) state.jobLog.add(entry);
      onTrackedJob(job);
    } catch {
      // Log awal gagal dimuat; baris baru tetap masuk lewat SSE.
    }
  };

  const onTrackedJob = (job) => {
    state.renderJobHead?.(job);
    if (job.state === "running") return;
    const result = job.result && typeof job.result === "object" ? job.result : null;
    const videoId = result?.videoId ?? job.videoId;
    if (job.state === "done" && videoId) {
      sessions.delete(id);
      ctx.navigate(`#/video/${encodeURIComponent(videoId)}`);
      return;
    }
    if (detail.activeJobId === job.id) {
      detail.activeJobId = null;
      renderMakeState();
    }
    reload();
  };

  ctx.on("log", ({ jobId, entry }) => {
    if (jobId === state.trackedJobId) state.jobLog?.add(entry);
  });
  ctx.on("job", (job) => {
    if (job.id === state.trackedJobId) onTrackedJob(job);
    else if (job.draftId === id && job.state === "running") {
      detail.activeJobId = job.id;
      track(job);
      renderMakeState();
    }
  });

  // ---------- refresh ----------
  const refreshAll = () => {
    titleEl.textContent = detail.script.title;
    ctx.setTitle(`Buat video: ${detail.script.title}`);
    mount(stepperEl, productionStepper(id, "video", { naskah: !detail.check.errors.length, suara: narration.ready }));
    renderTake();
    renderMakeState();
  };

  const reload = async () => {
    let fresh;
    let freshNarration;
    try {
      [fresh, freshNarration] = await Promise.all([api.get(`/api/drafts/${seg(id)}`), api.get(`/api/drafts/${seg(id)}/narration`)]);
    } catch (error) {
      if (ctx.isActive() && error.status === 404) {
        sessions.delete(id);
        await showGone(root, ctx, id, error);
      }
      return;
    }
    if (!ctx.isActive()) return;
    detail = fresh;
    narration = freshNarration;
    refreshAll();
    if (detail.activeJobId && detail.activeJobId !== state.trackedJobId) {
      track(ctx.jobs.get(detail.activeJobId) ?? { id: detail.activeJobId, title: "Proses berjalan", state: "running" });
    }
  };
  const reloadSoon = debounce(reload, 250);
  ctx.on("drafts", reloadSoon);
  ctx.on("resync", reloadSoon);

  renderPublishWarn();
  refreshAll();
  if (detail.activeJobId) {
    track(ctx.jobs.get(detail.activeJobId) ?? { id: detail.activeJobId, title: "Proses berjalan", state: "running" });
  }
}

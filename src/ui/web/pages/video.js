/** Halaman `#/video/<id>` — player, metadata, editor caption & judul YouTube, panel posting, aksi, log live. */
import { api, seg } from "../api.js";
import {
  asyncButton,
  badge,
  callout,
  CONFIDENCE_LABEL,
  confirmDialog,
  copyText,
  countChars,
  countHashtags,
  emptyState,
  ENGINE_LABEL,
  errorBox,
  extLink,
  field,
  formatBytes,
  formatDateTime,
  formatDuration,
  h,
  icon,
  jobStateBadge,
  logView,
  mount,
  PLATFORM_LABEL,
  PLATFORMS,
  relativeTime,
  spinner,
  toast,
  uid,
} from "../ui.js";

const CAPTION_MAX = 2200;
const HASHTAG_MAX = 30;
const TITLE_MAX = 100;
const DIRECTION_MAX = 2000;

const isDone = (post) => post?.state === "posted" || post?.state === "inbox";

export async function render(root, ctx) {
  const id = ctx.params[0];
  ctx.setTitle("Detail video");
  mount(root, spinner("Memuat video…"));

  let detail;
  let connections = [];
  try {
    [detail, connections] = await Promise.all([
      api.get(`/api/videos/${seg(id)}`),
      api.get("/api/connections").catch(() => []),
    ]);
  } catch (error) {
    if (!ctx.isActive()) return;
    if (error.status === 404) {
      mount(
        root,
        backLink(),
        emptyState(
          "Video tidak ditemukan",
          "Mungkin foldernya sudah dihapus atau dipindah.",
          h("a", { class: "btn", href: "#/" }, "Kembali ke daftar video"),
        ),
      );
    } else {
      mount(root, backLink(), errorBox(error, () => render(root, ctx)));
    }
    return;
  }
  if (!ctx.isActive()) return;

  const state = {
    selected: new Set(
      PLATFORMS.filter(
        (p) =>
          ctx.meta.defaults.publishPlatforms.includes(p) &&
          connections.find((c) => c.platform === p)?.connected &&
          !isDone(detail.posts[p]),
      ),
    ),
    trackedJobId: null,
    jobLog: null,
    jobHead: null,
  };

  // ---------- kerangka ----------
  const titleEl = h("h1", { tabindex: "-1" });
  const mediaEl = h("div", { class: "detail-media" });
  const infoEl = h("section", { class: "card", "aria-label": "Info video" });
  const reviewEl = h("div");
  const captionEl = h("section", { class: "card", "aria-labelledby": "cap-h" });
  const ytTitleEl = h("section", { class: "card", "aria-labelledby": "ytt-h" });
  const publishEl = h("section", { class: "card", "aria-labelledby": "pub-h" });
  const actionsEl = h("section", { class: "card", "aria-labelledby": "act-h" });
  const tuningEl = h("section", { class: "card", "aria-labelledby": "tune-h" });
  const sourcesEl = h("section", { class: "card", "aria-labelledby": "src-h" });
  const jobEl = h("div");

  mount(
    root,
    backLink(),
    h("div", { class: "page-head" }, titleEl),
    h(
      "div",
      { class: "detail-grid" },
      mediaEl,
      h("div", { class: "detail-side" }, infoEl, reviewEl, jobEl, publishEl, captionEl, ytTitleEl, actionsEl, tuningEl, sourcesEl),
    ),
  );

  // ---------- player ----------
  let shownVideoUrl;
  const renderMedia = () => {
    if (shownVideoUrl === detail.videoUrl) return;
    shownVideoUrl = detail.videoUrl;
    if (!detail.videoUrl) {
      mount(mediaEl, h("div", { class: "player player-missing" }, icon("video", 32), h("p", { text: "File video tidak ditemukan." })));
      return;
    }
    mount(
      mediaEl,
      h("video", {
        class: "player",
        src: detail.videoUrl,
        poster: detail.coverUrl,
        controls: true,
        preload: "metadata",
        playsinline: true,
        "aria-label": `Video: ${detail.title}`,
      }),
    );
  };

  // ---------- info ----------
  const renderInfo = () => {
    titleEl.textContent = detail.title;
    ctx.setTitle(detail.title);
    const rows = [
      ["Durasi", formatDuration(detail.durationSec)],
      ["Tema", detail.theme || "–"],
      ["Topik", detail.topic || "–"],
      ["Fakta", `Keyakinan ${CONFIDENCE_LABEL[detail.confidence] ?? detail.confidence}`],
      ["Engine", ENGINE_LABEL[detail.engine] ?? detail.engine],
      ["Jenis", detail.kind === "brand" ? `Brand · ${detail.brand ?? "–"}` : "Video biasa"],
      ["Sumber", detail.source === "autopilot" ? "Autopilot" : "Manual"],
      ["Suara", detail.voice ? "Voiceover" : "Tanpa voiceover"],
      ["Dibuat", formatDateTime(detail.createdAt)],
      ["Ukuran", detail.sizeBytes ? formatBytes(detail.sizeBytes) : "–"],
    ];
    mount(
      infoEl,
      h(
        "div",
        { class: "info-tags" },
        detail.status === "needs_review" ? badge("Perlu review", "warn") : badge("Siap posting", "ok"),
        badge(detail.engine === "agent" ? "3D" : "Template", detail.engine === "agent" ? "accent" : "neutral"),
        detail.kind === "brand" && badge(detail.brand ?? "Brand", "brand"),
      ),
      h("dl", { class: "meta-list" }, rows.map(([k, v]) => [h("dt", { text: k }), h("dd", { text: v })])),
      detail.idea && h("p", { class: "muted small" }, h("strong", { text: "Ide awal: " }), detail.idea),
      detail.inspirationUrl && h("p", { class: "muted small" }, h("strong", { text: "Video referensi: " }), extLink(detail.inspirationUrl, detail.inspirationUrl)),
    );
  };

  const renderReview = () => {
    const parts = [];
    if (detail.status === "needs_review" || detail.reviewReasons.length) {
      parts.push(
        callout(
          "warn",
          "Perlu dicek dulu sebelum posting",
          detail.reviewReasons.length
            ? h("ul", null, detail.reviewReasons.map((reason) => h("li", { text: reason })))
            : h("p", { text: "Video ditandai perlu review." }),
        ),
      );
    }
    if (detail.engineNote) parts.push(callout("warn", "Catatan engine", h("p", { class: "pre", text: detail.engineNote })));
    mount(reviewEl, parts);
  };

  // ---------- caption ----------
  const captionId = uid("caption");
  const captionArea = h("textarea", { id: captionId, class: "input textarea mono-ish", rows: "10", spellcheck: "true" });
  captionArea.value = detail.caption;
  const captionCounter = h("p", { class: "counter", id: `${captionId}-count`, "aria-live": "polite" });
  captionArea.setAttribute("aria-describedby", captionCounter.id);
  const captionDirtyEl = h("span", { class: "dirty", text: "Belum disimpan", hidden: true });
  // Textarea selalu memakai \n; caption.txt di Windows bisa saja \r\n.
  const captionDirty = () => captionArea.value !== detail.caption.replace(/\r\n?/g, "\n");
  const saveCaption = async () => {
    try {
      detail = await api.put(`/api/videos/${seg(id)}/caption`, { caption: captionArea.value });
      toast("Caption tersimpan.", "ok");
      refreshAll();
      return true;
    } catch (error) {
      toast(error.message, "err");
      return false;
    }
  };
  const captionSave = asyncButton([icon("check"), "Simpan"], saveCaption, { class: "btn btn-primary btn-sm" });
  const captionRevert = h("button", {
    type: "button",
    class: "btn btn-sm",
    text: "Batalkan perubahan",
    onclick: () => {
      captionArea.value = detail.caption;
      updateCaption();
    },
  });
  const updateCaption = () => {
    const chars = countChars(captionArea.value);
    const tags = countHashtags(captionArea.value);
    mount(
      captionCounter,
      h("span", { class: chars > CAPTION_MAX ? "over" : "", text: `${chars.toLocaleString("id-ID")}/${CAPTION_MAX} karakter` }),
      " · ",
      h("span", { class: tags > HASHTAG_MAX ? "over" : "", text: `${tags}/${HASHTAG_MAX} hashtag` }),
      (chars > CAPTION_MAX || tags > HASHTAG_MAX) && " — Instagram akan menolak caption ini",
    );
    const dirty = captionDirty();
    captionSave.disabled = !dirty;
    captionRevert.hidden = !dirty;
    captionDirtyEl.hidden = !dirty;
  };
  captionArea.addEventListener("input", updateCaption);
  mount(
    captionEl,
    h("div", { class: "card-head" }, h("h2", { id: "cap-h", text: "Caption" }), captionDirtyEl),
    h("p", { class: "hint" }, "Dipakai untuk Instagram dan deskripsi YouTube. Untuk TikTok, salin lalu tempel di aplikasi."),
    h("label", { for: captionId, class: "sr-only", text: "Caption" }),
    captionArea,
    captionCounter,
    h(
      "div",
      { class: "row" },
      captionSave,
      captionRevert,
      h("button", { type: "button", class: "btn btn-sm", onclick: () => copyText(captionArea.value) }, icon("copy", 14), "Salin"),
    ),
  );

  // ---------- judul YouTube ----------
  const ytId = uid("yttitle");
  const ytInput = h("input", { id: ytId, class: "input", type: "text", maxlength: String(TITLE_MAX), autocomplete: "off" });
  ytInput.value = detail.youtubeTitle;
  const ytCounter = h("span", { class: "counter" });
  const ytHint = h("p", { class: "hint", id: `${ytId}-hint` });
  ytInput.setAttribute("aria-describedby", ytHint.id);
  const saveTitle = async (title) => {
    try {
      detail = await api.put(`/api/videos/${seg(id)}/title`, { title });
      ytInput.value = detail.youtubeTitle;
      toast(title ? "Judul YouTube tersimpan." : "Judul YouTube kembali ke default.", "ok");
      refreshAll();
    } catch (error) {
      toast(error.message, "err");
    }
  };
  const ytSave = asyncButton([icon("check"), "Simpan"], () => saveTitle(ytInput.value.trim()), {
    class: "btn btn-primary btn-sm",
  });
  const ytReset = asyncButton("Pakai judul default", () => saveTitle(""), { class: "btn btn-sm" });
  const updateYt = () => {
    const length = countChars(ytInput.value);
    ytCounter.textContent = `${length}/${TITLE_MAX}`;
    ytCounter.classList.toggle("over", length > TITLE_MAX);
    ytSave.disabled = !ytInput.value.trim() || ytInput.value.trim() === detail.youtubeTitle;
    ytReset.hidden = !detail.youtubeTitleCustom;
    ytHint.textContent = detail.youtubeTitleCustom
      ? `Judul custom. Default-nya: “${detail.title}”.`
      : "Saat ini memakai judul video (default). Maksimal 100 karakter.";
  };
  ytInput.addEventListener("input", updateYt);
  mount(
    ytTitleEl,
    h("div", { class: "card-head" }, h("h2", { id: "ytt-h", text: "Judul YouTube" }), ytCounter),
    h("label", { for: ytId, class: "sr-only", text: "Judul YouTube" }),
    ytInput,
    ytHint,
    h("div", { class: "row" }, ytSave, ytReset),
  );

  // ---------- posting ----------
  const publish = async (platforms) => {
    if (detail.status === "needs_review") {
      const ok = await confirmDialog({
        title: "Video ini ditandai perlu review",
        body: [
          h("p", { text: "Alasannya:" }),
          detail.reviewReasons.length
            ? h("ul", null, detail.reviewReasons.map((r) => h("li", { text: r })))
            : h("p", { class: "muted", text: "(tidak ada alasan tercatat)" }),
          h("p", { text: "Yakin sudah kamu tonton dan tetap mau diposting?" }),
        ],
        confirmText: "Tetap posting",
      });
      if (!ok) return;
    }
    if (captionDirty()) {
      const ok = await confirmDialog({
        title: "Caption belum disimpan",
        body: h("p", { text: "Perubahan caption harus disimpan dulu supaya yang diposting versi terbaru." }),
        confirmText: "Simpan & posting",
      });
      if (!ok || !(await saveCaption())) return;
    }
    try {
      const job = await api.post(`/api/videos/${seg(id)}/publish`, { platforms });
      detail.activeJobId = job.id;
      toast(`Posting ke ${platforms.map((p) => PLATFORM_LABEL[p]).join(", ")} dimulai.`, "info", {
        label: "Lihat proses",
        href: `#/proses/${encodeURIComponent(job.id)}`,
      });
      track(job);
      renderPublish();
      renderActions();
      renderTuning();
    } catch (error) {
      toast(error.message, "err");
    }
  };

  const renderPublish = () => {
    for (const p of [...state.selected]) {
      const conn = connections.find((c) => c.platform === p);
      if (!conn?.connected || isDone(detail.posts[p])) state.selected.delete(p);
    }
    const busy = Boolean(detail.activeJobId);
    const count = state.selected.size;
    const publishBtn = asyncButton([icon("send"), `Posting ke ${count} platform`], () => publish([...state.selected]), {
      class: "btn btn-primary",
    });
    publishBtn.disabled = count === 0 || busy || !detail.videoUrl;

    mount(
      publishEl,
      h("div", { class: "card-head" }, h("h2", { id: "pub-h", text: "Posting" })),
      h(
        "ul",
        { class: "publish-list" },
        PLATFORMS.map((platform) => publishRow(platform)),
      ),
      h(
        "div",
        { class: "row publish-foot" },
        publishBtn,
        busy && h("span", { class: "muted small" }, h("span", { class: "spinner spinner-sm" }), " Ada proses berjalan untuk video ini…"),
        !detail.videoUrl && h("span", { class: "muted small", text: "File video tidak ada, tidak bisa diposting." }),
      ),
    );
  };

  const publishRow = (platform) => {
    const conn = connections.find((c) => c.platform === platform);
    const post = detail.posts[platform];
    const done = isDone(post);
    const checkId = uid(`pub-${platform}`);
    const checkbox = h("input", {
      type: "checkbox",
      id: checkId,
      checked: state.selected.has(platform),
      disabled: !conn?.connected || done || Boolean(detail.activeJobId),
      onchange: (event) => {
        if (event.target.checked) state.selected.add(platform);
        else state.selected.delete(platform);
        renderPublish();
        document.getElementById(checkId)?.focus();
      },
    });

    const connLine = conn?.connected
      ? h(
          "p",
          { class: "small muted" },
          icon("check", 13),
          ` Terhubung${conn.account ? ` sebagai ${conn.account}` : ""}`,
          conn.problems.length > 0 && h("span", { class: "text-warn", text: ` · ${conn.problems[0]}` }),
        )
      : h("p", { class: "small" }, h("a", { href: "#/akun", text: "Belum terhubung — hubungkan di halaman Akun" }));

    let postBlock;
    if (post?.state === "posted") {
      postBlock = h(
        "div",
        { class: "post-state" },
        badge("Sudah diposting", "ok"),
        h("span", { class: "small muted", title: formatDateTime(post.at), text: ` ${relativeTime(post.at)} ` }),
        post.url && extLink(post.url, "Buka postingan", { class: "small" }),
        post.note && h("p", { class: "small muted pre", text: post.note }),
      );
    } else if (post?.state === "inbox") {
      postBlock = h(
        "div",
        { class: "post-state" },
        badge("Draft di inbox TikTok", "warn"),
        h("span", { class: "small muted", title: formatDateTime(post.at), text: ` ${relativeTime(post.at)}` }),
        post.note && h("p", { class: "small muted pre", text: post.note }),
        h(
          "div",
          { class: "row" },
          h("button", { type: "button", class: "btn btn-sm", onclick: () => copyText(captionArea.value) }, icon("copy", 14), "Salin caption"),
          asyncButton(
            [icon("refresh", 14), "Cek status"],
            async () => {
              try {
                detail = await api.post(`/api/videos/${seg(id)}/tiktok-status`, {});
                const fresh = detail.posts.tiktok;
                toast(
                  fresh?.state === "posted"
                    ? "TikTok: video sudah diposting."
                    : fresh?.state === "failed"
                      ? `TikTok: gagal — ${fresh.error ?? "tanpa keterangan"}`
                      : "TikTok: draft masih menunggu di inbox.",
                  fresh?.state === "failed" ? "err" : "info",
                );
                refreshAll();
              } catch (error) {
                toast(error.message, "err");
              }
            },
            { class: "btn btn-sm" },
          ),
        ),
      );
    } else if (post?.state === "failed") {
      const retry = asyncButton([icon("refresh", 14), "Coba lagi"], () => publish([platform]), { class: "btn btn-sm" });
      retry.disabled = !conn?.connected || Boolean(detail.activeJobId) || !detail.videoUrl;
      postBlock = h(
        "div",
        { class: "post-state" },
        badge("Gagal", "err"),
        h("span", { class: "small muted", title: formatDateTime(post.at), text: ` ${relativeTime(post.at)}` }),
        post.error && h("p", { class: "small text-err pre", text: post.error }),
        post.note && h("p", { class: "small muted pre", text: post.note }),
        retry,
      );
    } else {
      postBlock = h("p", { class: "small muted", text: "Belum diposting." });
    }

    return h(
      "li",
      { class: ["publish-row", done && "is-done"] },
      h("div", { class: "publish-check" }, checkbox),
      h(
        "div",
        { class: "publish-body" },
        h("label", { for: checkId, class: "publish-name" }, h("span", { class: `pdot pdot-${platform}`, "aria-hidden": "true" }), PLATFORM_LABEL[platform]),
        connLine,
        postBlock,
        platform === "tiktok" &&
          !done &&
          h(
            "p",
            { class: "small note" },
            "Catatan: video masuk sebagai ",
            h("strong", { text: "draft di inbox TikTok" }),
            ". Caption tidak ikut terkirim — salin lalu tempel sendiri di aplikasi sebelum posting.",
          ),
      ),
    );
  };

  // ---------- aksi ----------
  const startJob = async (path, body, message) => {
    try {
      const job = await api.post(`/api/videos/${seg(id)}/${path}`, body);
      detail.activeJobId = job.id;
      toast(message, "info", { label: "Lihat proses", href: `#/proses/${encodeURIComponent(job.id)}` });
      track(job);
      renderPublish();
      renderActions();
      renderTuning();
      return true;
    } catch (error) {
      toast(error.message, "err");
      return false;
    }
  };

  const renderActions = () => {
    const busy = Boolean(detail.activeJobId);
    const rerender = (engine) =>
      asyncButton(
        [icon("refresh", 14), engine === "agent" ? "Render ulang — animasi 3D" : "Render ulang — template"],
        async () => {
          const ok = await confirmDialog({
            title: engine === "agent" ? "Render ulang dengan animasi 3D?" : "Render ulang dengan template?",
            body: [
              h("p", { text: "File video.mp4 yang sekarang akan diganti hasil render baru." }),
              engine === "agent"
                ? h("p", { text: "Animasi 3D custom bisa makan waktu lama (±40–70 menit kalau animasinya dibuat ulang) dan memakai kuota Claude." })
                : h("p", { text: "Template cepat biasanya selesai dalam beberapa menit." }),
            ],
            confirmText: "Render ulang",
          });
          if (ok) await startJob("rerender", { engine }, "Render ulang dimulai.");
        },
        { class: "btn btn-sm", disabled: busy || !detail.canRerender },
      );
    const revoice = asyncButton(
      [icon("mic", 14), "Bacakan ulang"],
      async () => {
        const ok = await confirmDialog({
          title: "Bacakan ulang narasi?",
          body: h("p", { text: `Narasi dibuat ulang dengan suara sekarang (${ctx.meta.voiceLabel}), lalu video dirender ulang.` }),
          confirmText: "Bacakan ulang",
        });
        if (ok) await startJob("revoice", {}, "Bacakan ulang dimulai.");
      },
      { class: "btn btn-sm", disabled: busy || !detail.canRerender },
    );
    const openFolder = asyncButton(
      [icon("folder", 14), "Buka folder"],
      async () => {
        try {
          await api.post(`/api/videos/${seg(id)}/open-folder`, {});
          toast("Folder dibuka di Explorer.", "ok");
        } catch (error) {
          toast(error.message, "err");
        }
      },
      { class: "btn btn-sm" },
    );
    mount(
      actionsEl,
      h("div", { class: "card-head" }, h("h2", { id: "act-h", text: "Aksi" })),
      h("div", { class: "row wrap" }, rerender("template"), rerender("agent"), revoice, openFolder),
      !detail.canRerender && h("p", { class: "hint", text: "Render ulang tidak tersedia: props.json video ini tidak bisa dipakai." }),
      h("p", { class: "hint" }, `Suara sekarang: ${ctx.meta.voiceLabel}. `, detail.hasVisual ? "Video ini punya animasi 3D custom." : ""),
      h("p", { class: "hint mono", text: detail.folder }),
    );
  };

  // ---------- tuning video ----------
  // Kerangka dibuat sekali supaya isi & fokus textarea tidak hilang saat halaman di-refresh oleh event job.
  const tuningArea = h("textarea", {
    class: "input textarea",
    rows: "4",
    maxlength: String(DIRECTION_MAX),
    spellcheck: "true",
    placeholder: "mis. babak 2 kapalnya lebih besar dan ombaknya lebih dramatis; karakter lebih ekspresif waktu kehabisan bensin",
  });
  const tuningCounter = h("p", { class: "counter", "aria-live": "polite" });
  const tuningHistoryEl = h("div");
  const tuningNoteEl = h("p", { class: "hint" });
  const tuningBtn = asyncButton(
    [icon("refresh", 14), "Render ulang dengan arahan"],
    async () => {
      const direction = tuningArea.value.trim();
      if (!direction) return;
      const ok = await confirmDialog({
        title: "Tuning video dengan arahan ini?",
        body: [
          h("p", { class: "pre", text: direction }),
          h("p", {
            text: detail.hasVisual
              ? "Claude merevisi animasi 3D yang sudah ada sesuai arahan (bagian lain dipertahankan), lalu video dirender ulang."
              : "Video ini belum punya animasi 3D: animasinya dibuat dari awal dengan arahan ini, lalu video dirender ulang.",
          }),
          h("p", { text: "Bisa makan waktu lama dan memakai kuota Claude. Kalau gagal, video & animasi lama tetap dipakai." }),
        ],
        confirmText: "Render ulang",
      });
      if (!ok) return;
      if (await startJob("rerender", { engine: "agent", direction }, "Tuning video dimulai.")) {
        tuningArea.value = "";
        updateTuning();
      }
    },
    { class: "btn btn-primary btn-sm" },
  );
  const updateTuning = () => {
    const length = countChars(tuningArea.value);
    tuningCounter.textContent = `${length.toLocaleString("id-ID")}/${DIRECTION_MAX} karakter`;
    tuningCounter.classList.toggle("over", length > DIRECTION_MAX);
    const busy = Boolean(detail.activeJobId);
    tuningArea.disabled = busy || !detail.canRerender;
    tuningBtn.disabled = busy || !detail.canRerender || !tuningArea.value.trim() || length > DIRECTION_MAX;
    tuningNoteEl.textContent = !detail.canRerender
      ? "Tuning tidak tersedia: props.json video ini tidak bisa dipakai."
      : busy
        ? "Ada proses berjalan untuk video ini; tunggu selesai dulu."
        : "Hanya untuk animasi 3D (engine agent). Arahan yang berhasil diterapkan disimpan dan tetap berlaku di tuning berikutnya.";
  };
  tuningArea.addEventListener("input", updateTuning);
  mount(
    tuningEl,
    h("div", { class: "card-head" }, h("h2", { id: "tune-h", text: "Tuning video" })),
    field("Arahan visual", tuningArea, "Tulis bagian mana yang diubah dan bagaimana; yang tidak disebut dibiarkan seperti sekarang."),
    tuningCounter,
    tuningHistoryEl,
    h("div", { class: "row" }, tuningBtn),
    tuningNoteEl,
  );
  const renderTuning = () => {
    const directions = detail.directions ?? [];
    mount(
      tuningHistoryEl,
      directions.length > 0 && [
        h("p", { class: "small", text: "Arahan sebelumnya (tetap berlaku):" }),
        h(
          "ol",
          { class: "source-list" },
          directions.map((item) =>
            h("li", { class: "small" }, h("span", { class: "muted", title: formatDateTime(item.at), text: `${relativeTime(item.at)} · ` }), item.text),
          ),
        ),
      ],
    );
    updateTuning();
  };

  // ---------- sumber ----------
  const renderSources = () => {
    mount(
      sourcesEl,
      h("div", { class: "card-head" }, h("h2", { id: "src-h", text: "Sumber & cek fakta" })),
      detail.sources.length
        ? h("ul", { class: "source-list" }, detail.sources.map((s) => h("li", null, extLink(s.url, s.title || s.url))))
        : h("p", { class: "muted", text: "Tidak ada sumber yang tercatat." }),
      detail.factCheckNote && h("p", { class: "small pre" }, h("strong", { text: "Catatan cek fakta: " }), detail.factCheckNote),
    );
  };

  // ---------- log job ----------
  const track = async (jobSummary) => {
    if (state.trackedJobId === jobSummary.id) return;
    state.trackedJobId = jobSummary.id;
    state.jobLog = logView({ empty: "Menunggu log…" });
    state.jobHead = h("div", { class: "card-head" });
    const renderHead = (job) =>
      mount(
        state.jobHead,
        h("h2", { text: "Proses" }),
        jobStateBadge(job.state),
        h("a", { class: "small", href: `#/proses/${encodeURIComponent(job.id)}`, text: "Buka halaman proses" }),
      );
    renderHead(jobSummary);
    state.renderJobHead = renderHead;
    mount(
      jobEl,
      h("section", { class: "card", "aria-label": "Log proses video ini" }, state.jobHead, h("p", { class: "small muted", text: jobSummary.title }), state.jobLog.el),
    );
    try {
      const job = await api.get(`/api/jobs/${seg(jobSummary.id)}`);
      if (state.trackedJobId !== job.id) return;
      for (const entry of job.logs) state.jobLog.add(entry);
      renderHead(job);
    } catch {
      // Log awal gagal dimuat; baris baru tetap masuk lewat SSE.
    }
  };

  ctx.on("log", ({ jobId, entry }) => {
    if (jobId === state.trackedJobId) state.jobLog?.add(entry);
  });
  ctx.on("job", (job) => {
    if (job.id === state.trackedJobId) {
      state.renderJobHead?.(job);
      if (job.state !== "running") reload();
    } else if (job.videoId === id && job.state === "running") {
      detail.activeJobId = job.id;
      track(job);
      renderPublish();
      renderActions();
      renderTuning();
    }
  });

  // ---------- refresh ----------
  function refreshAll() {
    renderMedia();
    renderInfo();
    renderReview();
    updateCaption();
    updateYt();
    renderPublish();
    renderActions();
    renderTuning();
    renderSources();
  }

  const reload = async () => {
    try {
      const [fresh, conns] = await Promise.all([
        api.get(`/api/videos/${seg(id)}`),
        api.get("/api/connections").catch(() => connections),
      ]);
      if (!ctx.isActive()) return;
      // Draft yang belum disimpan dibiarkan; yang bersih ikut versi server terbaru.
      if (!captionDirty()) captionArea.value = fresh.caption;
      if (ytInput.value === detail.youtubeTitle) ytInput.value = fresh.youtubeTitle;
      detail = fresh;
      connections = conns;
      refreshAll();
    } catch (error) {
      if (error.status === 404) toast("Video ini sudah tidak ada.", "err");
    }
  };

  ctx.on("videos", reload);
  ctx.on("connections", reload);
  ctx.on("resync", reload);

  refreshAll();
  if (detail.activeJobId) {
    const summary = ctx.jobs.get(detail.activeJobId) ?? { id: detail.activeJobId, title: "Proses berjalan", state: "running" };
    track(summary);
  }
}

function backLink() {
  return h("a", { class: "back-link", href: "#/" }, "← Semua video");
}

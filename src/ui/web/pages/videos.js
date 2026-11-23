/** Halaman `#/` — pustaka video: filter, pencarian, grid kartu cover 9:16. */
import { api } from "../api.js";
import {
  badge,
  debounce,
  emptyState,
  errorBox,
  formatDuration,
  h,
  icon,
  mount,
  pageHeader,
  platformBadge,
  PLATFORMS,
  relativeTime,
  spinner,
} from "../ui.js";

const isDone = (post) => post?.state === "posted" || post?.state === "inbox";

const FILTERS = [
  { key: "all", label: "Semua", test: () => true },
  {
    key: "ready",
    label: "Siap posting",
    test: (video, targets) =>
      video.status === "rendered" && Boolean(video.videoUrl) && targets.some((p) => !isDone(video.posts[p])),
  },
  { key: "review", label: "Perlu review", test: (video) => video.status === "needs_review" },
  {
    key: "posted",
    label: "Sudah diposting",
    test: (video) => Object.values(video.posts).some((post) => post?.state === "posted"),
  },
  { key: "tiktok", label: "Draft TikTok", test: (video) => video.posts.tiktok?.state === "inbox" },
];

// Bertahan selama tab terbuka supaya filter tidak reset saat bolak-balik ke detail.
const view = { filter: "all", search: "" };

export async function render(root, ctx) {
  ctx.setTitle("Video");
  const targets = ctx.meta.defaults.publishPlatforms.length ? ctx.meta.defaults.publishPlatforms : PLATFORMS;
  let videos = null;

  const subtitle = h("p", { class: "muted" });
  const chips = h("div", { class: "chips", role: "group", "aria-label": "Filter video" });
  const searchInput = h("input", {
    type: "search",
    id: "video-search",
    class: "input",
    placeholder: "Cari judul, topik, brand…",
    value: view.search,
    autocomplete: "off",
  });
  const grid = h("div", { class: "video-grid-wrap" }, spinner("Memuat video…"));

  const head = pageHeader(
    "Video",
    null,
    h("a", { class: "btn btn-primary", href: "#/buat" }, icon("plus"), "Buat video"),
  );
  head.querySelector("h1").after(subtitle);

  mount(
    root,
    head,
    h(
      "div",
      { class: "toolbar" },
      chips,
      h(
        "div",
        { class: "search" },
        h("label", { for: "video-search", class: "sr-only", text: "Cari video" }),
        icon("search"),
        searchInput,
      ),
    ),
    grid,
  );

  const matches = (video) => {
    const filter = FILTERS.find((f) => f.key === view.filter) ?? FILTERS[0];
    if (!filter.test(video, targets)) return false;
    const q = view.search.trim().toLocaleLowerCase("id");
    if (!q) return true;
    return [video.title, video.topic, video.idea, video.brand ?? "", video.id].some((text) =>
      text.toLocaleLowerCase("id").includes(q),
    );
  };

  const renderChips = () => {
    mount(
      chips,
      FILTERS.map((filter) => {
        const count = videos ? videos.filter((v) => filter.test(v, targets)).length : null;
        return h(
          "button",
          {
            type: "button",
            class: "chip",
            "aria-pressed": String(view.filter === filter.key),
            onclick: () => {
              view.filter = filter.key;
              renderChips();
              renderGrid();
            },
          },
          filter.label,
          count !== null && h("span", { class: "chip-count", text: String(count) }),
        );
      }),
    );
  };

  const renderGrid = () => {
    if (!videos) return;
    subtitle.textContent = videos.length ? `${videos.length} video tersimpan` : "";
    if (!videos.length) {
      mount(
        grid,
        emptyState(
          "Belum ada video",
          "Mulai dari ide pertamamu — Claude yang menulis naskah, suara, dan animasinya.",
          h("a", { class: "btn btn-primary", href: "#/buat" }, icon("plus"), "Buat video pertama"),
        ),
      );
      return;
    }
    const shown = videos.filter(matches);
    if (!shown.length) {
      mount(
        grid,
        emptyState(
          "Tidak ada video yang cocok",
          "Coba filter lain atau ubah kata pencarian.",
          h(
            "button",
            {
              type: "button",
              class: "btn",
              onclick: () => {
                view.filter = "all";
                view.search = "";
                searchInput.value = "";
                renderChips();
                renderGrid();
              },
            },
            "Tampilkan semua",
          ),
        ),
      );
      return;
    }
    mount(grid, h("ul", { class: "video-grid", "aria-label": "Daftar video" }, shown.map(card)));
  };

  const load = async () => {
    try {
      videos = await api.get("/api/videos");
      if (!ctx.isActive()) return;
      renderChips();
      renderGrid();
    } catch (error) {
      if (ctx.isActive() && !videos) mount(grid, errorBox(error, load));
    }
  };

  searchInput.addEventListener(
    "input",
    debounce(() => {
      view.search = searchInput.value;
      renderGrid();
    }, 120),
  );

  const reload = debounce(load, 250);
  ctx.on("videos", reload);
  ctx.on("resync", reload);
  ctx.on("job", (job) => {
    if (job.state !== "running" || videos?.some((v) => v.id === job.videoId && !v.activeJobId)) reload();
  });

  renderChips();
  await load();
}

function card(video) {
  const href = `#/video/${encodeURIComponent(video.id)}`;
  return h(
    "li",
    { class: "vcard" },
    h(
      "a",
      { class: "vcard-cover", href, tabindex: "-1", "aria-hidden": "true" },
      video.coverUrl
        ? h("img", { src: video.coverUrl, alt: "", loading: "lazy", decoding: "async" })
        : h("span", { class: "vcard-nocover" }, icon("video", 28)),
      h("span", { class: "vcard-duration", text: formatDuration(video.durationSec) }),
      video.activeJobId && h("span", { class: "vcard-busy" }, h("span", { class: "spinner spinner-sm" }), "Diproses"),
    ),
    h(
      "div",
      { class: "vcard-body" },
      h("h2", { class: "vcard-title" }, h("a", { href, text: video.title })),
      h(
        "div",
        { class: "vcard-tags" },
        h("time", { class: "muted", datetime: video.createdAt, text: relativeTime(video.createdAt) }),
        badge(video.engine === "agent" ? "3D" : "Template", video.engine === "agent" ? "accent" : "neutral"),
        video.kind === "brand" && badge(video.brand ?? "Brand", "brand"),
        video.source === "autopilot" && badge("Autopilot", "neutral"),
      ),
      video.status === "needs_review" &&
        h("p", { class: "vcard-review" }, icon("alert", 14), video.reviewReasons[0] ?? "Perlu review sebelum posting"),
      !video.videoUrl && h("p", { class: "vcard-review" }, icon("alert", 14), "File video tidak ditemukan"),
      h(
        "div",
        { class: "pbadges", "aria-label": "Status posting" },
        PLATFORMS.map((platform) => platformBadge(platform, video.posts[platform])),
      ),
    ),
  );
}

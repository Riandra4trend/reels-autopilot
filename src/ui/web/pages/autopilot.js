/** Halaman `#/autopilot` — jalankan sekali, antrean ide (content/ideas.txt), jadwal harian Windows. */
import { api } from "../api.js";
import {
  asyncButton,
  callout,
  errorBox,
  field,
  h,
  icon,
  mount,
  pageHeader,
  PLATFORM_LABEL,
  spinner,
  toast,
  toggle,
  uid,
} from "../ui.js";

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

const ideaCount = (text) =>
  text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#")).length;

export async function render(root, ctx) {
  ctx.setTitle("Autopilot");
  const head = pageHeader("Autopilot", "Bikin (dan posting) video otomatis dari antrean ide atau hasil brainstorm Claude.");
  mount(root, head, spinner());

  let ideas;
  let settings;
  try {
    [ideas, settings] = await Promise.all([api.get("/api/ideas"), api.get("/api/settings")]);
  } catch (error) {
    if (ctx.isActive()) mount(root, head, errorBox(error, () => render(root, ctx)));
    return;
  }
  if (!ctx.isActive()) return;

  mount(root, head, runCard(ctx, settings), ideasCard(ideas), scheduleCard(settings));
}

function runCard(ctx, settings) {
  const engineSelect = h(
    "select",
    { class: "input" },
    h("option", { value: "", text: `Ikut pengaturan (${settings.video.engine === "agent" ? "Animasi 3D custom" : "Template"})` }),
    h("option", { value: "agent", text: "Animasi 3D custom (±40–70 menit)" }),
    h("option", { value: "template", text: "Template cepat (±5–15 menit)" }),
  );
  const publish = toggle(
    "Posting otomatis setelah jadi",
    settings.autopilot.publish,
    {},
    settings.publish.platforms.length
      ? `Ke ${settings.publish.platforms.map((p) => PLATFORM_LABEL[p]).join(", ")}, tanpa review.`
      : "Belum ada platform tujuan — atur di Pengaturan.",
  );
  const run = asyncButton(
    [icon("zap"), "Jalankan sekali sekarang"],
    async () => {
      try {
        const job = await api.post("/api/autopilot", {
          publish: publish.input.checked,
          engine: engineSelect.value || null,
        });
        toast("Autopilot dimulai.", "ok");
        ctx.navigate(`#/proses/${encodeURIComponent(job.id)}`);
      } catch (error) {
        toast(error.message, "err");
      }
    },
    { class: "btn btn-primary" },
  );
  return h(
    "section",
    { class: "card", "aria-labelledby": "ap-run" },
    h("div", { class: "card-head" }, h("h2", { id: "ap-run", text: "Jalankan sekali" })),
    h("p", { class: "hint", text: "Ambil ide teratas dari antrean (atau brainstorm kalau antrean kosong), bikin videonya, lalu posting kalau diaktifkan." }),
    h("div", { class: "grid-2" }, field("Engine", engineSelect), publish.el),
    h("div", { class: "row" }, run),
  );
}

function ideasCard(initial) {
  const id = uid("ideas");
  const area = h("textarea", {
    id,
    class: "input textarea mono",
    rows: "12",
    spellcheck: "false",
    value: initial.text,
  });
  let saved = initial.text;
  const counter = h("p", { class: "hint", id: `${id}-hint` });
  area.setAttribute("aria-describedby", counter.id);
  const save = asyncButton(
    [icon("check", 14), "Simpan antrean"],
    async () => {
      try {
        const result = await api.put("/api/ideas", { text: area.value });
        saved = result.text;
        area.value = result.text;
        toast("Antrean ide tersimpan.", "ok");
      } catch (error) {
        toast(error.message, "err");
      }
      update();
    },
    { class: "btn btn-primary btn-sm" },
  );
  const update = () => {
    counter.textContent = `${ideaCount(area.value)} ide di antrean. Satu ide per baris; baris yang diawali # dianggap komentar.`;
    save.disabled = area.value === saved;
  };
  area.addEventListener("input", update);
  update();
  return h(
    "section",
    { class: "card", "aria-labelledby": "ap-ideas" },
    h("div", { class: "card-head" }, h("h2", { id: "ap-ideas", text: "Antrean ide" })),
    h("label", { for: id, class: "sr-only", text: "Antrean ide" }),
    area,
    counter,
    h("div", { class: "row" }, save),
  );
}

function scheduleCard(settings) {
  let times = [...settings.schedule.times];
  let saved = JSON.stringify(times);
  const list = h("ul", { class: "time-list" });
  const error = h("div");

  const save = asyncButton(
    [icon("check", 14), "Simpan jam"],
    async () => {
      error.replaceChildren();
      const clean = [...new Set(times.map((t) => t.trim()).filter(Boolean))].sort();
      const invalid = clean.filter((t) => !TIME_RE.test(t));
      if (invalid.length) {
        mount(error, callout("err", "Format jam salah", h("p", { text: `Gunakan format JJ:MM (00:00–23:59): ${invalid.join(", ")}` })));
        return;
      }
      try {
        const result = await api.put("/api/settings", { schedule: { times: clean } });
        times = [...result.schedule.times];
        saved = JSON.stringify(times);
        renderList();
        toast("Jam jadwal tersimpan. Klik “Pasang jadwal” supaya Windows ikut memakai jam baru.", "ok");
      } catch (err) {
        mount(error, callout("err", "Gagal menyimpan", h("p", { class: "pre", text: err.message })));
      }
    },
    { class: "btn btn-primary btn-sm" },
  );

  const scheduleJob = (path, message) =>
    asyncButton(
      path === "install" ? [icon("clock", 14), "Pasang jadwal"] : [icon("trash", 14), "Hapus jadwal"],
      async () => {
        if (path === "install" && JSON.stringify(times) !== saved) {
          toast("Simpan jam dulu sebelum memasang jadwal.", "err");
          return;
        }
        try {
          const job = await api.post(`/api/schedule/${path}`, {});
          toast(message, "info", { label: "Lihat proses", href: `#/proses/${encodeURIComponent(job.id)}` });
        } catch (err) {
          toast(err.message, "err");
        }
      },
      { class: path === "install" ? "btn btn-sm" : "btn btn-sm btn-danger-ghost" },
    );

  const renderList = () => {
    mount(
      list,
      times.map((time, index) => {
        const input = h("input", {
          class: "input input-time",
          type: "time",
          value: time,
          "aria-label": `Jam ke-${index + 1}`,
          oninput: (event) => {
            times[index] = event.target.value;
            save.disabled = JSON.stringify(times) === saved;
          },
        });
        return h(
          "li",
          null,
          input,
          h(
            "button",
            {
              type: "button",
              class: "btn btn-icon",
              "aria-label": `Hapus jam ${time || index + 1}`,
              onclick: () => {
                times.splice(index, 1);
                renderList();
              },
            },
            icon("x", 14),
          ),
        );
      }),
      !times.length && h("li", { class: "muted", text: "Belum ada jam. Tambahkan minimal satu." }),
    );
    save.disabled = JSON.stringify(times) === saved;
  };

  const add = h(
    "button",
    {
      type: "button",
      class: "btn btn-sm",
      onclick: () => {
        times.push("12:00");
        renderList();
        list.querySelector("li:last-child input")?.focus();
      },
    },
    icon("plus", 14),
    "Tambah jam",
  );

  renderList();
  return h(
    "section",
    { class: "card", "aria-labelledby": "ap-sched" },
    h("div", { class: "card-head" }, h("h2", { id: "ap-sched", text: "Jadwal harian" })),
    h("p", { class: "hint", text: "Autopilot jalan otomatis di jam-jam ini lewat Windows Task Scheduler (komputer harus menyala)." }),
    list,
    error,
    h("div", { class: "row wrap" }, add, save),
    h("div", { class: "row wrap divider-top" }, scheduleJob("install", "Memasang jadwal di Windows…"), scheduleJob("remove", "Menghapus jadwal dari Windows…")),
  );
}

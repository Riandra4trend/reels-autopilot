/**
 * Halaman `#/naskah/<id>` — tahap 1 (Naskah) dari 3: info video, babak per babak, pemeriksaan naskah, simpan, lalu
 * "Lanjut ke Suara". Editor terkunci selama ada proses untuk naskah ini (rekam narasi, cuplikan, atau pembuatan
 * video) dan log prosesnya tampil di sini; begitu videonya jadi, halaman pindah ke video tersebut.
 */
import { api, seg } from "../api.js";
import {
  asyncButton,
  badge,
  callout,
  CONFIDENCE_LABEL,
  confirmDialog,
  countChars,
  debounce,
  emptyState,
  errorBox,
  extLink,
  field,
  formatDateTime,
  formatDuration,
  formatElapsed,
  h,
  icon,
  JOB_KIND_LABEL,
  jobStateBadge,
  logView,
  mount,
  productionStepper,
  relativeTime,
  spinner,
  toast,
  toggle,
  uid,
} from "../ui.js";

/** Tempo narasi (kata/detik) dan jendela jumlah kata — sama dengan prompts.ts / script.ts. */
const WORDS_PER_SECOND = 2.4;
const MIN_WORDS_RATIO = 0.72;
const MAX_WORDS_RATIO = 1.3;
const MAX_HOOK_WORDS = 22;
const MIN_SCENES = 5;
const MAX_SCENES = 14;
const MAX_SFX = 4;

const CONFIDENCE_TONE = { high: "ok", medium: "warn", low: "err" };
const SCENE_KIND = { number: "Angka", brand: "Brand" };

const LANGUAGE_NAMES = new Intl.DisplayNames(["id"], { type: "language" });
/** "en" → "Inggris"; kode yang tidak dikenal ditampilkan apa adanya. */
function languageName(code) {
  try {
    return LANGUAGE_NAMES.of(code) ?? code;
  } catch {
    return code;
  }
}

/**
 * Editan yang belum disimpan per naskah. Bertahan selama tab terbuka supaya pindah halaman lalu kembali tidak
 * menghapus ketikan. `work` hanya disimpan kalau ada perubahan; kalau bersih, kunjungan berikutnya mulai dari versi
 * server terbaru.
 */
const sessions = new Map();

/** Teks per jenis proses yang bisa mengunci naskah. */
const JOB_COPY = {
  make: {
    heading: "Proses pembuatan video",
    lock: "Naskah ini sedang dibuat jadi video. Editor bisa dipakai lagi kalau prosesnya gagal atau dibatalkan.",
    failed: "Video gagal dibuat",
    canceled: "Pembuatan video dibatalkan",
    after: "Naskahnya masih aman. Betulkan bila perlu, lalu buat videonya lagi di tahap Video.",
  },
  take: {
    heading: "Rekam narasi",
    lock: "Narasi naskah ini sedang direkam di tahap Suara. Editor bisa dipakai lagi setelah rekamannya selesai.",
    failed: "Rekam narasi gagal",
    canceled: "Rekam narasi dibatalkan",
    after: "Naskahnya masih aman. Coba rekam lagi di tahap Suara.",
  },
  preview: {
    heading: "Cuplikan gaya bicara",
    lock: "Cuplikan gaya bicara sedang dibuat di tahap Suara. Editor bisa dipakai lagi setelah selesai.",
    failed: "Cuplikan gagal dibuat",
    canceled: "Cuplikan dibatalkan",
    after: "Naskahnya masih aman. Coba lagi di tahap Suara.",
  },
  revise: {
    heading: "Revisi naskah dengan AI",
    lock: "Claude sedang merevisi naskah ini sesuai arahanmu. Editor bisa dipakai lagi setelah selesai.",
    failed: "Revisi naskah gagal",
    canceled: "Revisi naskah dibatalkan",
    after: "Naskah yang lama tidak berubah. Ubah arahannya lalu coba lagi.",
  },
};
const jobCopy = (kind) =>
  JOB_COPY[kind] ?? {
    heading: JOB_KIND_LABEL[kind] ?? "Proses berjalan",
    lock: "Naskah ini sedang diproses. Editor bisa dipakai lagi setelah prosesnya selesai.",
    failed: "Proses gagal",
    canceled: "Proses dibatalkan",
    after: "Naskahnya masih aman.",
  };

const clone = (value) => JSON.parse(JSON.stringify(value));
const countWords = (text) => (text ?? "").split(/\s+/).filter(Boolean).length;
const excerpt = (text, max = 90) => (countChars(text) > max ? `${[...text].slice(0, max).join("").trimEnd()}…` : text);
const MAX_DIRECTION = 3000;
const DIRECTION_PLACEHOLDER =
  "Mis. Pembukanya jangan langsung di rig. Mulai dari kamu punya motor, isi bensin, main di pinggir pantai. Bensinnya habis, minyaknya ada jauh di tengah laut, jadi kamu bikin kapal ke sana, lalu lanjut cara bikin rig dari awal.";
const newStep = () => ({ type: "step", voiceover: "", visual: "", kicker: "MASALAH: ", title: "", keywords: [], sfx: [], emoji: "🔧" });

function sceneLabel(scene, index, count) {
  if (index === 0) return "Pembuka";
  if (index === count - 1) return "Penutup";
  return SCENE_KIND[scene.type] ? `Babak ${index} · ${SCENE_KIND[scene.type]}` : `Babak ${index}`;
}

export async function render(root, ctx) {
  const id = ctx.params[0];
  ctx.setTitle("Naskah");
  mount(root, backLink(), spinner("Memuat naskah…"));

  let detail;
  try {
    detail = await api.get(`/api/drafts/${seg(id)}`);
  } catch (error) {
    if (!ctx.isActive()) return;
    if (error.status === 404) await showGone(root, ctx, id, error);
    else mount(root, backLink(), errorBox(error, () => render(root, ctx)));
    return;
  }
  if (!ctx.isActive()) return;

  const meta = ctx.meta;
  const sounds = meta.sounds ?? [];
  if (!sessions.has(id)) sessions.set(id, { work: null, direction: "" });
  const session = sessions.get(id);
  session.work ??= clone(detail.script);

  const state = {
    // Urutan babak berubah sejak pemeriksaan terakhir → nomor babak di hasil pemeriksaan tidak cocok lagi.
    structureChanged: false,
    trackedJobId: null,
    trackedKind: null,
    jobLog: null,
    renderJobHead: null,
  };
  const issueSlots = [];

  const isDirty = () => JSON.stringify(session.work) !== JSON.stringify(detail.script);
  const locked = () => Boolean(detail.activeJobId);
  ctx.onLeave(() => {
    if (!isDirty()) session.work = null;
  });

  // ---------- kerangka ----------
  const titleEl = h("h1", { tabindex: "-1" });
  const metaEl = h("section", { class: "card", "aria-labelledby": "nmeta-h" });
  const factEl = h("section", { class: "card", "aria-labelledby": "nfact-h" });
  const inspoEl = h("section", { class: "card", "aria-labelledby": "ninspo-h", hidden: true });
  const nextEl = h("section", { class: "card", "aria-labelledby": "nnext-h" });
  const tuneEl = h("section", { class: "card", "aria-labelledby": "ntune-h" });
  const stepperEl = h("div");
  const jobEl = h("div");
  const lockEl = h("div");
  const issuesEl = h("section", { class: "card", "aria-labelledby": "nissue-h", tabindex: "-1" });
  const infoEl = h("section", { class: "card", "aria-labelledby": "ninfo-h" });
  const scenesEl = h("div", { class: "scene-list" });
  const editorFs = h("fieldset", { class: "editor-lock" }, h("legend", { class: "sr-only", text: "Isi naskah" }), infoEl, scenesEl);

  const statsEl = h("span", { class: "naskah-stats", "aria-live": "polite" });
  const dirtyEl = h("span", { class: "dirty", text: "Belum disimpan", hidden: true });
  const saveError = h("div");
  const saveBtn = asyncButton([icon("check"), "Simpan"], () => save(), { class: "btn btn-primary" });
  const revertBtn = h("button", {
    type: "button",
    class: "btn",
    onclick: async () => {
      const ok = await confirmDialog({
        title: "Buang perubahan?",
        body: h("p", { text: "Naskah kembali ke versi yang terakhir disimpan." }),
        confirmText: "Buang perubahan",
        danger: true,
      });
      if (!ok || !ctx.isActive()) return;
      session.work = clone(detail.script);
      state.structureChanged = false;
      saveError.replaceChildren();
      renderEditor();
      updateStatus();
    },
    text: "Batalkan perubahan",
  });

  mount(
    root,
    backLink(),
    h("div", { class: "page-head" }, h("div", null, h("p", { class: "eyebrow", text: "Naskah" }), titleEl)),
    stepperEl,
    h(
      "div",
      { class: "naskah-grid" },
      h(
        "div",
        { class: "naskah-main" },
        jobEl,
        lockEl,
        issuesEl,
        editorFs,
        h(
          "div",
          { class: "sticky-save naskah-bar" },
          saveError,
          h("div", { class: "naskah-bar-row" }, statsEl, dirtyEl, h("div", { class: "naskah-bar-actions" }, revertBtn, saveBtn)),
        ),
      ),
      h("div", { class: "naskah-side" }, nextEl, tuneEl, metaEl, inspoEl, factEl),
    ),
  );

  // ---------- kontrol terikat ke objek naskah ----------
  const markInvalid = (control, invalid) => control.setAttribute("aria-invalid", String(invalid));

  /** Input teks / textarea untuk `obj[key]`; opsional + kosong → key dihapus. */
  const textField = (label, obj, key, { min = 0, max, optional = false, rows = 0, note = "", placeholder } = {}) => {
    const control = rows
      ? h("textarea", { class: "input textarea", rows: String(rows), maxlength: String(max), placeholder })
      : h("input", { class: "input", type: "text", maxlength: String(max), autocomplete: "off", placeholder });
    control.value = obj[key] ?? "";
    const hint = h("span");
    const update = () => {
      const length = countChars(control.value);
      const range = min > 0 ? `${min}–${max}` : `maks ${max}`;
      hint.textContent = `${note}${note ? " " : ""}${length} karakter (${range}${optional ? ", opsional" : ""}).`;
      markInvalid(control, length > max || (length < min && !(optional && length === 0)));
    };
    control.addEventListener("input", () => {
      if (optional && control.value === "") delete obj[key];
      else obj[key] = control.value;
      update();
      updateStatus();
    });
    update();
    return field(label, control, hint);
  };

  /** Daftar kata (keywords, highlight, hashtag) diketik sebagai teks; dipisah koma (hashtag: spasi atau koma). */
  const listField = (label, obj, key, { minItems = 0, maxItems, itemMin = 1, itemMax, hashtags = false, note = "" }) => {
    const separator = hashtags ? /[\s,]+/ : /,/;
    const control = h("input", { class: "input", type: "text", autocomplete: "off" });
    control.value = (obj[key] ?? []).join(hashtags ? " " : ", ");
    const hint = h("span");
    const chips = h("div", { class: "item-chips", "aria-hidden": "true" });
    const update = () => {
      const items = obj[key] ?? [];
      const badItem = items.some((item) => countChars(item) < itemMin || countChars(item) > itemMax);
      const range = minItems ? `${minItems}–${maxItems}` : `maks ${maxItems}`;
      hint.textContent = `${note}${note ? " " : ""}${items.length} item (${range}), tiap item ${itemMin}–${itemMax} karakter.`;
      markInvalid(control, items.length < minItems || items.length > maxItems || badItem);
      mount(
        chips,
        items.map((item, index) =>
          h("span", { class: ["item-chip", (index >= maxItems || countChars(item) < itemMin || countChars(item) > itemMax) && "is-bad"], text: item }),
        ),
      );
    };
    control.addEventListener("input", () => {
      obj[key] = control.value
        .split(separator)
        .map((item) => item.trim())
        .filter(Boolean);
      update();
      updateStatus();
    });
    update();
    const wrap = field(label, control, hint);
    wrap.append(chips);
    return wrap;
  };

  const numberField = (label, scene) => {
    const control = h("input", { class: "input input-num", type: "number", step: "any", inputmode: "decimal" });
    control.value = Number.isFinite(scene.value) ? String(scene.value) : "";
    control.addEventListener("input", () => {
      const value = control.value.trim() === "" ? Number.NaN : Number(control.value);
      // Angka tidak valid dikirim sebagai null supaya server menolaknya dengan pesan yang jelas.
      scene.value = Number.isFinite(value) ? value : null;
      markInvalid(control, !Number.isFinite(value));
      updateStatus();
    });
    return field(label, control, "Angka yang dianimasikan menghitung naik.");
  };

  const decimalsField = (scene) => {
    const control = h(
      "select",
      { class: "input" },
      h("option", { value: "", text: "Bawaan" }),
      ["0", "1", "2"].map((value) => h("option", { value, text: `${value} desimal` })),
    );
    control.value = scene.decimals === undefined ? "" : String(scene.decimals);
    control.addEventListener("change", () => {
      if (control.value === "") delete scene.decimals;
      else scene.decimals = Number(control.value);
      updateStatus();
    });
    return field("Desimal", control);
  };

  const voiceoverField = (scene, index) => {
    const isHook = index === 0;
    const isCta = scene.type === "cta";
    const control = h("textarea", { class: "input textarea", rows: isCta ? "3" : "5", maxlength: "420" });
    control.value = scene.voiceover;
    const hint = h("span");
    const update = () => {
      const words = countWords(control.value);
      const length = countChars(control.value);
      const over = isHook && words > MAX_HOOK_WORDS;
      mount(
        hint,
        isCta && "Cukup kalimat penutupnya (mis. “Selamat, kamu udah bikin …”); ajakan follow ditambahkan otomatis. ",
        h("span", { class: over ? "text-warn" : "", text: `${words} kata${isHook ? ` (maks ${MAX_HOOK_WORDS}, idealnya satu kalimat 10–18 kata)` : ""}` }),
        ` · ${length}/420 karakter.`,
      );
      markInvalid(control, length < 1 || length > 420);
    };
    control.addEventListener("input", () => {
      scene.voiceover = control.value;
      update();
      updateStatus();
    });
    update();
    return field(isCta ? "Kalimat penutup" : "Narasi (voiceover)", control, hint);
  };

  const sfxField = (scene) => {
    const listEl = h("div", { class: "sfx-list" });
    const labelId = uid("sfx");
    const renderRows = (focusLast = false) => {
      scene.sfx ??= [];
      const addBtn = h(
        "button",
        {
          type: "button",
          class: "btn btn-sm",
          disabled: scene.sfx.length >= MAX_SFX,
          onclick: () => {
            scene.sfx.push({ word: "", sound: sounds[0] ?? "" });
            renderRows(true);
            updateStatus();
          },
        },
        icon("plus", 14),
        "Tambah efek suara",
      );
      mount(
        listEl,
        scene.sfx.map((cue, index) => {
          const word = h("input", {
            class: "input",
            type: "text",
            maxlength: "28",
            autocomplete: "off",
            placeholder: "Kata di narasi",
            "aria-label": `Efek ${index + 1}: kata pemicu`,
          });
          word.value = cue.word;
          markInvalid(word, !cue.word);
          word.addEventListener("input", () => {
            cue.word = word.value;
            markInvalid(word, !word.value);
            updateStatus();
          });
          const options = sounds.includes(cue.sound) || !cue.sound ? sounds : [cue.sound, ...sounds];
          const sound = h(
            "select",
            { class: "input", "aria-label": `Efek ${index + 1}: suara` },
            options.map((value) => h("option", { value, text: value })),
          );
          sound.value = cue.sound;
          sound.addEventListener("change", () => {
            cue.sound = sound.value;
            updateStatus();
          });
          return h(
            "div",
            { class: "sfx-row" },
            word,
            sound,
            h(
              "button",
              {
                type: "button",
                class: "btn btn-sm btn-icon",
                "aria-label": `Hapus efek ${index + 1}`,
                title: "Hapus efek suara",
                onclick: () => {
                  scene.sfx.splice(index, 1);
                  renderRows();
                  updateStatus();
                  listEl.querySelector("button")?.focus();
                },
              },
              icon("x", 14),
            ),
          );
        }),
        h("div", { class: "sfx-foot" }, addBtn, h("span", { class: "hint", text: `${scene.sfx.length}/${MAX_SFX} efek. Kata harus diucapkan di narasi babak ini.` })),
      );
      if (focusLast) listEl.querySelectorAll(".sfx-row input").item(scene.sfx.length - 1)?.focus();
    };
    renderRows();
    return h("div", { class: "field", role: "group", "aria-labelledby": labelId }, h("span", { class: "label", id: labelId, text: "Efek suara" }), listEl);
  };

  const ctaBlock = () =>
    h(
      "div",
      { class: "subcard cta-auto" },
      h("strong", { text: "Ajakan follow otomatis" }),
      h("p", { class: "small" }, "Dibacakan setelah kalimat penutup: ", h("q", { text: detail.cta.spoken })),
      h("p", { class: "small muted" }, "Kartu di layar: ", h("q", { text: detail.cta.card }), ` · ${detail.cta.handle}`),
      h("p", { class: "hint" }, "Tidak perlu ditulis di naskah. Ubah teksnya di ", h("a", { href: "#/pengaturan", text: "Pengaturan" }), "."),
    );

  // ---------- babak ----------
  const focusInCard = (index, selector) => {
    const card = scenesEl.querySelectorAll(".scene-card").item(index);
    const target = card?.querySelector(`${selector}:not(:disabled)`) ?? card?.querySelector("h3");
    target?.focus();
  };

  const moveScene = (index, delta) => {
    const scenes = session.work.scenes;
    [scenes[index], scenes[index + delta]] = [scenes[index + delta], scenes[index]];
    state.structureChanged = true;
    renderScenes();
    updateStatus();
    focusInCard(index + delta, `[data-tool="${delta < 0 ? "up" : "down"}"]`);
  };

  const removeScene = async (index) => {
    const scenes = session.work.scenes;
    const label = sceneLabel(scenes[index], index, scenes.length);
    const ok = await confirmDialog({
      title: `Hapus ${label}?`,
      body: h("p", { text: "Narasi, arahan animasi, dan efek suara babak ini ikut terhapus. Baru permanen setelah kamu simpan." }),
      confirmText: "Hapus babak",
      danger: true,
    });
    // Naskah bisa diganti versi server selama dialog terbuka; jangan hapus dari array yang sudah usang.
    if (!ok || !ctx.isActive() || scenes !== session.work.scenes || scenes.length <= MIN_SCENES) return;
    scenes.splice(index, 1);
    state.structureChanged = true;
    renderScenes();
    updateStatus();
    focusInCard(Math.min(index, scenes.length - 2), "h3");
  };

  const addScene = (index) => {
    const scenes = session.work.scenes;
    if (scenes.length >= MAX_SCENES) return;
    scenes.splice(index + 1, 0, newStep());
    state.structureChanged = true;
    renderScenes();
    updateStatus();
    focusInCard(index + 1, "textarea");
  };

  const typeFields = (scene) => {
    switch (scene.type) {
      case "hook":
        return [
          textField("Teks hook di layar", scene, "text", { min: 1, max: 90, note: "Versi ringkas hook, maks ±8 kata." }),
          h(
            "div",
            { class: "grid-2" },
            listField("Sorotan", scene, "highlight", { maxItems: 3, itemMax: 40, note: "Kata/frasa yang persis ada di teks hook, dipisah koma." }),
            textField("Emoji", scene, "emoji", { min: 1, max: 16, optional: true }),
          ),
        ];
      case "step":
        return textField("Emoji", scene, "emoji", { min: 1, max: 16, note: "Dipakai engine template." });
      case "number":
        return [
          h("div", { class: "grid-2" }, numberField("Angka", scene), decimalsField(scene)),
          h(
            "div",
            { class: "grid-2" },
            textField("Prefix", scene, "prefix", { max: 8, optional: true, note: "Mis. Rp atau ±, tanpa angka." }),
            textField("Suffix", scene, "suffix", { max: 14, optional: true, note: "Mis. %, x, juta, km — tanpa angka." }),
          ),
          textField("Keterangan angka", scene, "label", { min: 1, max: 90 }),
          textField("Emoji", scene, "emoji", { min: 1, max: 16, optional: true }),
        ];
      case "brand":
        return [
          h(
            "div",
            { class: "grid-2" },
            textField("Nama brand", scene, "brandName", { min: 1, max: 40 }),
            textField("Tagline", scene, "tagline", { max: 60, optional: true }),
          ),
          textField("Manfaat", scene, "benefit", { min: 1, max: 110 }),
          textField("Emoji", scene, "emoji", { min: 1, max: 16, optional: true }),
        ];
      default:
        // cta: hanya kalimat penutup + blok ajakan follow otomatis (text/subtext tidak diedit, tetap ikut tersimpan).
        return null;
    }
  };

  const sceneCard = (scene, index) => {
    const count = session.work.scenes.length;
    const last = count - 1;
    const middle = index > 0 && index < last;
    const label = sceneLabel(scene, index, count);
    const headingId = uid("scene");
    const issues = h("div", { class: "scene-issues" });
    issueSlots[index] = issues;
    const tool = (name, iconName, text, disabled, onclick) =>
      h(
        "button",
        { type: "button", class: "btn btn-sm btn-icon", "data-tool": name, "aria-label": `${label}: ${text}`, title: text, disabled, onclick },
        icon(iconName, 15),
      );
    const visual = h("details", { class: "scene-visual" }, h("summary", { text: "Arahan animasi" }));
    visual.append(
      textField("Arahan animasi", scene, "visual", {
        min: 10,
        max: 700,
        rows: 5,
        note: "Benda/setting nyata, aksi “kamu”, gerak kamera, dan perubahan pada kata tertentu.",
      }),
    );
    if (countChars(scene.visual ?? "") < 10) visual.open = true;

    return h(
      "section",
      { class: ["card", "scene-card", `scene-${scene.type}`], "aria-labelledby": headingId },
      h(
        "div",
        { class: "scene-head" },
        h("h3", { id: headingId, tabindex: "-1", text: label }),
        middle &&
          h(
            "div",
            { class: "scene-tools" },
            tool("up", "arrow-up", "pindah ke atas", index === 1, () => moveScene(index, -1)),
            tool("down", "arrow-down", "pindah ke bawah", index === last - 1, () => moveScene(index, 1)),
            tool("delete", "trash", "hapus babak", count <= MIN_SCENES, () => removeScene(index)),
          ),
      ),
      issues,
      h(
        "div",
        { class: "grid-2" },
        textField("Kicker", scene, "kicker", { min: 2, max: 36, note: "Label kecil huruf kapital di atas judul." }),
        textField("Judul babak", scene, "title", { min: 2, max: 44 }),
      ),
      textField("Istilah", scene, "term", { max: 28, optional: true, note: "Dikotaki aksen di header." }),
      typeFields(scene),
      voiceoverField(scene, index),
      scene.type === "cta" && ctaBlock(),
      listField("Kata kunci", scene, "keywords", { maxItems: 8, itemMax: 28, note: "Harus persis diucapkan di narasi, dipisah koma." }),
      sfxField(scene),
      visual,
      index < last &&
        h(
          "div",
          { class: "scene-add" },
          h(
            "button",
            { type: "button", class: "btn btn-sm", disabled: count >= MAX_SCENES, onclick: () => addScene(index) },
            icon("plus", 14),
            "Tambah babak di bawah ini",
          ),
        ),
    );
  };

  const renderScenes = () => {
    issueSlots.length = 0;
    const count = session.work.scenes.length;
    mount(
      scenesEl,
      h(
        "div",
        { class: "scene-list-head" },
        h("h2", { text: "Babak" }),
        h("span", { class: "small muted", text: `${count} scene (${MIN_SCENES}–${MAX_SCENES}), termasuk pembuka dan penutup.` }),
      ),
      session.work.scenes.map(sceneCard),
    );
    renderInlineIssues();
  };

  // ---------- info video ----------
  const renderInfo = () => {
    const work = session.work;
    const themeSelect = h(
      "select",
      { class: "input" },
      meta.themes.map((theme) => h("option", { value: theme, text: theme })),
    );
    themeSelect.value = work.theme;
    themeSelect.addEventListener("change", () => {
      work.theme = themeSelect.value;
      updateStatus();
    });
    mount(
      infoEl,
      h("div", { class: "card-head" }, h("h2", { id: "ninfo-h", text: "Info video" })),
      h(
        "div",
        { class: "grid-2" },
        textField("Judul", work, "title", { min: 3, max: 80, note: "Judul video (juga judul YouTube default)." }),
        field("Tema warna", themeSelect),
      ),
      textField("Topik", work, "topic", { min: 3, max: 160 }),
      textField("Caption", work, "caption", { min: 20, max: 1500, rows: 6, note: "Tanpa hashtag." }),
      listField("Hashtag", work, "hashtags", { minItems: 3, maxItems: 12, itemMin: 2, itemMax: 40, hashtags: true, note: "Pisahkan dengan spasi atau koma." }),
    );
  };

  const renderEditor = () => {
    renderInfo();
    renderScenes();
  };

  // ---------- pemeriksaan ----------
  const issueList = (items) => h("ul", null, items.map((issue) => h("li", { text: issue.message })));
  const staleNote = h("p", { class: "hint", hidden: true, text: "Hasil ini untuk versi yang terakhir disimpan. Simpan untuk memeriksa ulang." });

  const renderIssues = () => {
    const { errors, warnings } = detail.check;
    mount(
      issuesEl,
      h(
        "div",
        { class: "card-head" },
        h("h2", { id: "nissue-h", text: "Pemeriksaan naskah" }),
        errors.length > 0 && badge(`${errors.length} error`, "err"),
        warnings.length > 0 && badge(`${warnings.length} peringatan`, "warn"),
      ),
      errors.length > 0 &&
        callout("err", "Harus dibetulkan sebelum dibuat jadi video", issueList(errors)),
      warnings.length > 0 &&
        callout("warn", "Sebaiknya dicek", issueList(warnings), h("p", { class: "small", text: "Peringatan tidak menghalangi pembuatan video." })),
      !errors.length && !warnings.length && callout("ok", "Naskah siap dibuat jadi video", null),
      staleNote,
    );
    renderInlineIssues();
  };

  const renderInlineIssues = () => {
    const { errors, warnings } = detail.check;
    issueSlots.forEach((slot, index) => {
      const own = state.structureChanged
        ? []
        : [
            ...errors.filter((issue) => issue.scene === index).map((issue) => ["err", issue.message]),
            ...warnings.filter((issue) => issue.scene === index).map((issue) => ["warn", issue.message]),
          ];
      mount(
        slot,
        own.length > 0 &&
          h(
            "ul",
            { class: "scene-issue-list" },
            own.map(([tone, message]) => h("li", { class: tone === "err" ? "text-err" : "text-warn" }, icon("alert", 14), message)),
          ),
      );
    });
  };

  // ---------- status: kata, durasi, perubahan ----------
  const renderStats = () => {
    const words = session.work.scenes.reduce((sum, scene) => sum + countWords(scene.voiceover), 0);
    const target = detail.stats.targetWords;
    const seconds = Math.round((words + countWords(detail.cta.spoken)) / WORDS_PER_SECOND);
    const off = words < target * MIN_WORDS_RATIO || words > target * MAX_WORDS_RATIO;
    mount(
      statsEl,
      h("strong", { class: off ? "text-warn" : "", text: `${words} kata` }),
      ` dari target ±${target} · durasi ±${formatDuration(seconds)}`,
      off && h("span", { class: "text-warn", text: words < target ? " · terlalu pendek" : " · terlalu panjang" }),
    );
  };

  function updateStatus() {
    const dirty = isDirty();
    dirtyEl.hidden = !dirty;
    revertBtn.hidden = !dirty;
    revertBtn.disabled = locked();
    saveBtn.disabled = !dirty || locked();
    staleNote.hidden = !dirty;
    renderStats();
    renderNext();
  }

  // ---------- simpan ----------
  async function save() {
    if (locked()) return false;
    saveError.replaceChildren();
    const sent = JSON.stringify(session.work);
    try {
      const fresh = await api.put(`/api/drafts/${seg(id)}`, { script: session.work });
      if (!ctx.isActive()) return false;
      detail = fresh;
      // Server bisa merapikan isi naskah; ikuti versinya, kecuali kamu sudah mengetik lagi selama menyimpan.
      if (JSON.stringify(session.work) === sent && sent !== JSON.stringify(detail.script)) {
        session.work = clone(detail.script);
        renderEditor();
      }
      state.structureChanged = false;
      toast("Naskah tersimpan.", "ok");
      refreshAll();
      return true;
    } catch (error) {
      if (!ctx.isActive()) return false;
      mount(saveError, callout("err", "Naskah belum bisa disimpan", h("p", { class: "pre", text: error.message })));
      return false;
    }
  }

  // ---------- info & fakta ----------
  const renderMeta = () => {
    titleEl.textContent = detail.script.title;
    ctx.setTitle(`Naskah: ${detail.script.title}`);
    const rows = [
      ["Ide", detail.idea || "–"],
      ["Jenis", detail.brand ? `Brand · ${detail.brandName ?? detail.brand}` : "Video biasa"],
      ["Referensi", detail.refId ? h("a", { href: `#/video/${encodeURIComponent(detail.refId)}`, text: detail.refId }) : "Tanpa referensi"],
      ["Riset", detail.research ? "Dengan riset fakta" : "Tanpa riset"],
      ["Ditulis", `${formatDateTime(detail.createdAt)} oleh ${detail.llm.provider} (${formatElapsed(detail.llm.durationMs)})`],
      ["Disimpan", h("time", { datetime: detail.updatedAt, title: formatDateTime(detail.updatedAt), text: relativeTime(detail.updatedAt) })],
    ];
    mount(
      metaEl,
      h("div", { class: "card-head" }, h("h2", { id: "nmeta-h", text: "Tentang naskah" })),
      h("dl", { class: "meta-list" }, rows.map(([k, v]) => [h("dt", { text: k }), typeof v === "string" ? h("dd", { text: v }) : h("dd", null, v)])),
    );
  };

  /** Video referensi (Reel Instagram) yang isinya jadi bahan naskah: ringkasan, poin, transkrip & terjemahannya. */
  const renderInspiration = () => {
    const ref = detail.inspiration;
    inspoEl.hidden = !ref;
    if (!ref) return;
    const spoken = ref.language ? languageName(ref.language) : "Tanpa narasi";
    const more = (label, text) => text && h("details", { class: "inspo-more" }, h("summary", { text: label }), h("p", { class: "small pre", text }));
    mount(
      inspoEl,
      h("div", { class: "card-head" }, h("h2", { id: "ninspo-h", text: "Video referensi" }), badge(spoken, "neutral")),
      h(
        "p",
        { class: "small" },
        extLink(ref.url, ref.author ? `Reel @${ref.author}` : "Reel Instagram"),
        ref.durationSec ? ` · ${formatDuration(ref.durationSec)}` : "",
      ),
      ref.summary && h("p", { class: "small", text: ref.summary }),
      ref.keyPoints.length > 0 && h("ul", { class: "small inspo-points" }, ref.keyPoints.map((point) => h("li", { text: point }))),
      more("Terjemahan", ref.translation),
      more(`Transkrip asli (${spoken})`, ref.transcript),
      more("Teks di layar", ref.onScreenText.join("\n")),
      more("Caption", ref.caption),
      h("p", {
        class: "muted small",
        text: ref.analyzer === "gemini" ? "Dibaca Gemini: suara, gambar, dan teks di layar." : "Transkrip Whisper lokal: hanya suaranya.",
      }),
    );
  };

  const renderFacts = () => {
    const script = detail.script;
    mount(
      factEl,
      h(
        "div",
        { class: "card-head" },
        h("h2", { id: "nfact-h", text: "Sumber & cek fakta" }),
        badge(`Keyakinan ${CONFIDENCE_LABEL[script.confidence] ?? script.confidence}`, CONFIDENCE_TONE[script.confidence] ?? "neutral"),
      ),
      script.factCheckNote && h("p", { class: "small pre" }, h("strong", { text: "Catatan cek fakta: " }), script.factCheckNote),
      script.sources.length
        ? h("ul", { class: "source-list" }, script.sources.map((s) => h("li", null, extLink(s.url, s.title || s.url))))
        : h("p", { class: "muted small", text: "Tidak ada sumber yang tercatat." }),
    );
  };

  // ---------- langkah berikutnya ----------
  const nextStatusEl = h("div");
  const nextStateEl = h("div");
  const nextError = h("div");
  const nextBtn = asyncButton(["Lanjut ke Suara", h("span", { "aria-hidden": "true", text: "→" })], () => goToVoice(), {
    class: "btn btn-primary btn-lg",
  });
  mount(
    nextEl,
    h("div", { class: "card-head" }, h("h2", { id: "nnext-h", text: "Langkah berikutnya" })),
    h("p", { class: "hint", text: "Tahap Suara: pilih suara narator, atur gaya bicaranya, lalu rekam dan pilih take narasi. Video dibuat di tahap terakhir." }),
    nextStatusEl,
    nextStateEl,
    nextError,
    h("div", { class: "row" }, nextBtn),
  );

  function renderNext() {
    const narration = detail.narration;
    const errors = detail.check.errors.length;
    const dirty = isDirty();
    const [text, tone] =
      !narration || narration.takes === 0
        ? ["Belum ada take narasi", "neutral"]
        : narration.chosenTake != null && narration.ready
          ? [`Take ${narration.chosenTake} dipakai`, "ok"]
          : narration.chosenTake != null
            ? ["Take yang dipilih sudah basi — naskah berubah, rekam ulang", "warn"]
            : [`${narration.takes} take direkam, belum ada yang dipilih`, "neutral"];
    mount(
      nextStatusEl,
      h("p", { class: "next-status" }, icon("mic", 16), h("span", { class: "sr-only", text: "Status narasi: " }), badge(text, tone)),
      narration?.takes > 0 &&
        dirty &&
        h("p", { class: "hint text-warn", text: "Kalau narasi berubah, take yang sudah direkam jadi basi dan perlu direkam ulang." }),
    );
    nextBtn.disabled = errors > 0 && !dirty;
    mount(
      nextStateEl,
      errors > 0 && !dirty
        ? h("p", { class: "small text-err", text: `Masih ada ${errors} error di naskah. Betulkan dan simpan dulu sebelum lanjut.` })
        : dirty && h("p", { class: "small muted", text: "Perubahan disimpan dulu sebelum lanjut." }),
    );
  }

  async function goToVoice() {
    nextError.replaceChildren();
    if (isDirty()) {
      if (locked()) {
        mount(nextError, callout("warn", "Perubahan belum bisa disimpan", h("p", { text: "Tunggu proses untuk naskah ini selesai, lalu simpan dulu sebelum lanjut." })));
        return;
      }
      if (!(await save())) {
        toast("Naskah belum tersimpan, belum lanjut ke Suara.", "err");
        return;
      }
    }
    if (!ctx.isActive()) return;
    if (detail.check.errors.length) {
      toast("Naskah masih punya error. Betulkan dulu, lalu simpan.", "err");
      issuesEl.focus();
      issuesEl.scrollIntoView({ block: "start" });
      return;
    }
    ctx.navigate(`#/naskah/${encodeURIComponent(id)}/suara`);
  }

  // ---------- tuning: revisi dengan AI + riwayat naskah ----------
  const tuneStatusEl = h("div");
  const tuneError = h("div");
  const historyEl = h("div");
  const directionEl = h("textarea", { class: "input textarea", rows: "6", maxlength: String(MAX_DIRECTION), placeholder: DIRECTION_PLACEHOLDER });
  directionEl.value = session.direction ?? "";
  const directionHint = h("span");
  const research = toggle("Riset fakta", detail.research, {}, "Claude mengecek fakta baru lewat web search (lebih lama).");
  const reviseBtn = asyncButton([icon("edit"), "Revisi dengan AI"], () => revise(), { class: "btn btn-primary" });
  const updateDirection = () => {
    session.direction = directionEl.value;
    directionHint.textContent = `${countChars(directionEl.value)}/${MAX_DIRECTION} karakter.`;
    reviseBtn.disabled = locked() || countChars(directionEl.value.trim()) < 3;
  };
  directionEl.addEventListener("input", updateDirection);
  mount(
    tuneEl,
    h("div", { class: "card-head" }, h("h2", { id: "ntune-h", text: "Tuning naskah" })),
    h("p", {
      class: "hint",
      text: "Tulis arahan revisi: alur pembuka, babak yang kurang nyambung, hook, gaya bercanda, fakta, atau arahan visual. Claude menulis ulang naskahnya; naskah sebelumnya masuk riwayat dan bisa dikembalikan.",
    }),
    field("Arahan revisi", directionEl, directionHint),
    research.el,
    tuneStatusEl,
    tuneError,
    h("div", { class: "row" }, reviseBtn),
    historyEl,
  );

  function renderTune() {
    updateDirection();
    directionEl.disabled = locked();
    research.input.disabled = locked();
    mount(
      tuneStatusEl,
      detail.narration?.takes > 0 && h("p", { class: "hint text-warn", text: "Take narasi yang sudah direkam jadi basi setelah naskah direvisi; rekam ulang di tahap Suara." }),
    );
    const revisions = detail.revisions ?? [];
    mount(
      historyEl,
      revisions.length > 0 &&
        h(
          "details",
          { class: "revision-history" },
          h("summary", { text: `Riwayat naskah (${revisions.length})` }),
          h(
            "ol",
            { class: "revision-list" },
            revisions.map((entry, index) =>
              h(
                "li",
                { class: "revision-item" },
                h(
                  "p",
                  { class: "small" },
                  h("time", { datetime: entry.at, title: formatDateTime(entry.at), text: relativeTime(entry.at) }),
                  " · ",
                  entry.direction ? `Sebelum revisi: “${excerpt(entry.direction, 140)}”` : "Sebelum naskah lama dikembalikan",
                ),
                h("p", { class: "small muted", text: `${entry.script.title} — “${excerpt(entry.script.scenes[0]?.voiceover ?? "", 120)}”` }),
                h("button", { type: "button", class: "btn btn-sm", disabled: locked(), text: "Kembalikan naskah ini", onclick: () => restore(index) }),
              ),
            ),
          ),
        ),
    );
  }

  /** Perubahan yang belum disimpan ikut disimpan dulu supaya Claude merevisi naskah yang kamu lihat. */
  async function revise() {
    tuneError.replaceChildren();
    const direction = directionEl.value.trim();
    if (locked() || countChars(direction) < 3) return;
    if (isDirty() && !(await save())) {
      toast("Naskah belum tersimpan, revisi belum dimulai.", "err");
      return;
    }
    try {
      const job = await api.post(`/api/drafts/${seg(id)}/revise`, { direction, research: research.input.checked });
      if (!ctx.isActive()) return;
      session.direction = "";
      directionEl.value = "";
      detail.activeJobId = job.id;
      track(job);
      applyLock();
      toast("Claude mulai merevisi naskah.", "ok");
    } catch (error) {
      if (ctx.isActive()) mount(tuneError, callout("err", "Revisi belum bisa dimulai", h("p", { class: "pre", text: error.message })));
    }
  }

  async function restore(index) {
    const ok = await confirmDialog({
      title: "Kembalikan naskah ini?",
      body: h("p", {
        text: `Naskah yang sekarang masuk riwayat, jadi bisa dikembalikan lagi.${isDirty() ? " Perubahan yang belum disimpan dibuang." : ""}`,
      }),
      confirmText: "Kembalikan",
    });
    if (!ok || !ctx.isActive()) return;
    try {
      detail = await api.post(`/api/drafts/${seg(id)}/revisions/${index}/restore`, {});
      if (!ctx.isActive()) return;
      session.work = clone(detail.script);
      state.structureChanged = false;
      renderEditor();
      refreshAll();
      toast("Naskah dikembalikan.", "ok");
    } catch (error) {
      if (ctx.isActive()) mount(tuneError, callout("err", "Naskah belum bisa dikembalikan", h("p", { class: "pre", text: error.message })));
    }
  }

  // ---------- kunci editor + log job ----------
  const renderLock = () => {
    editorFs.disabled = locked();
    mount(lockEl, locked() && callout("info", "Editor dikunci", h("p", { text: jobCopy(state.trackedKind).lock })));
  };

  function applyLock() {
    renderLock();
    updateStatus();
    renderTune();
  }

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
        renderLock();
      }
      const copy = jobCopy(state.trackedKind);
      section.setAttribute("aria-label", `Log ${copy.heading.toLowerCase()}`);
      mount(
        head,
        h("h2", { text: copy.heading }),
        jobStateBadge(job.state),
        h("a", { class: "small", href: `#/proses/${encodeURIComponent(job.id)}`, text: "Buka halaman proses" }),
      );
      mount(
        outcome,
        job.state === "failed" && callout("err", copy.failed, h("p", { class: "pre", text: job.error ?? "Tanpa keterangan." }), h("p", { text: copy.after })),
        job.state === "canceled" && callout("info", copy.canceled, h("p", { text: copy.after })),
        job.state === "interrupted" && callout("warn", "Proses terputus", h("p", { text: job.error ?? "" }), h("p", { text: copy.after })),
      );
    };
    state.renderJobHead(jobSummary);
    renderLock();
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
      applyLock();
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
      applyLock();
    }
  });

  // ---------- refresh ----------
  function refreshAll() {
    mount(stepperEl, productionStepper(id, "naskah", { naskah: !detail.check.errors.length, suara: Boolean(detail.narration?.ready) }));
    renderMeta();
    renderInspiration();
    renderFacts();
    renderIssues();
    applyLock();
  }

  const reload = async () => {
    let fresh;
    try {
      fresh = await api.get(`/api/drafts/${seg(id)}`);
    } catch (error) {
      if (ctx.isActive() && error.status === 404) await showGone(root, ctx, id, error);
      return;
    }
    if (!ctx.isActive()) return;
    // Editan yang belum disimpan dibiarkan; naskah yang bersih ikut versi server terbaru.
    const dirty = isDirty();
    const changed = JSON.stringify(fresh.script) !== JSON.stringify(detail.script);
    detail = fresh;
    if (!dirty && changed) {
      session.work = clone(detail.script);
      state.structureChanged = false;
      renderEditor();
    }
    refreshAll();
    if (detail.activeJobId && detail.activeJobId !== state.trackedJobId) {
      track(ctx.jobs.get(detail.activeJobId) ?? { id: detail.activeJobId, title: "Proses berjalan", state: "running" });
    }
  };
  const reloadSoon = debounce(reload, 250);
  ctx.on("drafts", reloadSoon);
  ctx.on("resync", reloadSoon);

  renderEditor();
  refreshAll();
  if (detail.activeJobId) {
    track(ctx.jobs.get(detail.activeJobId) ?? { id: detail.activeJobId, title: "Proses berjalan", state: "running" });
  }
}

/**
 * Naskah tidak ada: kalau videonya sudah jadi, arahkan ke video; kalau tidak, tampilkan error. Dipakai juga oleh
 * tahap Suara dan Video (naskah dihapus server begitu videonya jadi).
 */
export async function showGone(root, ctx, id, error) {
  sessions.delete(id);
  let video = null;
  try {
    video = await api.get(`/api/videos/${seg(id)}`);
  } catch {
    // Video dengan id ini tidak ada.
  }
  if (!ctx.isActive()) return;
  ctx.setTitle("Naskah");
  if (video) {
    mount(
      root,
      backLink(),
      emptyState(
        "Naskah ini sudah jadi video",
        `“${video.title}” sudah selesai dibuat dari naskah ini.`,
        h("a", { class: "btn btn-primary", href: `#/video/${encodeURIComponent(id)}` }, icon("video"), "Buka video"),
      ),
    );
    return;
  }
  mount(
    root,
    backLink(),
    errorBox(error),
    h("p", null, h("a", { href: "#/naskah", text: "Lihat semua naskah" })),
  );
}

export function backLink() {
  return h("a", { class: "back-link", href: "#/naskah" }, "← Semua naskah");
}

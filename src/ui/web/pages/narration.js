/**
 * Halaman `#/naskah/<id>/suara` — tahap 2 (Suara) dari 3: pilih suara narator dan atur cara bicaranya, coba cuplikan
 * beberapa gaya (Gemini), kunci klip slogan penutup per suara, lalu rekam take narasi lengkap, bandingkan, dan pilih
 * satu untuk tahap Video. Semua proses (take, cuplikan, slogan) berjalan sebagai job dengan log live di kartunya.
 */
import { api, seg } from "../api.js";
import {
  asyncButton,
  badge,
  callout,
  confirmDialog,
  countChars,
  debounce,
  emptyState,
  errorBox,
  field,
  formatDuration,
  h,
  icon,
  JOB_KIND_LABEL,
  jobStateBadge,
  logView,
  mount,
  productionStepper,
  relativeTime,
  safeUrl,
  spinner,
  toast,
  toggle,
  uid,
} from "../ui.js";
import { backLink, showGone } from "./script.js";

const MAX_STYLE = 300;
const MAX_PREVIEW_STYLES = 6;
const EDGE_RATE = { min: -50, max: 100 };
const EDGE_PITCH = { min: -50, max: 50 };
const ELEVEN_SLIDERS = [
  ["stability", "Stabilitas", 0, 1, 0.05, "Rendah = lebih ekspresif, tinggi = lebih datar dan konsisten."],
  ["similarity", "Kemiripan suara", 0, 1, 0.05, "Seberapa dekat dengan suara aslinya."],
  ["style", "Gaya", 0, 1, 0.05, "Melebihkan gaya bicara suara aslinya. 0 = netral."],
  ["speed", "Kecepatan", 0.7, 1.2, 0.01, "1 = normal."],
];

/**
 * Pilihan suara yang belum dijadikan default/direkam, per naskah. Bertahan selama tab terbuka supaya pindah tahap
 * lalu kembali tidak mereset pilihan: `voiceKey`, `option` (opsi terpilih), `tuning` per provider, `picks` (gaya
 * yang dicentang untuk cuplikan).
 */
const sessions = new Map();

const voiceIdOf = (choice) => (choice.provider === "gemini" ? choice.voice : choice.provider === "edge" ? choice.name : choice.voiceId);
const voiceKeyOf = (choice) => `${choice.provider}:${voiceIdOf(choice)}`;
const canonical = (value) => JSON.stringify(Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))));
const sameChoice = (a, b) => Boolean(a && b) && canonical(a) === canonical(b);
const clone = (value) => JSON.parse(JSON.stringify(value));
const decimal = (value) => Number(value).toLocaleString("id-ID", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const excerpt = (text, max = 90) => (countChars(text) > max ? `${[...text].slice(0, max).join("").trimEnd()}…` : text);
const signed = (value, unit) => `${value >= 0 ? "+" : ""}${value}${unit}`;

/** Pengaturan suara tanpa identitas suaranya (yang tersimpan per provider di sesi). */
function tuningOf(choice) {
  const { provider, voice, name, voiceId, ...tuning } = choice;
  return tuning;
}

function buildChoice(option, tuning) {
  if (option.provider === "gemini") {
    return {
      provider: "gemini",
      voice: option.id,
      model: tuning.model,
      style: tuning.style,
      emphasis: tuning.emphasis,
      contextual: Boolean(tuning.contextual),
    };
  }
  if (option.provider === "edge") return { provider: "edge", name: option.id, rate: tuning.rate, pitch: tuning.pitch };
  return {
    provider: "elevenlabs",
    voiceId: option.id,
    model: tuning.model,
    stability: tuning.stability,
    similarity: tuning.similarity,
    style: tuning.style,
    speed: tuning.speed,
    contextual: Boolean(tuning.contextual),
  };
}

/** Ringkasan pengaturan suara untuk daftar take/kandidat. */
function tuningSummary(choice) {
  if (choice.provider === "gemini") {
    const style = choice.style?.trim() ? `Gaya: ${excerpt(choice.style)}` : "Gaya bawaan";
    const parts = [style, choice.emphasis && "kata kunci ditekankan", choice.contextual && "intonasi ikut konteks"].filter(Boolean);
    return parts.join(" · ");
  }
  if (choice.provider === "edge") return `Tempo ${choice.rate} · Nada ${choice.pitch}`;
  const contextual = choice.contextual ? " · intonasi ikut konteks" : "";
  if (choice.model?.startsWith("eleven_v4")) return `${choice.model} · Stabilitas ${decimal(choice.stability)} · Kemiripan ${decimal(choice.similarity)}${contextual}`;
  return `Stabilitas ${decimal(choice.stability)} · Kemiripan ${decimal(choice.similarity)} · Gaya ${decimal(choice.style)} · Kecepatan ${decimal(choice.speed)}${contextual}`;
}

const parseSigned = (text) => {
  const value = Number.parseInt(String(text ?? "").replace(/[^\d+-]/g, ""), 10);
  return Number.isFinite(value) ? value : 0;
};

function audioPlayer(url, label) {
  const src = safeUrl(url);
  return src ? h("audio", { class: "audio", controls: true, preload: "metadata", src, "aria-label": label }) : null;
}

export async function render(root, ctx) {
  const id = ctx.params[0];
  ctx.setTitle("Suara");
  mount(root, backLink(), spinner("Memuat tahap Suara…"));

  let detail;
  let narration;
  let voices;
  let slogan;
  try {
    [detail, narration, voices, slogan] = await Promise.all([
      api.get(`/api/drafts/${seg(id)}`),
      api.get(`/api/drafts/${seg(id)}/narration`),
      api.get("/api/voices"),
      api.get("/api/slogan"),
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

  // ---------- pilihan suara (sesi) ----------
  if (!sessions.has(id)) {
    const initial = narration.takes[0]?.voice ?? voices.defaultChoice ?? null;
    const tuning = clone(voices.templates);
    if (initial) tuning[initial.provider] = { ...tuning[initial.provider], ...tuningOf(initial) };
    const key = initial ? voiceKeyOf(initial) : (voices.options[0]?.voiceKey ?? null);
    const option =
      voices.options.find((o) => o.voiceKey === key) ??
      (initial && {
        provider: initial.provider,
        id: voiceIdOf(initial),
        name: narration.takes[0]?.label ?? voices.defaultLabel,
        note: "",
        group: "Dipakai sebelumnya",
        voiceKey: key,
      }) ??
      null;
    sessions.set(id, { voiceKey: key, option, tuning, picks: null });
  }
  const session = sessions.get(id);

  /** Opsi dari server + suara yang dipakai take/default/sesi tapi tidak ada di daftar (mis. daftar remote gagal dimuat). */
  const allOptions = () => {
    const list = [...voices.options];
    const known = new Set(list.map((o) => o.voiceKey));
    const extra = (choice, name) => {
      if (!choice) return;
      const key = voiceKeyOf(choice);
      if (known.has(key)) return;
      known.add(key);
      list.push({ provider: choice.provider, id: voiceIdOf(choice), name, note: "", group: "Dipakai sebelumnya", voiceKey: key });
    };
    if (session.option && !known.has(session.option.voiceKey)) {
      known.add(session.option.voiceKey);
      list.push(session.option);
    }
    extra(voices.defaultChoice, voices.defaultLabel);
    for (const take of narration.takes) extra(take.voice, take.label);
    return list;
  };
  const optionFor = (key) => allOptions().find((o) => o.voiceKey === key) ?? null;
  const currentOption = () => (session.voiceKey ? optionFor(session.voiceKey) : null);
  const currentChoice = () => {
    const option = currentOption();
    return option ? buildChoice(option, session.tuning[option.provider]) : null;
  };
  const voiceName = (key, fallback) => optionFor(key)?.name ?? fallback;
  const draftBusy = () => Boolean(narration.activeJobId);

  // ---------- kerangka ----------
  const titleEl = h("h1", { tabindex: "-1" });
  const stepperEl = h("div");
  const scriptWarnEl = h("div");
  const voiceEl = h("section", { class: "card", "aria-labelledby": "sv-voice-h" });
  const previewEl = h("section", { class: "card", "aria-labelledby": "sv-prev-h" });
  const sloganEl = h("section", { class: "card", "aria-labelledby": "sv-slogan-h" });
  const takesEl = h("section", { class: "card", "aria-labelledby": "sv-take-h" });
  const footerEl = h("div", { class: "naskah-bar-row" });
  mount(
    root,
    backLink(),
    h("div", { class: "page-head" }, h("div", null, h("p", { class: "eyebrow", text: "Suara" }), titleEl)),
    stepperEl,
    h(
      "div",
      { class: "stage-page" },
      scriptWarnEl,
      voiceEl,
      previewEl,
      sloganEl,
      takesEl,
      h("div", { class: "sticky-save naskah-bar stage-footer" }, footerEl),
    ),
  );

  // ---------- pelacak job (log live per kartu) ----------
  const trackers = [];
  /** Kartu log untuk satu job di `slot`. Selesai sukses → kartu ditutup dan `onEnd` dipanggil; gagal → pesan tetap tampil. */
  const jobTracker = (slot, onEnd) => {
    const tracker = { id: null, log: null };
    let renderHead = null;
    tracker.start = async (summary) => {
      if (tracker.id === summary.id) return;
      tracker.id = summary.id;
      tracker.log = logView({ empty: "Menunggu log…" });
      const head = h("div", { class: "card-head" });
      const outcome = h("div");
      const panel = h("section", { class: "subcard job-panel" }, head, outcome, tracker.log.el);
      let ended = false;
      renderHead = (job) => {
        const kind = JOB_KIND_LABEL[job.kind] ?? "Proses";
        panel.setAttribute("aria-label", `Log ${kind.toLowerCase()}`);
        mount(
          head,
          h("h3", { text: kind }),
          jobStateBadge(job.state),
          h("a", { class: "small", href: `#/proses/${encodeURIComponent(job.id)}`, text: "Buka halaman proses" }),
        );
        mount(
          outcome,
          job.state === "failed" && callout("err", `${kind} gagal`, h("p", { class: "pre", text: job.error ?? "Tanpa keterangan." })),
          job.state === "canceled" && callout("info", `${kind} dibatalkan`, null),
          job.state === "interrupted" && callout("warn", `${kind} terputus`, h("p", { text: job.error ?? "" })),
        );
        if (job.state !== "running" && !ended) {
          ended = true;
          if (job.state === "done") slot.replaceChildren();
          onEnd(job);
        }
      };
      renderHead(summary);
      mount(slot, panel);
      try {
        const job = await api.get(`/api/jobs/${seg(summary.id)}`);
        if (!ctx.isActive() || tracker.id !== job.id) return;
        for (const entry of job.logs) tracker.log.add(entry);
        renderHead(job);
      } catch {
        // Log awal gagal dimuat; baris baru tetap masuk lewat SSE.
      }
    };
    tracker.update = (job) => renderHead?.(job);
    trackers.push(tracker);
    return tracker;
  };

  const previewJobEl = h("div");
  const sloganJobEl = h("div");
  const takeJobEl = h("div");

  const onDraftJobEnd = (job) => {
    const result = job.result && typeof job.result === "object" ? job.result : null;
    const videoId = result?.videoId ?? job.videoId;
    if (job.kind === "make" && job.state === "done" && videoId) {
      sessions.delete(id);
      ctx.navigate(`#/video/${encodeURIComponent(videoId)}`);
      return;
    }
    if (narration.activeJobId === job.id) narration.activeJobId = null;
    renderBusy();
    reloadNarration();
  };
  const previewTracker = jobTracker(previewJobEl, onDraftJobEnd);
  const takeTracker = jobTracker(takeJobEl, onDraftJobEnd);
  const sloganTracker = jobTracker(sloganJobEl, (job) => {
    if (slogan.activeJobId === job.id) slogan.activeJobId = null;
    renderSloganBusy();
    reloadSlogan();
  });

  /** Job naskah ini (take/cuplikan/pembuatan video) → kartu yang sesuai. */
  const trackDraftJob = async (summary) => {
    let job = summary;
    if (!job.kind) {
      try {
        job = await api.get(`/api/jobs/${seg(summary.id)}`);
      } catch {
        return;
      }
      if (!ctx.isActive()) return;
    }
    (job.kind === "preview" ? previewTracker : takeTracker).start(job);
  };
  const knownJob = (jobId) => ctx.jobs.get(jobId) ?? { id: jobId, title: "Proses berjalan", state: "running" };

  ctx.on("log", ({ jobId, entry }) => {
    for (const tracker of trackers) if (tracker.id === jobId) tracker.log?.add(entry);
  });
  ctx.on("job", (job) => {
    const tracker = trackers.find((t) => t.id === job.id);
    if (tracker) {
      tracker.update(job);
      return;
    }
    if (job.state !== "running") return;
    if (job.draftId === id) {
      narration.activeJobId = job.id;
      trackDraftJob(job);
      renderBusy();
    } else if (job.kind === "slogan") {
      slogan.activeJobId = job.id;
      sloganTracker.start(job);
      renderSloganBusy();
    }
  });

  // ---------- 1. pilih suara ----------
  const voiceSelect = h("select", { class: "input" });
  const voiceNoteEl = h("span");
  const tuningEl = h("div");
  const defaultRowEl = h("div", { class: "row" });
  const problemsEl = h("div");

  const renderVoiceSelect = () => {
    const groups = new Map();
    for (const option of allOptions()) {
      if (!groups.has(option.group)) groups.set(option.group, []);
      groups.get(option.group).push(option);
    }
    mount(
      voiceSelect,
      !session.voiceKey && h("option", { value: "", text: "Pilih suara…", disabled: true }),
      [...groups].map(([group, options]) =>
        h(
          "optgroup",
          { label: group },
          options.map((option) => {
            const available = voices.providers[option.provider] !== false;
            return h("option", {
              value: option.voiceKey,
              disabled: !available && option.voiceKey !== session.voiceKey,
              text: available ? option.name : `${option.name} (belum diatur)`,
            });
          }),
        ),
      ),
    );
    voiceSelect.value = session.voiceKey ?? "";
    voiceNoteEl.textContent = currentOption()?.note || "Suara yang membacakan seluruh narasi.";
  };

  voiceSelect.addEventListener("change", () => {
    const before = currentOption()?.provider;
    session.voiceKey = voiceSelect.value || null;
    session.option = currentOption();
    voiceNoteEl.textContent = session.option?.note || "Suara yang membacakan seluruh narasi.";
    if (session.option?.provider !== before) renderTuning();
    onChoiceChange(true);
  });

  const renderTuning = () => {
    const option = currentOption();
    if (!option) {
      tuningEl.replaceChildren();
      return;
    }
    const tuning = session.tuning[option.provider];
    if (option.provider === "gemini") {
      const area = h("textarea", { class: "input textarea", rows: "3", maxlength: String(MAX_STYLE), placeholder: "Mis. Bicara santai seperti ngobrol dengan teman, tempo agak cepat." });
      area.value = tuning.style ?? "";
      const counter = h("span");
      const chips = h("div", { class: "preset-chips", role: "group", "aria-label": "Contoh gaya bicara" });
      const renderChips = () =>
        mount(
          chips,
          voices.stylePresets.map((preset) =>
            h("button", {
              type: "button",
              class: "chip",
              "aria-pressed": String(tuning.style === preset.style),
              title: preset.style,
              text: preset.label,
              onclick: () => {
                tuning.style = preset.style;
                area.value = preset.style;
                updateStyle();
              },
            }),
          ),
        );
      const updateStyle = () => {
        counter.textContent = `${countChars(area.value)}/${MAX_STYLE} karakter. Arahan cara membaca dalam bahasa bebas; kosongkan untuk gaya bawaan.`;
        renderChips();
        onChoiceChange(false);
      };
      area.addEventListener("input", () => {
        tuning.style = area.value;
        updateStyle();
      });
      const emphasis = toggle("Tekankan kata kunci", tuning.emphasis, {}, "Kata kunci di naskah dibaca lebih tegas.");
      emphasis.input.addEventListener("change", () => {
        tuning.emphasis = emphasis.input.checked;
        onChoiceChange(false);
      });
      const contextual = toggle(
        "Intonasi ikut konteks",
        tuning.contextual,
        {},
        "Sebelum merekam take, Claude mengarahkan intonasi tiap babak sesuai isinya (kesal di masalah, semangat di solusi, bangga menyebut istilah …) mengikuti pola narator patokan. Tambah ±30–60 detik per take; cuplikan gaya tidak memakainya.",
      );
      contextual.input.addEventListener("change", () => {
        tuning.contextual = contextual.input.checked;
        onChoiceChange(false);
      });
      counter.textContent = `${countChars(area.value)}/${MAX_STYLE} karakter. Arahan cara membaca dalam bahasa bebas; kosongkan untuk gaya bawaan.`;
      renderChips();
      const styleField = field("Gaya bicara", area, counter);
      styleField.append(chips);
      mount(tuningEl, styleField, emphasis.el, contextual.el);
      return;
    }
    if (option.provider === "edge") {
      const numberInput = (key, unit, range, label, hint) => {
        const input = h("input", { class: "input input-num", type: "number", step: "1", min: String(range.min), max: String(range.max), inputmode: "numeric" });
        input.value = String(parseSigned(tuning[key]));
        input.addEventListener("input", () => {
          const value = Number(input.value);
          const ok = input.value.trim() !== "" && Number.isInteger(value) && value >= range.min && value <= range.max;
          input.setAttribute("aria-invalid", String(!ok));
          if (!ok) return;
          tuning[key] = signed(value, unit);
          onChoiceChange(false);
        });
        input.addEventListener("change", () => {
          input.value = String(parseSigned(tuning[key]));
          input.setAttribute("aria-invalid", "false");
        });
        return field(label, input, hint);
      };
      mount(
        tuningEl,
        h(
          "div",
          { class: "grid-2" },
          numberInput("rate", "%", EDGE_RATE, "Tempo (%)", "−50 sampai +100. 0 = normal, positif = lebih cepat."),
          numberInput("pitch", "Hz", EDGE_PITCH, "Nada (Hz)", "−50 sampai +50. 0 = normal, positif = lebih tinggi."),
        ),
      );
      return;
    }
    const sliders = ELEVEN_SLIDERS.map(([key, label, min, max, step, hint]) => {
      const input = h("input", { class: "range", type: "range", min: String(min), max: String(max), step: String(step) });
      input.value = String(tuning[key]);
      const out = h("output", { class: "range-value", for: input.id || (input.id = uid("rng")), text: decimal(tuning[key]) });
      input.addEventListener("input", () => {
        tuning[key] = Number(input.value);
        out.textContent = decimal(tuning[key]);
        onChoiceChange(false);
      });
      const wrap = field(label, input, hint);
      wrap.querySelector("label").append(" ", out);
      return wrap;
    });
    const tagModel = /^eleven_v[34]/.test(tuning.model ?? "");
    const contextual = toggle(
      "Intonasi ikut konteks",
      tuning.contextual && tagModel,
      { disabled: !tagModel },
      tagModel
        ? "Sebelum merekam take, Claude menyisipkan audio tag [ … ] di tiap babak sesuai isinya (kesal di masalah, semangat di solusi, bangga menyebut istilah …) mengikuti pola narator patokan."
        : `Butuh model eleven_v4 atau eleven_v3 (sekarang ${tuning.model}).`,
    );
    contextual.input.addEventListener("change", () => {
      tuning.contextual = contextual.input.checked;
      onChoiceChange(false);
    });
    const v4Note =
      tuning.model?.startsWith("eleven_v4") &&
      h("p", { class: "hint", text: "Eleven v4: Gaya diabaikan; Kecepatan diterapkan sesudah rekaman (tempo diubah tanpa mengubah nada)." });
    mount(tuningEl, h("div", { class: "grid-2" }, sliders), v4Note, contextual.el);
  };

  const renderDefaultRow = () => {
    const choice = currentChoice();
    const isDefault = sameChoice(choice, voices.defaultChoice);
    const setDefault = asyncButton(
      [icon("check", 14), "Jadikan suara default"],
      async () => {
        const chosen = currentChoice();
        if (!chosen) return;
        try {
          const result = await api.put("/api/voices/default", { choice: chosen });
          if (!ctx.isActive()) return;
          voices.defaultChoice = result.defaultChoice;
          voices.defaultLabel = result.defaultLabel;
          toast(`Suara default sekarang: ${result.defaultLabel}`, "ok");
          renderDefaultRow();
        } catch (error) {
          if (ctx.isActive()) toast(error.message, "err");
        }
      },
      { class: "btn btn-sm" },
    );
    setDefault.disabled = !choice || isDefault;
    mount(
      defaultRowEl,
      isDefault ? badge("Default", "ok", { title: "Suara & pengaturan ini dipakai autopilot dan video sekali jadi." }) : setDefault,
      h("span", {
        class: "hint grow",
        text: isDefault
          ? "Pilihan ini sama dengan suara default (dipakai autopilot dan video sekali jadi)."
          : `Default sekarang: ${voices.defaultLabel || "belum diatur"}. Default dipakai autopilot dan video sekali jadi.`,
      }),
    );
  };

  const renderVoiceSection = () => {
    renderVoiceSelect();
    renderTuning();
    renderDefaultRow();
    mount(
      problemsEl,
      voices.problems.length > 0 &&
        callout("warn", "Sebagian daftar suara tidak tersedia", h("ul", null, voices.problems.map((problem) => h("li", { text: problem })))),
    );
  };

  mount(
    voiceEl,
    h("div", { class: "card-head" }, h("h2", { id: "sv-voice-h", text: "1. Pilih suara" })),
    problemsEl,
    field("Suara narator", voiceSelect, voiceNoteEl),
    tuningEl,
    defaultRowEl,
  );

  /** Pilihan suara/pengaturan berubah → bagian yang bergantung padanya ikut diperbarui. */
  function onChoiceChange(voiceChanged) {
    renderDefaultRow();
    renderPreviewPicker();
    renderRecordSummary();
    if (voiceChanged) {
      renderPreviewSection();
      renderSlogan();
    }
  }

  // ---------- 2. coba gaya bicara ----------
  const previewPickerEl = h("div");
  const previewResultsEl = h("div");
  const previewBtn = asyncButton([icon("play", 14), "Dengarkan cuplikan"], () => startPreview(), { class: "btn btn-primary" });
  const previewHintEl = h("span", { class: "hint" });

  /** Gaya yang dicentang → daftar teks gaya unik (maks 6). */
  const pickedStyles = () => {
    const style = session.tuning.gemini?.style?.trim() ?? "";
    const styles = [];
    for (const pick of session.picks ?? []) {
      const text = pick === "current" ? style : (voices.stylePresets[Number(pick.slice(7))]?.style ?? "");
      if (text && !styles.includes(text)) styles.push(text);
    }
    return styles.slice(0, MAX_PREVIEW_STYLES);
  };

  const renderPreviewPicker = () => {
    if (currentOption()?.provider !== "gemini") return;
    const style = session.tuning.gemini.style?.trim() ?? "";
    session.picks ??= new Set(["current", "preset:0", "preset:1"].filter((pick) => pick === "current" || voices.stylePresets[Number(pick.slice(7))]));
    const samePreset = voices.stylePresets.find((preset) => preset.style === style);
    const entries = [
      samePreset
        ? ["current", "Gaya sekarang", `Sama dengan contoh “${samePreset.label}”.`, true]
        : ["current", "Gaya sekarang", style || "Isi “Gaya bicara” dulu untuk mencoba gaya sendiri.", !style],
      ...voices.stylePresets.map((preset, index) => [`preset:${index}`, preset.label, preset.style, false]),
    ];
    const full = pickedStyles().length >= MAX_PREVIEW_STYLES;
    mount(
      previewPickerEl,
      h(
        "fieldset",
        { class: "fieldset" },
        h("legend", { text: `Gaya yang dicoba (maks ${MAX_PREVIEW_STYLES})` }),
        h(
          "div",
          { class: "style-picks" },
          entries.map(([key, label, text, empty]) => {
            const checked = session.picks.has(key) && !empty;
            return h(
              "label",
              { class: ["check", "style-pick", (empty || (full && !checked)) && "is-disabled"] },
              h("input", {
                type: "checkbox",
                checked,
                disabled: empty || (full && !checked),
                onchange: (event) => {
                  if (event.target.checked) session.picks.add(key);
                  else session.picks.delete(key);
                  renderPreviewPicker();
                },
              }),
              h("span", { class: "style-pick-body" }, h("strong", { text: label }), h("span", { class: "small muted", text: excerpt(text, 140) })),
            );
          }),
        ),
      ),
    );
    renderPreviewButton();
  };

  const renderPreviewButton = () => {
    const count = pickedStyles().length;
    previewBtn.disabled = draftBusy() || count === 0;
    previewHintEl.textContent = draftBusy()
      ? "Tunggu proses untuk naskah ini selesai dulu."
      : count
        ? `${count} gaya dipilih · tiap cuplikan beberapa detik.`
        : "Centang minimal satu gaya.";
  };

  async function startPreview() {
    const choice = currentChoice();
    const styles = pickedStyles();
    if (!choice || choice.provider !== "gemini" || !styles.length || draftBusy()) return;
    try {
      const job = await api.post(`/api/drafts/${seg(id)}/previews`, { choice, styles });
      if (!ctx.isActive()) return;
      narration.activeJobId = job.id;
      previewTracker.start(job);
      renderBusy();
    } catch (error) {
      if (ctx.isActive()) toast(error.message, "err");
    }
  }

  const presetLabel = (style) => voices.stylePresets.find((preset) => preset.style === style)?.label ?? "Gaya sendiri";

  let previewKey = null;
  const renderPreviewResults = () => {
    const set = narration.previews;
    const key = currentOption()?.voiceKey;
    // Render ulang hanya kalau isinya berubah, supaya cuplikan yang sedang diputar tidak terhenti.
    const renderKey = JSON.stringify([set, key, currentOption()?.provider === "gemini"]);
    if (renderKey === previewKey) return;
    previewKey = renderKey;
    if (!set || currentOption()?.provider !== "gemini") {
      previewResultsEl.replaceChildren();
      return;
    }
    mount(
      previewResultsEl,
      h(
        "div",
        { class: "preview-head" },
        h("h3", { text: "Cuplikan terakhir" }),
        h("time", { class: "small muted", datetime: set.createdAt, text: relativeTime(set.createdAt) }),
      ),
      set.items.some((item) => voiceKeyOf(item.voice) !== key) &&
        h("p", { class: "hint", text: `Dibacakan dengan ${voiceName(voiceKeyOf(set.items[0].voice), "suara lain")}, bukan suara yang dipilih sekarang.` }),
      h(
        "ul",
        { class: "clip-list" },
        set.items.map((item) =>
          h(
            "li",
            { class: "clip" },
            h("div", { class: "clip-head" }, h("strong", { text: presetLabel(item.style) }), h("span", { class: "small muted", text: `#${item.index + 1}` })),
            h("p", { class: "small clip-text", text: item.style }),
            item.error
              ? h("p", { class: "small text-err", text: `Gagal: ${item.error}` })
              : audioPlayer(item.audioUrl, `Cuplikan ${presetLabel(item.style)}`),
            !item.error &&
              h("button", {
                type: "button",
                class: "btn btn-sm",
                text: "Pakai gaya ini",
                onclick: () => {
                  session.tuning.gemini.style = item.style;
                  renderTuning();
                  onChoiceChange(false);
                  toast("Gaya bicara diganti. Rekam take untuk mendengar narasi lengkapnya.", "ok");
                },
              }),
          ),
        ),
      ),
    );
  };

  function renderPreviewSection() {
    if (currentOption()?.provider !== "gemini") {
      mount(
        previewEl,
        h("div", { class: "card-head" }, h("h2", { id: "sv-prev-h", text: "2. Coba gaya bicara" })),
        h("p", { class: "hint", text: "Cuplikan gaya bicara hanya untuk suara Gemini (yang bisa diarahkan dengan teks). Pilih suara Gemini untuk membandingkan beberapa gaya sekaligus." }),
      );
      return;
    }
    mount(
      previewEl,
      h("div", { class: "card-head" }, h("h2", { id: "sv-prev-h", text: "2. Coba gaya bicara" })),
      h("p", { class: "hint", text: "Dengarkan potongan pendek (hook + babak pertama) dengan beberapa gaya sekaligus. Cepat dan murah — bandingkan dulu sebelum merekam take lengkap." }),
      h("figure", { class: "sample-text" }, h("figcaption", { class: "small muted", text: "Yang dibacakan:" }), h("blockquote", { text: narration.sampleText })),
      previewPickerEl,
      h("div", { class: "row" }, previewBtn, previewHintEl),
      previewJobEl,
      previewResultsEl,
    );
    renderPreviewPicker();
    renderPreviewResults();
  }

  // ---------- 3. slogan penutup ----------
  const sloganStatusEl = h("div");
  const sloganCandidatesEl = h("div");
  const sloganBtn = asyncButton([icon("mic", 14), "Rekam kandidat slogan"], () => startSlogan(), { class: "btn" });
  const sloganHintEl = h("span", { class: "hint" });

  const unlock = (voiceKey) =>
    asyncButton(
      "Lepas kunci",
      async () => {
        try {
          const fresh = await api.del("/api/slogan/locked", { voiceKey });
          if (!ctx.isActive()) return;
          slogan = fresh;
          toast("Kunci slogan dilepas. Take baru merekam penutupnya sendiri.", "ok");
          renderSlogan();
          renderRecordSummary();
        } catch (error) {
          if (ctx.isActive()) toast(error.message, "err");
        }
      },
      { class: "btn btn-sm" },
    );

  const renderSloganBusy = () => {
    const option = currentOption();
    sloganBtn.disabled = Boolean(slogan.activeJobId) || !option;
    sloganHintEl.textContent = slogan.activeJobId
      ? "Kandidat slogan sedang direkam…"
      : option?.provider === "edge"
        ? "Edge selalu menghasilkan 1 kandidat (hasilnya selalu sama)."
        : option?.provider === "elevenlabs"
          ? "4 kandidat dengan pengaturan yang sama; tiap rekaman sedikit berbeda."
          : "4 kandidat: gaya sekarang dulu, lalu contoh gaya lain.";
  };

  let sloganKey = null;
  function renderSlogan() {
    const key = currentOption()?.voiceKey ?? null;
    renderSloganBusy();
    // Render ulang hanya kalau isinya berubah, supaya klip yang sedang diputar tidak terhenti.
    const renderKey = JSON.stringify([slogan.locked, slogan.candidates, key]);
    if (renderKey === sloganKey) return;
    sloganKey = renderKey;
    const locked = key ? slogan.locked.find((clip) => clip.voiceKey === key) : null;
    mount(
      sloganStatusEl,
      locked && locked.current
        ? h(
            "div",
            { class: "subcard slogan-locked" },
            h(
              "div",
              { class: "clip-head" },
              badge([icon("lock", 12), "Terkunci"], "ok"),
              h("span", { class: "small muted grow", text: `${locked.label} · ${formatDuration(locked.durationMs / 1000)}` }),
              unlock(key),
            ),
            audioPlayer(locked.audioUrl, "Slogan terkunci"),
            h("p", { class: "hint", text: "Setiap take baru dengan suara ini memakai klip ini sebagai penutup." }),
          )
        : locked
          ? callout(
              "warn",
              "Slogan terkunci sudah tidak cocok",
              h("p", { text: "Teks ajakan follow berubah sejak slogan ini direkam, jadi klip ini tidak dipakai. Rekam kandidat baru lalu kunci lagi." }),
              h("div", { class: "row" }, unlock(key)),
            )
          : callout(
              "info",
              "Belum ada slogan terkunci untuk suara ini",
              h("p", { text: "Penutupnya direkam baru di setiap take, jadi bisa terdengar sedikit berbeda di tiap video." }),
            ),
    );
    const candidates = key ? slogan.candidates.filter((clip) => clip.voiceKey === key) : [];
    mount(
      sloganCandidatesEl,
      candidates.length > 0 && [
        h("h3", { class: "clip-title", text: "Kandidat" }),
        h(
          "ul",
          { class: "clip-list" },
          candidates.map((clip, index) =>
            h(
              "li",
              { class: "clip" },
              h(
                "div",
                { class: "clip-head" },
                h("strong", { text: `Kandidat ${index + 1}` }),
                !clip.current && badge("Teks lama", "warn", { title: "Direkam dengan teks ajakan follow sebelumnya" }),
                locked?.id === clip.id && badge([icon("lock", 12), "Terkunci"], "ok"),
                h("span", { class: "small muted", text: `${formatDuration(clip.durationMs / 1000)} · ${relativeTime(clip.createdAt)}` }),
              ),
              clip.voice.provider === "gemini" && h("p", { class: "small clip-text", text: tuningSummary(clip.voice) }),
              audioPlayer(clip.audioUrl, `Kandidat slogan ${index + 1}`),
              locked?.id !== clip.id &&
                asyncButton(
                  [icon("lock", 14), "Kunci slogan ini"],
                  async () => {
                    try {
                      const fresh = await api.post("/api/slogan/lock", { id: clip.id });
                      if (!ctx.isActive()) return;
                      slogan = fresh;
                      toast("Slogan dikunci untuk suara ini.", "ok");
                      renderSlogan();
                      renderRecordSummary();
                    } catch (error) {
                      if (ctx.isActive()) toast(error.message, "err");
                    }
                  },
                  { class: "btn btn-sm", disabled: !clip.current, title: clip.current ? null : "Teks slogannya sudah lama; rekam kandidat baru." },
                ),
            ),
          ),
        ),
      ],
    );
  }

  async function startSlogan() {
    const choice = currentChoice();
    if (!choice || slogan.activeJobId) return;
    try {
      const job = await api.post("/api/slogan/candidates", { choice });
      if (!ctx.isActive()) return;
      slogan.activeJobId = job.id;
      sloganTracker.start(job);
      renderSloganBusy();
    } catch (error) {
      if (ctx.isActive()) toast(error.message, "err");
    }
  }

  mount(
    sloganEl,
    h("div", { class: "card-head" }, h("h2", { id: "sv-slogan-h", text: "3. Slogan penutup" })),
    h("p", null, "Ajakan follow di akhir setiap video: ", h("q", { text: narration.cta || slogan.text })),
    h("p", { class: "hint", text: "Kunci satu rekaman slogan per suara supaya penutupnya terdengar sama persis di setiap video." }),
    sloganStatusEl,
    h("div", { class: "row" }, sloganBtn, sloganHintEl),
    sloganJobEl,
    sloganCandidatesEl,
    h("p", { class: "hint", text: "Take yang sudah direkam tetap memakai penutup yang direkam bersamanya." }),
  );

  // ---------- 4. rekam narasi lengkap ----------
  const recordSummaryEl = h("p", { class: "small record-summary" });
  const busyEl = h("div");
  const takeListEl = h("div");
  const recordBtn = asyncButton([icon("mic"), "Rekam take"], () => startTake(), { class: "btn btn-primary" });

  function renderRecordSummary() {
    const option = currentOption();
    const choice = currentChoice();
    const locked = option && slogan.locked.find((clip) => clip.voiceKey === option.voiceKey && clip.current);
    mount(
      recordSummaryEl,
      choice
        ? [
            h("strong", { text: option.name }),
            ` · ${tuningSummary(choice)} · `,
            locked ? "penutup: slogan terkunci" : "penutup direkam baru",
          ]
        : "Pilih suara dulu.",
    );
  }

  async function startTake() {
    const choice = currentChoice();
    if (!choice || draftBusy()) return;
    try {
      const job = await api.post(`/api/drafts/${seg(id)}/takes`, { choice });
      if (!ctx.isActive()) return;
      narration.activeJobId = job.id;
      takeTracker.start(job);
      renderBusy();
    } catch (error) {
      if (ctx.isActive()) toast(error.message, "err");
    }
  }

  const chooseTake = async (number) => {
    try {
      const fresh = await api.put(`/api/drafts/${seg(id)}/takes/chosen`, { number });
      if (!ctx.isActive()) return;
      narration = fresh;
      toast(number === null ? "Take batal dipakai." : `Take ${number} dipakai untuk video.`, "ok");
      renderNarration();
    } catch (error) {
      if (ctx.isActive()) toast(error.message, "err");
    }
  };

  const deleteTake = async (take) => {
    const ok = await confirmDialog({
      title: `Hapus take ${take.number}?`,
      body: h("p", {
        text:
          take.number === narration.chosenTake
            ? "Rekaman ini dihapus permanen dan tidak lagi dipakai untuk video."
            : "Rekaman ini dihapus permanen.",
      }),
      confirmText: "Hapus take",
      danger: true,
    });
    if (!ok || !ctx.isActive()) return;
    try {
      const fresh = await api.del(`/api/drafts/${seg(id)}/takes/${take.number}`, {});
      if (!ctx.isActive()) return;
      narration = fresh;
      toast(`Take ${take.number} dihapus.`, "ok");
      renderNarration();
      takeListEl.querySelector("h3")?.focus();
    } catch (error) {
      if (ctx.isActive()) toast(error.message, "err");
    }
  };

  /** Player per take dipakai ulang antar-render (memindahkan elemen tidak menghentikan audio yang sedang diputar). */
  const takeAudio = new Map();
  const takeItem = (take) => {
    const chosen = take.number === narration.chosenTake;
    const headingId = uid("take");
    let player = takeAudio.get(take.audioUrl);
    if (!player) {
      player = { audio: audioPlayer(take.audioUrl, `Take ${take.number}`), chips: [], scenes: [] };
      const { audio } = player;
      audio?.addEventListener("timeupdate", () => {
        const ms = audio.currentTime * 1000;
        player.scenes.forEach((scene, index) => {
          if (ms >= scene.startMs && ms < scene.endMs) player.chips[index]?.setAttribute("aria-current", "true");
          else player.chips[index]?.removeAttribute("aria-current");
        });
      });
      takeAudio.set(take.audioUrl, player);
    }
    const { audio } = player;
    const chips = take.scenes.map((scene) =>
      h(
        "button",
        {
          type: "button",
          class: "chip scene-chip",
          title: scene.text,
          "aria-label": `Putar take ${take.number} dari ${scene.label} (${formatDuration(scene.startMs / 1000)})`,
          onclick: () => {
            if (!audio) return;
            audio.currentTime = scene.startMs / 1000;
            audio.play().catch(() => {});
          },
        },
        h("span", { text: scene.label }),
        h("span", { class: "chip-count", text: formatDuration(scene.startMs / 1000) }),
      ),
    );
    player.chips = chips;
    player.scenes = take.scenes;
    return h(
      "li",
      { class: ["take", chosen && "is-chosen", !take.current && "is-stale"], "aria-labelledby": headingId },
      h(
        "div",
        { class: "take-head" },
        h("h3", { id: headingId, tabindex: "-1", text: `Take ${take.number}` }),
        chosen && badge("Dipakai", "ok"),
        take.slogan === "tetap" && badge("Slogan tetap", "accent"),
        take.slogan === "baru" && badge("Penutup direkam baru", "neutral"),
        !take.current && badge("Basi — naskah berubah", "warn"),
        take.fallbackReason && badge("Suara cadangan", "warn"),
      ),
      h(
        "p",
        { class: "small take-meta" },
        h("strong", { text: voiceName(take.voiceKey, take.label) }),
        ` · ${tuningSummary(take.voice)} · `,
        h("time", { datetime: take.createdAt, text: relativeTime(take.createdAt) }),
        ` · ${formatDuration(take.durationMs / 1000)}`,
      ),
      take.fallbackReason && h("p", { class: "small text-warn", text: `Direkam dengan Edge karena: ${take.fallbackReason}` }),
      audio,
      chips.length > 0 && h("div", { class: "scene-chips", role: "group", "aria-label": `Lompat ke babak di take ${take.number}` }, chips),
      h(
        "div",
        { class: "row" },
        chosen
          ? asyncButton("Batal pakai", () => chooseTake(null), { class: "btn btn-sm" })
          : asyncButton([icon("check", 14), "Pakai take ini"], () => chooseTake(take.number), {
              class: "btn btn-sm btn-primary",
              disabled: !take.current,
              title: take.current ? null : "Naskah berubah setelah take ini direkam; rekam ulang.",
            }),
        asyncButton([icon("trash", 14), h("span", { class: "sr-only", text: `Hapus take ${take.number}` })], () => deleteTake(take), {
          class: "btn btn-sm btn-icon btn-danger-ghost",
          title: "Hapus take",
        }),
      ),
    );
  };

  let takesKey = null;
  const renderTakes = () => {
    const key = JSON.stringify([narration.takes, narration.chosenTake]);
    if (key === takesKey) return;
    takesKey = key;
    const urls = new Set(narration.takes.map((take) => take.audioUrl));
    for (const url of takeAudio.keys()) if (!urls.has(url)) takeAudio.delete(url);
    mount(
      takeListEl,
      narration.takes.length
        ? h("ol", { class: "take-list", "aria-label": "Daftar take narasi" }, narration.takes.map(takeItem))
        : emptyState("Belum ada take", "Rekam take pertama dengan suara dan gaya di atas, lalu dengarkan hasilnya di sini."),
    );
  };

  mount(
    takesEl,
    h("div", { class: "card-head" }, h("h2", { id: "sv-take-h", text: "4. Rekam narasi lengkap" })),
    h("p", { class: "hint", text: "Seluruh naskah dibacakan dengan suara dan gaya di atas (±1–2 menit). Rekam beberapa take, bandingkan, lalu pilih satu untuk videonya." }),
    recordSummaryEl,
    busyEl,
    h("div", { class: "row" }, recordBtn),
    takeJobEl,
    takeListEl,
  );

  /** Status tombol yang terkunci selama naskah ini punya job berjalan. */
  function renderBusy() {
    recordBtn.disabled = draftBusy() || !currentChoice();
    const job = narration.activeJobId ? ctx.jobs.get(narration.activeJobId) : null;
    mount(
      busyEl,
      draftBusy() &&
        job?.kind === "make" &&
        callout(
          "info",
          "Video sedang dibuat dari naskah ini",
          h("p", null, "Rekam take baru setelah prosesnya selesai. ", h("a", { href: `#/naskah/${encodeURIComponent(id)}/video`, text: "Lihat di tahap Video" })),
        ),
    );
    renderPreviewButton();
  }

  // ---------- footer & stepper ----------
  const renderFooter = () => {
    const ready = narration.ready;
    const reason = ready
      ? null
      : narration.chosenTake !== null
        ? "Take yang dipilih sudah basi. Rekam ulang lalu pilih take baru."
        : narration.takes.length
          ? "Pilih take yang mau dipakai."
          : "Rekam take dulu lalu pilih satu.";
    const next = ready
      ? h("a", { class: "btn btn-primary", href: `#/naskah/${encodeURIComponent(id)}/video` }, "Lanjut ke Video", h("span", { "aria-hidden": "true", text: "→" }))
      : h("button", { type: "button", class: "btn btn-primary", disabled: true, "aria-describedby": "sv-next-hint" }, "Lanjut ke Video", h("span", { "aria-hidden": "true", text: "→" }));
    mount(
      footerEl,
      h("a", { class: "btn", href: `#/naskah/${encodeURIComponent(id)}` }, h("span", { "aria-hidden": "true", text: "←" }), "Naskah"),
      h(
        "span",
        { class: "naskah-stats", id: "sv-next-hint" },
        ready ? [icon("check", 14), ` Take ${narration.chosenTake} dipakai.`] : reason,
      ),
      h("div", { class: "naskah-bar-actions" }, next),
    );
  };

  const renderHeader = () => {
    titleEl.textContent = detail.script.title;
    ctx.setTitle(`Suara: ${detail.script.title}`);
    mount(stepperEl, productionStepper(id, "suara", { naskah: !detail.check.errors.length, suara: narration.ready }));
    const errors = detail.check.errors.length;
    mount(
      scriptWarnEl,
      errors > 0 &&
        callout(
          "warn",
          `Naskah masih punya ${errors} error`,
          h("p", null, "Betulkan dulu di ", h("a", { href: `#/naskah/${encodeURIComponent(id)}`, text: "tahap Naskah" }), " supaya narasinya bisa direkam."),
        ),
    );
  };

  function renderNarration() {
    renderHeader();
    renderTakes();
    renderPreviewResults();
    renderFooter();
    renderBusy();
  }

  // ---------- refresh ----------
  const reloadNarration = async () => {
    let fresh;
    let freshDetail;
    try {
      [freshDetail, fresh] = await Promise.all([api.get(`/api/drafts/${seg(id)}`), api.get(`/api/drafts/${seg(id)}/narration`)]);
    } catch (error) {
      if (ctx.isActive() && error.status === 404) {
        sessions.delete(id);
        await showGone(root, ctx, id, error);
      }
      return;
    }
    if (!ctx.isActive()) return;
    detail = freshDetail;
    narration = fresh;
    renderNarration();
    if (narration.activeJobId && !trackers.some((t) => t.id === narration.activeJobId)) trackDraftJob(knownJob(narration.activeJobId));
  };

  const reloadSlogan = async () => {
    try {
      const fresh = await api.get("/api/slogan");
      if (!ctx.isActive()) return;
      slogan = fresh;
      renderSlogan();
      renderRecordSummary();
      if (slogan.activeJobId && sloganTracker.id !== slogan.activeJobId) sloganTracker.start(knownJob(slogan.activeJobId));
    } catch {
      // Tampilan lama dibiarkan; event berikutnya mencoba lagi.
    }
  };

  const reloadVoices = async () => {
    try {
      const fresh = await api.get("/api/voices");
      if (!ctx.isActive()) return;
      const optionsChanged = JSON.stringify(fresh.options) !== JSON.stringify(voices.options);
      voices = fresh;
      if (optionsChanged) renderVoiceSection();
      else renderDefaultRow();
    } catch {
      // Tampilan lama dibiarkan.
    }
  };

  const reloadNarrationSoon = debounce(reloadNarration, 250);
  const reloadVoicesSoon = debounce(() => {
    reloadVoices();
    reloadSlogan();
  }, 250);
  ctx.on("drafts", reloadNarrationSoon);
  ctx.on("resync", () => {
    reloadNarrationSoon();
    reloadVoicesSoon();
  });
  ctx.on("voices", reloadVoicesSoon);

  // ---------- mulai ----------
  renderVoiceSection();
  renderPreviewSection();
  renderSlogan();
  renderRecordSummary();
  renderNarration();
  if (narration.activeJobId) trackDraftJob(knownJob(narration.activeJobId));
  if (slogan.activeJobId) sloganTracker.start(knownJob(slogan.activeJobId));
}

/** Halaman `#/pengaturan` — form pengaturan (PUT deep-partial) + bagian suara/audisi. */
import { api } from "../api.js";
import {
  asyncButton,
  callout,
  errorBox,
  extLink,
  field,
  h,
  icon,
  mount,
  pageHeader,
  PLATFORM_LABEL,
  PLATFORMS,
  spinner,
  toast,
  toggle,
} from "../ui.js";

const YT_CATEGORIES = [
  ["27", "Education (Pendidikan)"],
  ["28", "Science & Technology (Sains & Teknologi)"],
  ["22", "People & Blogs (Orang & Blog)"],
  ["24", "Entertainment (Hiburan)"],
];

const select = (options, value) => {
  const el = h(
    "select",
    { class: "input" },
    options.map(([v, label]) => h("option", { value: v, text: label })),
  );
  if (!options.some(([v]) => v === value)) el.append(h("option", { value, text: `${value} (nilai sekarang)` }));
  el.value = value;
  return el;
};

const numberInput = (value, props = {}) => h("input", { class: "input input-num", type: "number", value: String(value), required: true, ...props });
const textInput = (value, props = {}) => h("input", { class: "input", type: "text", value: value ?? "", ...props });
const textArea = (value, rows = 3) => h("textarea", { class: "input textarea", rows: String(rows), value: value ?? "" });

const section = (id, title, desc, ...children) =>
  h(
    "section",
    { class: "card", "aria-labelledby": id },
    h("div", { class: "card-head" }, h("h2", { id, text: title })),
    desc && h("p", { class: "hint", text: desc }),
    children,
  );

export async function render(root, ctx) {
  ctx.setTitle("Pengaturan");
  const head = pageHeader("Pengaturan", "Disimpan ke reels.config.json. Berlaku untuk video dan posting berikutnya.");
  mount(root, head, spinner());

  let settings;
  let voice;
  try {
    [settings, voice] = await Promise.all([api.get("/api/settings"), api.get("/api/voice")]);
  } catch (error) {
    if (ctx.isActive()) mount(root, head, errorBox(error, () => render(root, ctx)));
    return;
  }
  if (!ctx.isActive()) return;

  const s = settings;

  // ---------- akun ----------
  const handle = textInput(s.account.handle, { required: true, placeholder: "@akunkamu" });
  const handleSpoken = textInput(s.account.handleSpoken, { placeholder: "mis. akun kamu" });
  const cta = textArea(s.account.cta, 2);
  const hashtags = textInput(s.account.hashtags.map((t) => `#${t.replace(/^#+/, "")}`).join(" "), { placeholder: "#sains #faktaunik" });
  const language = select(
    [
      ["id", "Bahasa Indonesia"],
      ["en", "English"],
    ],
    s.account.language,
  );
  const niche = textArea(s.account.niche, 3);
  const audience = textArea(s.account.audience, 2);
  const pillars = textArea(s.account.pillars.join("\n"), 6);

  // ---------- video ----------
  const engine = select(
    [
      ["agent", "Animasi 3D custom (±40–70 menit)"],
      ["template", "Template cepat (±5–15 menit)"],
    ],
    s.video.engine,
  );
  const targetSeconds = numberInput(s.video.targetSeconds, { min: "30", max: "170", step: "1" });
  const maxSeconds = numberInput(s.video.maxSeconds, { min: "1", step: "1" });
  const captions = toggle("Subtitle di video", s.video.captions);
  const sfx = toggle("Efek suara (SFX)", s.video.sfx);
  const musicLevelDb = numberInput(s.video.musicLevelDb, { min: "-40", max: "-6", step: "1" });

  // ---------- riset ----------
  const research = toggle("Riset fakta sebelum menulis naskah", s.llm.research, {}, "Lebih akurat, sedikit lebih lama.");

  // ---------- posting ----------
  const platformChecks = PLATFORMS.map((platform) => ({
    platform,
    input: h("input", { type: "checkbox", checked: s.publish.platforms.includes(platform) }),
  }));
  const markAi = toggle(
    "Tandai sebagai konten AI",
    s.publish.markAiGenerated,
    {},
    "Label konten buatan AI di Instagram dan YouTube (containsSyntheticMedia).",
  );

  // ---------- YouTube ----------
  const ytPrivacy = select(
    [
      ["public", "Publik"],
      ["unlisted", "Tidak publik (unlisted)"],
      ["private", "Pribadi"],
    ],
    s.youtube.privacy,
  );
  const ytCategory = select(YT_CATEGORIES, s.youtube.categoryId);
  const ytKids = toggle("Dibuat untuk anak-anak", s.youtube.madeForKids, {}, "Aktifkan hanya kalau target utamanya anak-anak (aturan COPPA).");
  const ytNotify = toggle("Kirim notifikasi ke subscriber", s.youtube.notifySubscribers);

  // ---------- Instagram ----------
  const igPaid = toggle("Label “Kemitraan berbayar” untuk video brand", s.instagram.paidPartnershipLabel);
  const igCollab = toggle("Undang akun brand sebagai kolaborator", s.instagram.inviteBrandAsCollaborator);

  // ---------- autopilot ----------
  const apPublish = toggle("Autopilot langsung posting", s.autopilot.publish, {}, "Tanpa review — pastikan kamu percaya hasilnya.");
  const apCount = numberInput(s.autopilot.brainstormCount, { min: "3", max: "20", step: "1" });
  const apConfidence = select(
    [
      ["high", "Tinggi"],
      ["medium", "Sedang"],
      ["low", "Rendah"],
    ],
    s.autopilot.minConfidence,
  );

  const formError = h("div");
  const saveBtn = h("button", { type: "submit", class: "btn btn-primary" }, icon("check"), "Simpan pengaturan");

  const form = h(
    "form",
    { class: "settings-form", novalidate: true },
    section(
      "set-account",
      "Akun",
      "Identitas kanal yang dipakai Claude saat menulis naskah dan caption.",
      h("div", { class: "grid-2" }, field("Handle", handle), field("Handle diucapkan", handleSpoken, "Cara narator menyebut handle. Kosongkan = otomatis.")),
      field("Ajakan (CTA)", cta, "{handle} diganti otomatis dengan handle kamu."),
      h("div", { class: "grid-2" }, field("Hashtag tetap", hashtags, "Pisahkan dengan spasi atau koma. Selalu ditambahkan ke caption."), field("Bahasa", language)),
      field("Niche", niche),
      field("Audiens", audience),
      field("Pilar konten", pillars, "Satu pilar per baris."),
    ),
    section(
      "set-video",
      "Video",
      null,
      h("div", { class: "grid-2" }, field("Engine default", engine), field("Volume musik (dB)", musicLevelDb, "Negatif = lebih pelan. Default −18.")),
      h(
        "div",
        { class: "grid-2" },
        field("Target durasi narasi (detik)", targetSeconds, "30–170 detik."),
        field("Batas posting otomatis (detik)", maxSeconds, "Video yang lebih panjang tidak diposting otomatis (perlu review)."),
      ),
      h("div", { class: "grid-2" }, captions.el, sfx.el),
    ),
    section("set-research", "Riset", null, research.el),
    section(
      "set-publish",
      "Posting",
      "Platform tujuan default (dipakai autopilot dan pilihan awal di halaman video).",
      h(
        "fieldset",
        { class: "fieldset" },
        h("legend", { class: "sr-only", text: "Platform tujuan" }),
        h(
          "div",
          { class: "row wrap" },
          platformChecks.map(({ platform, input }) => h("label", { class: "check" }, input, PLATFORM_LABEL[platform])),
        ),
      ),
      markAi.el,
    ),
    section(
      "set-youtube",
      "YouTube",
      null,
      h("div", { class: "grid-2" }, field("Privasi", ytPrivacy), field("Kategori", ytCategory)),
      h("div", { class: "grid-2" }, ytKids.el, ytNotify.el),
    ),
    section("set-instagram", "Instagram", null, h("div", { class: "grid-2" }, igPaid.el, igCollab.el)),
    section(
      "set-autopilot",
      "Autopilot",
      null,
      apPublish.el,
      h("div", { class: "grid-2" }, field("Jumlah ide saat brainstorm", apCount), field("Keyakinan fakta minimal", apConfidence, "Ide di bawah level ini tidak dibuat videonya.")),
    ),
    h("div", { class: "sticky-save" }, formError, h("div", { class: "row" }, saveBtn)),
  );

  const numberValue = (input, label, errors) => {
    const value = Number(input.value);
    if (input.value === "" || !Number.isFinite(value) || !input.checkValidity()) {
      const range = input.min && input.max ? ` (${input.min} sampai ${input.max})` : input.min ? ` (minimal ${input.min})` : "";
      errors.push(`${label}: angka tidak valid${range}.`);
      input.setAttribute("aria-invalid", "true");
    } else input.removeAttribute("aria-invalid");
    return value;
  };

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    formError.replaceChildren();
    const errors = [];
    const body = {
      account: {
        handle: handle.value.trim(),
        handleSpoken: handleSpoken.value.trim() || null,
        cta: cta.value.trim(),
        hashtags: hashtags.value
          .split(/[\s,]+/)
          .map((t) => t.replace(/^#+/, ""))
          .filter(Boolean),
        language: language.value,
        niche: niche.value.trim(),
        audience: audience.value.trim(),
        pillars: pillars.value
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter(Boolean),
      },
      video: {
        engine: engine.value,
        targetSeconds: numberValue(targetSeconds, "Target durasi", errors),
        maxSeconds: numberValue(maxSeconds, "Durasi maksimal", errors),
        captions: captions.input.checked,
        sfx: sfx.input.checked,
        musicLevelDb: numberValue(musicLevelDb, "Volume musik", errors),
      },
      llm: { research: research.input.checked },
      publish: {
        platforms: platformChecks.filter(({ input }) => input.checked).map(({ platform }) => platform),
        markAiGenerated: markAi.input.checked,
      },
      youtube: {
        privacy: ytPrivacy.value,
        categoryId: ytCategory.value,
        madeForKids: ytKids.input.checked,
        notifySubscribers: ytNotify.input.checked,
      },
      instagram: {
        paidPartnershipLabel: igPaid.input.checked,
        inviteBrandAsCollaborator: igCollab.input.checked,
      },
      autopilot: {
        publish: apPublish.input.checked,
        brainstormCount: numberValue(apCount, "Jumlah ide", errors),
        minConfidence: apConfidence.value,
      },
    };
    if (!body.account.handle) errors.push("Handle wajib diisi.");
    if (errors.length) {
      mount(formError, callout("err", "Periksa lagi isian berikut", h("ul", null, errors.map((e) => h("li", { text: e })))));
      formError.scrollIntoView({ block: "nearest" });
      return;
    }
    saveBtn.disabled = true;
    try {
      settings = await api.put("/api/settings", body);
      toast("Pengaturan tersimpan.", "ok");
      await ctx.refreshMeta().catch(() => {});
    } catch (error) {
      mount(formError, callout("err", "Pengaturan belum tersimpan", h("p", { class: "pre", text: error.message })));
      formError.scrollIntoView({ block: "nearest" });
    } finally {
      saveBtn.disabled = false;
    }
  });

  mount(root, head, form, voiceCard(ctx, voice));
}

function voiceCard(ctx, initial) {
  let voice = initial;
  const card = h("section", { class: "card", "aria-labelledby": "set-voice" });
  const textInputEl = h("input", { class: "input", type: "text", placeholder: "Kosongkan untuk teks contoh bawaan", autocomplete: "off" });

  const audition = (mode, label) =>
    asyncButton(
      [icon("mic", 14), label],
      async () => {
        try {
          const text = textInputEl.value.trim();
          const job = await api.post("/api/voice/audition", text ? { mode, text } : { mode });
          toast("Halaman audisi sedang dibuat. Buka lagi bagian ini setelah prosesnya selesai.", "info", {
            label: "Lihat proses",
            href: `#/proses/${encodeURIComponent(job.id)}`,
          });
        } catch (error) {
          toast(error.message, "err");
        }
      },
      { class: "btn btn-sm" },
    );

  const choose = (number) =>
    asyncButton(
      `Pakai suara nomor ${number}`,
      async () => {
        try {
          const result = await api.post("/api/voice/choose", { number });
          voice = { ...voice, label: result.label };
          toast(`Suara diganti: ${result.label}`, "ok");
          await ctx.refreshMeta().catch(() => {});
          renderCard();
        } catch (error) {
          toast(error.message, "err");
        }
      },
      { class: "btn btn-sm" },
    );

  const renderCard = () =>
    mount(
      card,
      h("div", { class: "card-head" }, h("h2", { id: "set-voice", text: "Suara narator" })),
      h("p", null, "Suara sekarang: ", h("strong", { text: voice.label })),
      h("h3", { text: "Audisi suara" }),
      h("p", { class: "hint", text: "Bikin halaman berisi contoh beberapa suara, dengarkan, lalu pilih nomornya di bawah. “Semua” = semua suara yang tersedia; “Mirip” = yang paling mirip referensi suara target." }),
      field("Teks contoh", textInputEl, "Opsional."),
      h(
        "div",
        { class: "row wrap" },
        audition("semua", "Buat halaman audisi (semua)"),
        audition("mirip", "Buat halaman audisi (mirip)"),
        voice.auditionUrl ? extLink(voice.auditionUrl, "Buka halaman audisi", { class: "btn btn-sm" }) : h("span", { class: "hint", text: "Halaman audisi belum ada." }),
      ),
      voice.choices.length > 0 &&
        h(
          "ul",
          { class: "voice-list" },
          voice.choices.map((choice) =>
            h("li", null, h("span", { class: "voice-num", text: String(choice.number) }), h("span", { class: "grow", text: choice.title }), choose(choice.number)),
          ),
        ),
    );

  ctx.on("job", async (job) => {
    if (job.kind !== "voice" || job.state !== "done") return;
    try {
      voice = await api.get("/api/voice");
      if (ctx.isActive()) renderCard();
    } catch {
      // Biarkan tampilan lama.
    }
  });

  renderCard();
  return card;
}

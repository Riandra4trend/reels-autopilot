/**
 * Halaman `#/buat` — tahap 1 dari 3: ide dan/atau video referensi (link Reel Instagram, bahasa apa pun), brand + angle
 * dari Claude, referensi gaya, tema, riset → Claude menulis naskah yang disimpan sebagai naskah editable. Suara dan
 * video dibuat di tahap berikutnya (`#/naskah/<id>`).
 */
import { api, seg } from "../api.js";
import {
  asyncButton,
  callout,
  errorBox,
  field,
  h,
  icon,
  logView,
  mount,
  pageHeader,
  spinner,
  toast,
  toggle,
} from "../ui.js";

const LOGO_MAX_BYTES = 5 * 1024 * 1024;

// Draft form bertahan selama tab terbuka (pindah halaman lalu kembali tidak menghapus ketikan).
const draft = {
  idea: "",
  inspirationUrl: "",
  kind: "organic",
  brand: "",
  refId: "",
  theme: "",
  research: null,
  anglesJobId: null,
  angles: null,
  hint: "",
};

const TITLE = "Buat video";
const SUBTITLE =
  "Tahap 1 dari 3: tulis idenya atau tempel link Reel referensi, Claude menyusun naskahnya. Naskah bisa kamu edit dulu sebelum direkam dan dijadikan video.";
/** Link Reel/postingan Instagram (validasi lengkap di server). */
const INSTAGRAM_URL = /^https?:\/\/(www\.|m\.)?(instagram\.com|instagr\.am)\/([\w.]+\/)?(reels?|p|tv)\/[\w-]{8,}/i;

export async function render(root, ctx) {
  ctx.setTitle(TITLE);
  mount(root, pageHeader(TITLE, SUBTITLE), spinner());

  let brands;
  let videos;
  try {
    [brands, videos] = await Promise.all([api.get("/api/brands"), api.get("/api/videos")]);
  } catch (error) {
    if (ctx.isActive()) mount(root, pageHeader(TITLE), errorBox(error, () => render(root, ctx)));
    return;
  }
  if (!ctx.isActive()) return;

  const meta = ctx.meta;
  draft.research ??= meta.defaults.research;

  // ---------- ide ----------
  const ideaArea = h("textarea", {
    class: "input textarea",
    rows: "4",
    name: "idea",
    placeholder: "Contoh: Kenapa ban mobil selalu hitam?",
    value: draft.idea,
  });
  ideaArea.addEventListener("input", () => {
    draft.idea = ideaArea.value;
  });
  const ideaHint = h("span");
  const ideaField = field("Ide", ideaArea, ideaHint);

  // ---------- video referensi ----------
  const inspirationInput = h("input", {
    class: "input",
    type: "url",
    name: "inspirationUrl",
    inputmode: "url",
    autocomplete: "off",
    spellcheck: "false",
    placeholder: "https://www.instagram.com/reel/…",
    value: draft.inspirationUrl,
  });
  inspirationInput.addEventListener("input", () => {
    draft.inspirationUrl = inspirationInput.value;
  });
  const inspirationField = field(
    "Video referensi (opsional)",
    inspirationInput,
    "Link Reel Instagram, boleh berbahasa Inggris atau Indonesia. Videonya ditonton dan diterjemahkan, lalu Claude menulis versi kita sendiri (bukan menjiplak) dalam format bikin dari nol. Kalau diisi, ide boleh kosong.",
  );

  // ---------- jenis + brand ----------
  const kindGroup = h("div", { class: "segmented", role: "radiogroup", "aria-label": "Jenis video" });
  const brandBox = h("div", { class: "brand-box" });
  const brandSelect = h("select", { class: "input", name: "brand" });
  const newBrandSlot = h("div");
  const anglesSlot = h("div");

  const renderKind = () => {
    mount(
      kindGroup,
      [
        ["organic", "Video biasa"],
        ["brand", "Brand"],
      ].map(([value, label]) =>
        h(
          "label",
          { class: "segment" },
          h("input", {
            type: "radio",
            name: "kind",
            value,
            checked: draft.kind === value,
            onchange: () => {
              draft.kind = value;
              renderKind();
            },
          }),
          h("span", { text: label }),
        ),
      ),
    );
    brandBox.hidden = draft.kind !== "brand";
    ideaHint.textContent =
      draft.kind === "brand"
        ? "Boleh dikosongkan: Claude yang memilih angle untuk brand ini. Atau minta 5 angle dulu di bawah."
        : "Satu kalimat cukup. Claude yang meriset, menulis naskah, dan menyusun visual. Kalau pakai video referensi, tulis arahan tambahan di sini (opsional).";
  };

  const renderBrandSelect = () => {
    mount(
      brandSelect,
      h("option", { value: "", text: brands.length ? "Pilih brand…" : "Belum ada brand — buat dulu" }),
      brands.map((brand) => h("option", { value: brand.slug, text: brand.instagram ? `${brand.name} (${brand.instagram})` : brand.name })),
    );
    brandSelect.value = draft.brand;
  };
  brandSelect.addEventListener("change", () => {
    draft.brand = brandSelect.value;
  });

  const openNewBrand = () => {
    mount(
      newBrandSlot,
      newBrandForm({
        onCancel: () => newBrandSlot.replaceChildren(),
        onCreated: (brand) => {
          brands = [...brands.filter((b) => b.slug !== brand.slug), brand];
          draft.brand = brand.slug;
          renderBrandSelect();
          newBrandSlot.replaceChildren();
          toast(`Brand “${brand.name}” tersimpan.`, "ok");
          brandSelect.focus();
        },
      }),
    );
    newBrandSlot.querySelector("input")?.focus();
  };

  // ---------- angle dari Claude ----------
  let anglesLog = null;
  let askBtn = null;
  const hintInput = h("input", {
    class: "input",
    type: "text",
    placeholder: "Arah yang diinginkan (opsional), mis. fokus ke daya tahan produk",
    value: draft.hint,
  });
  hintInput.addEventListener("input", () => {
    draft.hint = hintInput.value;
  });
  hintInput.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    if (askBtn && !askBtn.disabled) askBtn.click();
  });

  const renderAngles = () => {
    const running = draft.anglesJobId && !draft.angles;
    askBtn = asyncButton(
      [icon("zap", 14), "Minta 5 angle dari Claude"],
      async () => {
        if (!draft.brand) {
          toast("Pilih brand dulu.", "err");
          brandSelect.focus();
          return;
        }
        try {
          const job = await api.post(`/api/brands/${seg(draft.brand)}/angles`, { hint: hintInput.value.trim() });
          draft.anglesJobId = job.id;
          draft.angles = null;
          renderAngles();
        } catch (error) {
          toast(error.message, "err");
        }
      },
      { class: "btn btn-sm" },
    );
    askBtn.disabled = Boolean(running);
    const parts = [field("Arahan angle", hintInput), h("div", { class: "row" }, askBtn)];
    if (running) {
      anglesLog = logView({ empty: "Claude sedang mikir… (biasanya 1–3 menit)" });
      parts.push(
        h("p", { class: "small muted" }, h("span", { class: "spinner spinner-sm" }), " Menyusun angle… ",
          h("a", { href: `#/proses/${encodeURIComponent(draft.anglesJobId)}`, text: "lihat proses" })),
        anglesLog.el,
      );
      api
        .get(`/api/jobs/${seg(draft.anglesJobId)}`)
        .then((job) => {
          if (!ctx.isActive()) return;
          if (job.state !== "running") onAnglesJob(job);
          else for (const entry of job.logs) anglesLog?.add(entry);
        })
        .catch(() => {});
    } else {
      anglesLog = null;
    }
    if (draft.angles?.length) {
      parts.push(
        h("p", { class: "small muted", text: "Pilih salah satu — idenya otomatis masuk ke kolom Ide." }),
        h(
          "div",
          { class: "angle-grid", role: "list" },
          draft.angles.map((angle) =>
            h(
              "button",
              {
                type: "button",
                class: ["angle-card", angle.idea === draft.idea && "is-picked"],
                role: "listitem",
                "aria-pressed": String(angle.idea === draft.idea),
                onclick: () => {
                  draft.idea = angle.idea;
                  ideaArea.value = angle.idea;
                  renderAngles();
                  ideaArea.focus();
                },
              },
              h("strong", { text: angle.title }),
              angle.hook && h("span", { class: "small" }, h("em", { text: "Hook: " }), angle.hook),
              angle.payoff && h("span", { class: "small muted" }, "Payoff: ", angle.payoff),
              angle.brandTieIn && h("span", { class: "small muted" }, "Brand: ", angle.brandTieIn),
            ),
          ),
        ),
      );
    }
    mount(anglesSlot, parts);
  };

  const onAnglesJob = (job) => {
    if (job.id !== draft.anglesJobId) return;
    if (job.state === "running") return;
    if (job.state === "done") {
      const angles = job.result && Array.isArray(job.result.angles) ? job.result.angles : [];
      draft.angles = angles;
      if (!angles.length) toast("Claude tidak mengembalikan angle. Coba lagi dengan arahan lain.", "err");
    } else {
      draft.anglesJobId = null;
      draft.angles = null;
      toast(`Gagal menyusun angle${job.error ? `: ${job.error}` : "."}`, "err");
    }
    renderAngles();
  };
  ctx.on("job", onAnglesJob);
  ctx.on("log", ({ jobId, entry }) => {
    if (jobId === draft.anglesJobId) anglesLog?.add(entry);
  });

  mount(
    brandBox,
    h(
      "div",
      { class: "row align-end" },
      h("div", { class: "grow" }, field("Brand", brandSelect)),
      h("button", { type: "button", class: "btn", onclick: openNewBrand }, icon("plus", 14), "Brand baru"),
    ),
    newBrandSlot,
    h("div", { class: "subcard" }, h("h3", { text: "Butuh ide? Minta angle dari Claude" }), anglesSlot),
  );

  // ---------- referensi + tema ----------
  const refSelect = h(
    "select",
    { class: "input", name: "refId" },
    h("option", { value: "", text: "Tanpa referensi" }),
    videos.map((video) => h("option", { value: video.id, text: video.title })),
  );
  refSelect.value = videos.some((v) => v.id === draft.refId) ? draft.refId : "";
  refSelect.addEventListener("change", () => {
    draft.refId = refSelect.value;
  });

  const themeSelect = h(
    "select",
    { class: "input", name: "theme" },
    h("option", { value: "", text: "Otomatis" }),
    meta.themes.map((theme) => h("option", { value: theme, text: theme })),
  );
  themeSelect.value = meta.themes.includes(draft.theme) ? draft.theme : "";
  themeSelect.addEventListener("change", () => {
    draft.theme = themeSelect.value;
  });

  // ---------- riset ----------
  const research = toggle("Riset fakta", draft.research, {}, "Claude mencari dan mencatat sumber sebelum menulis naskah.");
  research.input.addEventListener("change", () => {
    draft.research = research.input.checked;
  });

  // ---------- submit ----------
  const formError = h("div");
  const submitBtn = h("button", { type: "submit", class: "btn btn-primary btn-lg" }, icon("file"), "Tulis naskah");
  const form = h(
    "form",
    { class: "form card", novalidate: true },
    ideaField,
    inspirationField,
    h("div", { class: "field" }, h("span", { class: "label", text: "Jenis" }), kindGroup),
    brandBox,
    h("div", { class: "grid-2" }, field("Referensi gaya", refSelect, "Opsional: tiru gaya video yang sudah ada."), field("Tema", themeSelect)),
    h("div", { class: "grid-2" }, research.el),
    formError,
    h("div", { class: "row wrap" }, submitBtn),
    h(
      "p",
      { class: "hint" },
      "Claude butuh beberapa menit untuk menulis naskahnya (ditambah ±1 menit kalau ada video referensi). Setelah jadi, naskah terbuka di editor: rapikan dulu, lanjut ke tahap Suara untuk merekam narasi, lalu tahap Video sebelum ",
      h("strong", { text: "Buat video" }),
      ".",
    ),
  );

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    formError.replaceChildren();
    const idea = ideaArea.value.trim();
    const inspirationUrl = inspirationInput.value.trim();
    const isBrand = draft.kind === "brand";
    if (isBrand && !draft.brand) {
      mount(formError, callout("err", "Pilih brand dulu", h("p", { text: "Video brand butuh brand yang dipilih atau dibuat baru." })));
      brandSelect.focus();
      return;
    }
    if (inspirationUrl && !INSTAGRAM_URL.test(inspirationUrl)) {
      mount(
        formError,
        callout("err", "Link video referensi belum benar", h("p", { text: "Tempel link Reel atau postingan Instagram, mis. https://www.instagram.com/reel/ABC123xyz/" })),
      );
      inspirationInput.focus();
      return;
    }
    if (!isBrand && !idea && !inspirationUrl) {
      mount(formError, callout("err", "Idenya masih kosong", h("p", { text: "Tulis ide videonya atau tempel link Reel referensi dulu." })));
      ideaArea.focus();
      return;
    }
    submitBtn.disabled = true;
    try {
      const job = await api.post("/api/drafts", {
        idea,
        inspirationUrl: inspirationUrl || null,
        brand: isBrand ? draft.brand : null,
        refId: draft.refId || null,
        theme: draft.theme || null,
        research: draft.research,
      });
      Object.assign(draft, { idea: "", inspirationUrl: "", anglesJobId: null, angles: null, hint: "" });
      toast("Claude mulai menulis naskah.", "ok");
      ctx.navigate(`#/proses/${encodeURIComponent(job.id)}`);
    } catch (error) {
      mount(formError, errorBox(error));
      submitBtn.disabled = false;
    }
  });

  renderKind();
  renderBrandSelect();
  renderAngles();
  mount(root, pageHeader(TITLE, SUBTITLE), form);
}

/** Form inline "Brand baru" → POST /api/brands. */
function newBrandForm({ onCancel, onCreated }) {
  const name = h("input", { class: "input", type: "text", required: true, autocomplete: "off" });
  const instagram = h("input", { class: "input", type: "text", placeholder: "@brand", autocomplete: "off" });
  const brief = h("textarea", {
    class: "input textarea",
    rows: "4",
    required: true,
    placeholder: "Produk/jasanya apa, pesan utama, hal yang wajib/tidak boleh disebut…",
  });
  const useColors = toggle("Pakai warna brand", false);
  const primary = h("input", { class: "input-color", type: "color", value: "#4f46e5" });
  const secondary = h("input", { class: "input-color", type: "color", value: "#f59e0b" });
  const colorRow = h(
    "div",
    { class: "row", hidden: true },
    field("Warna utama", primary),
    field("Warna kedua", secondary),
  );
  useColors.input.addEventListener("change", () => {
    colorRow.hidden = !useColors.input.checked;
  });
  const disclosure = h("input", {
    class: "input",
    type: "text",
    placeholder: "mis. Kerja sama berbayar dengan Brand X",
    autocomplete: "off",
  });
  const logo = h("input", { class: "input", type: "file", accept: "image/png,image/jpeg,image/svg+xml,image/webp" });
  const error = h("div");

  const readLogo = (file) =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
      reader.onerror = () => reject(new Error("File logo tidak bisa dibaca."));
      reader.readAsDataURL(file);
    });

  const save = asyncButton(
    [icon("check", 14), "Simpan brand"],
    async () => {
      error.replaceChildren();
      if (!name.value.trim() || !brief.value.trim()) {
        mount(error, callout("err", "Nama dan brief wajib diisi", null));
        (name.value.trim() ? brief : name).focus();
        return;
      }
      const file = logo.files?.[0];
      if (file && file.size > LOGO_MAX_BYTES) {
        mount(error, callout("err", "Logo terlalu besar", h("p", { text: "Maksimal 5 MB." })));
        return;
      }
      try {
        const body = {
          name: name.value.trim(),
          instagram: instagram.value.trim() || undefined,
          brief: brief.value.trim(),
          colors: useColors.input.checked ? { primary: primary.value, secondary: secondary.value } : undefined,
          disclosure: disclosure.value.trim() || undefined,
          logo: file ? { filename: file.name, base64: await readLogo(file) } : undefined,
        };
        onCreated(await api.post("/api/brands", body));
      } catch (err) {
        mount(error, callout("err", "Brand gagal disimpan", h("p", { class: "pre", text: err.message })));
      }
    },
    { class: "btn btn-primary btn-sm" },
  );

  return h(
    "div",
    {
      class: "subcard",
      role: "group",
      "aria-label": "Brand baru",
      // Form ini ada di dalam form utama: Enter jangan sampai memulai penulisan naskah.
      onkeydown: (event) => {
        if (event.key === "Enter" && event.target instanceof HTMLInputElement) {
          event.preventDefault();
          save.click();
        }
      },
    },
    h("h3", { text: "Brand baru" }),
    h("div", { class: "grid-2" }, field("Nama brand", name), field("Instagram", instagram, "Opsional")),
    field("Brief", brief, "Ditulis bebas, dipakai Claude saat menyusun naskah."),
    useColors.el,
    colorRow,
    field("Teks disclosure", disclosure, "Opsional. Ditampilkan sebagai keterangan kerja sama."),
    field("Logo", logo, "Opsional. PNG/JPG/SVG/WebP, maks 5 MB."),
    error,
    h("div", { class: "row" }, save, h("button", { type: "button", class: "btn btn-sm", onclick: onCancel, text: "Batal" })),
  );
}

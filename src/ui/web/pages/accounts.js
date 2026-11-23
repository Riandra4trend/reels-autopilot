/** Halaman `#/akun` — koneksi Instagram, YouTube, TikTok: status, cek live, kredensial, OAuth, panduan setup. */
import { api, seg } from "../api.js";
import {
  asyncButton,
  badge,
  callout,
  confirmDialog,
  copyText,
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
  uid,
} from "../ui.js";

const IG_SCOPES = "instagram_basic, instagram_content_publish, pages_show_list, pages_read_engagement, business_management";

const link = (href, text) => ({ href, text });

/** Langkah setup per platform. Bagian string = teks, objek = link eksternal, "{redirect}" = redirect URI. */
const GUIDES = {
  instagram: {
    steps: [
      ["Akun Instagram harus Professional (Creator/Business) dan terhubung ke sebuah Facebook Page. ", link("https://help.instagram.com/502981923235522", "Cara ganti ke akun profesional")],
      ["Buka ", link("https://developers.facebook.com/apps/", "Meta for Developers → My Apps"), " → Create App → tipe Business. Mode Development sudah cukup."],
      ["Di app itu tambahkan produk “Facebook Login for Business” dan “Instagram”."],
      ["Salin App ID & App Secret dari App settings → Basic ke form di bawah, lalu Simpan."],
      ["Buka ", link("https://developers.facebook.com/tools/explorer/", "Graph API Explorer"), ` → pilih app kamu → User Token → centang izin: ${IG_SCOPES}.`],
      ["Klik Generate Access Token, izinkan Page + akun IG kamu, salin tokennya, lalu tempel di bagian “Hubungkan akun”."],
    ],
    facts: ["Batas 100 posting lewat API per 24 jam.", "Caption maksimal 2.200 karakter dan 30 hashtag."],
  },
  youtube: {
    steps: [
      ["Buka ", link("https://console.cloud.google.com/projectcreate", "Google Cloud Console"), " dan buat project baru."],
      ["Aktifkan ", link("https://console.cloud.google.com/apis/library/youtube.googleapis.com", "YouTube Data API v3"), " di project itu."],
      ["Atur ", link("https://console.cloud.google.com/auth/overview", "OAuth consent screen"), ": tipe External. Ubah Publishing status ke “In production” supaya koneksi tidak kedaluwarsa tiap 7 hari."],
      ["Buka ", link("https://console.cloud.google.com/apis/credentials", "Credentials"), " → Create credentials → OAuth client ID → tipe “Desktop app”."],
      ["Salin Client ID & Client Secret ke form di bawah, lalu Simpan."],
      ["Klik “Hubungkan dengan Google”. Peringatan “Google hasn't verified this app” wajar untuk pemakaian pribadi: klik Advanced → lanjutkan."],
    ],
    facts: ["Gratis 100 upload per hari per project Google Cloud.", "Video vertikal ≤ 3 menit otomatis jadi Shorts.", "Judul maksimal 100 karakter."],
  },
  tiktok: {
    steps: [
      ["Masuk ke ", link("https://developers.tiktok.com/apps/", "TikTok for Developers"), " → Manage apps → Connect an app."],
      ["Pindahkan app ke mode Sandbox."],
      ["Tambahkan produk Login Kit dengan platform Desktop, lalu daftarkan redirect URI ini: ", "{redirect}"],
      ["Tambahkan produk Content Posting API. Aktifkan scope user.info.basic, user.info.profile, dan video.upload."],
      ["Di Sandbox settings → Target users, tambahkan akun TikTok kamu."],
      ["Salin Client key & Client secret ke form di bawah, Simpan, lalu klik “Hubungkan dengan TikTok”."],
    ],
    facts: [
      "Video masuk sebagai draft di inbox aplikasi TikTok (ada notifikasi): buka, tempel caption, aktifkan “AI-generated content” kalau narasinya suara AI, lalu posting.",
      "Maksimal 5 draft menunggu per 24 jam.",
      "Posting otomatis penuh (Direct Post) tidak bisa untuk app pribadi: TikTok hanya mengaudit app publik, dan posting langsung tanpa audit hanya bisa privat.",
    ],
  },
};

const allCredentials = (conn) => {
  const values = Object.values(conn.credentials ?? {});
  return values.length > 0 && values.every(Boolean);
};

export async function render(root, ctx) {
  ctx.setTitle("Akun");
  showOAuthResult(ctx);

  const cards = new Map(PLATFORMS.map((p) => [p, h("section", { class: "card conn-card", "aria-labelledby": `conn-${p}` })]));
  const body = h("div", null, spinner("Memuat koneksi…"));
  let connections = [];
  let checking = false;

  const checkAll = async (platform) => {
    if (checking) return;
    checking = true;
    try {
      connections = await api.get("/api/connections?live=1");
      if (!ctx.isActive()) return;
      renderAll();
      const targets = platform ? connections.filter((c) => c.platform === platform) : connections;
      const bad = targets.filter((c) => !c.ok);
      if (!bad.length) toast(platform ? `${PLATFORM_LABEL[platform]}: koneksi aman.` : "Semua koneksi aman.", "ok");
      else toast(bad.map((c) => `${c.label}: ${c.problems[0] ?? (c.connected ? "ada masalah" : "belum terhubung")}`).join("\n"), "err");
    } catch (error) {
      toast(error.message, "err");
    } finally {
      checking = false;
    }
  };

  const head = pageHeader(
    "Akun",
    "Sambungkan akun supaya video bisa diposting otomatis. Semua lewat API resmi yang gratis.",
    asyncButton([icon("refresh", 14), "Cek semua koneksi"], () => checkAll(null), { class: "btn" }),
  );
  mount(root, head, body);

  const update = (conn) => {
    connections = connections.map((c) => (c.platform === conn.platform ? conn : c));
    renderCard(conn);
  };

  function renderCard(conn) {
    const card = cards.get(conn.platform);
    const hasProblem = conn.connected && (conn.problems.length > 0 || (conn.checked && !conn.ok));
    const status = !conn.connected
      ? badge("Belum terhubung", "neutral")
      : hasProblem
        ? badge("Ada masalah", "err")
        : badge("Terhubung", "ok");
    const disconnect =
      conn.connected &&
      asyncButton(
        "Putuskan",
        async () => {
          const ok = await confirmDialog({
            title: `Putuskan ${conn.label}?`,
            body: h("p", { text: "Token akses dihapus dari komputer ini. Kamu bisa menghubungkan lagi kapan saja." }),
            confirmText: "Putuskan",
            danger: true,
          });
          if (!ok) return;
          try {
            update(await api.del(`/api/connections/${seg(conn.platform)}`, {}));
            toast(`${conn.label} diputuskan.`, "info");
          } catch (error) {
            toast(error.message, "err");
          }
        },
        { class: "btn btn-sm btn-danger-ghost" },
      );

    mount(
      card,
      h(
        "div",
        { class: "conn-head" },
        h("span", { class: `pdot pdot-${conn.platform} pdot-lg`, "aria-hidden": "true" }),
        h("div", { class: "grow" }, h("h2", { id: `conn-${conn.platform}`, text: conn.label }), conn.account && h("p", { class: "muted small", text: conn.account })),
        status,
      ),
      conn.details.length > 0 && h("ul", { class: "detail-list small" }, conn.details.map((d) => h("li", { text: d }))),
      conn.problems.length > 0 && callout("warn", null, h("ul", null, conn.problems.map((p) => h("li", { class: "pre", text: p })))),
      !conn.checked && conn.connected && h("p", { class: "hint", text: "Status belum dicek langsung ke server platform. Klik Cek koneksi untuk memastikan token masih berlaku." }),
      h(
        "div",
        { class: "row wrap" },
        asyncButton([icon("refresh", 14), "Cek koneksi"], () => checkAll(conn.platform), { class: "btn btn-sm" }),
        disconnect,
      ),
      credentialsBlock(conn),
      guide(conn),
    );
  }

  function credentialsBlock(conn) {
    const credList = h(
      "ul",
      { class: "cred-list small" },
      Object.entries(conn.credentials ?? {}).map(([key, present]) =>
        h("li", { class: present ? "ok" : "missing" }, icon(present ? "check" : "x", 13), h("code", { text: key }), present ? " tersimpan" : " belum diisi"),
      ),
    );
    const sections = [h("h3", { text: "Kredensial" }), credList];
    if (conn.platform === "instagram") sections.push(instagramForms(conn));
    else sections.push(oauthForms(conn));
    return h("div", { class: "subcard" }, sections);
  }

  function credentialForm(conn, fields, payload) {
    const inputs = fields.map(([key, label, type]) => {
      const input = h("input", { class: "input", type, name: key, autocomplete: "off", spellcheck: "false" });
      if (allCredentials(conn)) input.placeholder = "Tersimpan — isi untuk ganti";
      return { key, label, input };
    });
    const error = h("div");
    const form = h(
      "form",
      { class: "form-inline", novalidate: true },
      h("div", { class: "grid-2" }, inputs.map(({ label, input }) => field(label, input))),
      error,
      h("div", { class: "row" }, h("button", { type: "submit", class: "btn btn-sm btn-primary" }, icon("check", 14), "Simpan kredensial")),
    );
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      error.replaceChildren();
      const values = Object.fromEntries(inputs.map(({ key, input }) => [key, input.value.trim()]));
      const empty = inputs.find(({ key }) => !values[key]);
      if (empty) {
        mount(error, callout("err", `${empty.label} masih kosong`, null));
        empty.input.focus();
        return;
      }
      const btn = form.querySelector("button[type=submit]");
      btn.disabled = true;
      try {
        update(await api.put(`/api/connections/${seg(conn.platform)}/credentials`, payload(values)));
        toast(`Kredensial ${conn.label} tersimpan di .env.`, "ok");
      } catch (err) {
        mount(error, callout("err", "Gagal menyimpan", h("p", { class: "pre", text: err.message })));
        btn.disabled = false;
      }
    });
    return form;
  }

  function instagramForms(conn) {
    const creds = credentialForm(
      conn,
      [
        ["appId", "App ID", "text"],
        ["appSecret", "App Secret", "password"],
      ],
      (v) => ({ appId: v.appId, appSecret: v.appSecret }),
    );

    const tokenInput = h("textarea", {
      class: "input textarea mono",
      rows: "3",
      name: "token",
      autocomplete: "off",
      spellcheck: "false",
      placeholder: "Tempel User Access Token dari Graph API Explorer",
    });
    const pagesSlot = h("div");
    const error = h("div");
    let pages = null;
    const submit = h("button", { type: "submit", class: "btn btn-sm btn-primary" }, icon("link", 14), conn.connected ? "Hubungkan ulang" : "Hubungkan akun");
    const form = h(
      "form",
      { class: "form-inline", novalidate: true },
      h("h3", { text: "Hubungkan akun" }),
      field("User Access Token", tokenInput, `Dari Graph API Explorer dengan izin: ${IG_SCOPES}.`),
      pagesSlot,
      error,
      h("div", { class: "row" }, submit),
    );
    tokenInput.addEventListener("input", () => {
      pages = null;
      pagesSlot.replaceChildren();
    });
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      error.replaceChildren();
      const token = tokenInput.value.trim();
      if (!token) {
        mount(error, callout("err", "Token masih kosong", null));
        tokenInput.focus();
        return;
      }
      const pageId = pages ? form.querySelector("input[name=pageId]:checked")?.value : undefined;
      if (pages && !pageId) {
        mount(error, callout("err", "Pilih salah satu Page dulu", null));
        return;
      }
      submit.disabled = true;
      try {
        const conn2 = await api.post("/api/connections/instagram", pageId ? { token, pageId } : { token });
        update(conn2);
        toast(`Instagram terhubung${conn2.account ? ` sebagai ${conn2.account}` : ""}.`, "ok");
      } catch (err) {
        submit.disabled = false;
        if (err.status === 409 && Array.isArray(err.data?.pages)) {
          pages = err.data.pages;
          renderPages(pagesSlot, pages, err.message);
          pagesSlot.querySelector("input")?.focus();
          return;
        }
        mount(error, callout("err", "Gagal menghubungkan", h("p", { class: "pre", text: err.message })));
      }
    });
    return h("div", null, creds, form);
  }

  function renderPages(slot, pages, message) {
    mount(
      slot,
      h(
        "fieldset",
        { class: "fieldset page-picker" },
        h("legend", { text: "Pilih Facebook Page" }),
        h("p", { class: "hint pre", text: message || "Token ini punya akses ke beberapa Page. Pilih yang terhubung ke akun Instagram kamu." }),
        pages.map((page, index) => {
          const id = uid("page");
          return h(
            "label",
            { class: "choice", for: id },
            h("input", { type: "radio", name: "pageId", id, value: page.pageId, checked: index === 0 }),
            h(
              "span",
              { class: "choice-body" },
              h("strong", { text: page.pageName }),
              h("span", { class: "small muted", text: page.igUsername ? `@${page.igUsername}` : "Belum terhubung ke akun Instagram" }),
            ),
          );
        }),
      ),
    );
  }

  function oauthForms(conn) {
    const isYouTube = conn.platform === "youtube";
    const creds = credentialForm(
      conn,
      isYouTube
        ? [
            ["clientId", "Client ID", "text"],
            ["clientSecret", "Client Secret", "password"],
          ]
        : [
            ["clientKey", "Client key", "text"],
            ["clientSecret", "Client secret", "password"],
          ],
      (v) => (isYouTube ? { clientId: v.clientId, clientSecret: v.clientSecret } : { clientKey: v.clientKey, clientSecret: v.clientSecret }),
    );
    const redirectUri = conn.redirectUri ?? ctx.meta.redirectUris?.[conn.platform] ?? null;
    const ready = allCredentials(conn);
    const label = isYouTube ? "Hubungkan dengan Google" : "Hubungkan dengan TikTok";
    const connectBtn = ready
      ? h("a", { class: "btn btn-primary", href: `/oauth/${conn.platform}/start` }, icon("link", 14), conn.connected ? `${label} lagi` : label)
      : h("button", { type: "button", class: "btn btn-primary", disabled: true }, icon("link", 14), label);
    return h(
      "div",
      null,
      creds,
      redirectUri &&
        h(
          "div",
          { class: "field" },
          h("span", { class: "label", text: isYouTube ? "Redirect URI (otomatis, untuk info)" : "Redirect URI — daftarkan di Login Kit (Desktop)" }),
          h(
            "div",
            { class: "copy-row" },
            h("code", { class: "copy-value", text: redirectUri }),
            h("button", { type: "button", class: "btn btn-sm", onclick: () => copyText(redirectUri) }, icon("copy", 14), "Salin"),
          ),
        ),
      h("div", { class: "row wrap" }, connectBtn, !ready && h("span", { class: "hint", text: "Simpan kredensial dulu untuk mengaktifkan tombol ini." })),
    );
  }

  function guide(conn) {
    const { steps, facts } = GUIDES[conn.platform];
    const redirectUri = conn.redirectUri ?? ctx.meta.redirectUris?.[conn.platform] ?? "";
    const part = (p) => {
      if (typeof p !== "string") return extLink(p.href, p.text);
      if (p === "{redirect}") return h("code", { text: redirectUri || "(lihat di atas)" });
      return p;
    };
    return h(
      "details",
      { class: "guide", open: !conn.connected && !allCredentials(conn) },
      h("summary", { text: `Panduan setup ${conn.label}` }),
      h("ol", { class: "steps" }, steps.map((step) => h("li", null, step.map(part)))),
      h("ul", { class: "facts small" }, facts.map((f) => h("li", { text: f }))),
    );
  }

  function renderAll() {
    mount(body, h("div", { class: "conn-grid" }, PLATFORMS.map((p) => cards.get(p))));
    for (const p of PLATFORMS) {
      const conn = connections.find((c) => c.platform === p);
      if (conn) renderCard(conn);
      else mount(cards.get(p), h("h2", { id: `conn-${p}`, text: PLATFORM_LABEL[p] }), h("p", { class: "muted", text: "Status tidak tersedia." }));
    }
  }

  const load = async () => {
    try {
      connections = await api.get("/api/connections");
      if (ctx.isActive()) renderAll();
    } catch (error) {
      if (ctx.isActive()) mount(body, errorBox(error, load));
    }
  };

  ctx.on("connections", load);
  ctx.on("resync", load);
  await load();
}

/** Toast hasil OAuth dari `#/akun?connected=…` / `#/akun?error=…`, lalu bersihkan query dari URL. */
function showOAuthResult(ctx) {
  const connected = ctx.query.get("connected");
  const error = ctx.query.get("error");
  if (!connected && !error) return;
  if (connected) toast(`${PLATFORM_LABEL[connected] ?? connected} berhasil terhubung.`, "ok");
  if (error) toast(`Gagal menghubungkan akun:\n${error}`, "err");
  history.replaceState(null, "", `${location.pathname}${location.search}#/akun`);
}

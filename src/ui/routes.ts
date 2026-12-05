import fs from "node:fs";
import type { IncomingMessage } from "node:http";
import path from "node:path";
import { z } from "zod";
import { AUDITION_DIR, chooseVoice, savedVoiceChoices } from "../cli/voice";
import { type AppConfig, loadConfig, updateConfigFile } from "../core/config";
import { setEnvValues } from "../core/env";
import { slugify } from "../core/files";
import { openInBrowser } from "../core/open";
import { paths, videoDir } from "../core/paths";
import { type ConnectionStatus, PLATFORM_LABEL, PLATFORMS, type Platform } from "../core/platforms";
import { writeAuth } from "../instagram/auth";
import { graphEnv } from "../instagram/graph";
import { buildAuth } from "../instagram/setup";
import { checkConnection, connectedAccount, connectedPlatforms, disconnect, isConnected } from "../pipeline/accounts";
import { DIRECTION_MAX_CHARS, loadDirections, type VisualDirection } from "../pipeline/agent-visual";
import { type BrandProfile, BrandProfileSchema, listBrands, loadBrand, resolveBrandLogo, saveBrand } from "../pipeline/brands";
import { ctaLine, followCardText } from "../pipeline/cta";
import { deleteDraft, listDrafts, loadDraft, restoreRevision, type ScriptDraft, saveDraft } from "../pipeline/drafts";
import { loadHistory, type VideoRecord } from "../pipeline/history";
import { parseInstagramUrl, splitInspiration } from "../pipeline/inspiration";
import { loadProps } from "../pipeline/produce";
import { readCaption, refreshTikTokPost, youtubeTitle } from "../pipeline/publish";
import { checkScript, scriptStats } from "../pipeline/script";
import { voiceLabel } from "../pipeline/voice/choice";
import { resolveVoiceProvider } from "../pipeline/voice/provider";
import { SFX_IDS } from "../shared/constants";
import { THEME_IDS, VideoScriptSchema } from "../shared/script-schema";
import { YOUTUBE_TITLE_MAX } from "../youtube";
import { HttpError, parseBody, readJsonBody, type Route } from "./http";
import { activeJobFor, activeJobForDraft, cancelJob, getJob, listJobs, startCliJob, startCommandJob, uiEvents } from "./jobs";
import { draftNarrationSummary, narrationRoutes, readyTakeProblem, requireDraft, requireDraftIdle } from "./narration-api";

const ENGINE = z.enum(["agent", "template"]);
const PLATFORM = z.enum(PLATFORMS);
const HEX = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Warna harus #RRGGBB");

/** OAuth redirect URI yang didaftarkan di Google/TikTok; port-nya mengikuti dashboard. */
export function redirectUri(platform: "youtube" | "tiktok", port: number): string {
  return platform === "youtube"
    ? `http://localhost:${port}/oauth/youtube/callback`
    : `http://localhost:${port}/oauth/tiktok/callback/`;
}

function statOrNull(file: string): fs.Stats | null {
  try {
    return fs.statSync(file);
  } catch {
    return null;
  }
}

/** Video dari riwayat dengan id persis (bukan awalan id seperti di CLI). */
export function requireVideo(id: string): VideoRecord {
  const record = loadHistory().find((item) => item.id === id);
  if (!record) throw new HttpError(404, `Video "${id}" tidak ada di riwayat.`);
  return record;
}

function videoJson(record: VideoRecord) {
  const dir = videoDir(record.id);
  const video = statOrNull(path.join(dir, "video.mp4"));
  const cover = statOrNull(path.join(dir, "cover.jpg"));
  const base = `/media/${encodeURIComponent(record.id)}`;
  return {
    ...record,
    videoUrl: video ? `${base}/video.mp4?v=${Math.round(video.mtimeMs)}` : null,
    coverUrl: cover ? `${base}/cover.jpg?v=${Math.round(cover.mtimeMs)}` : null,
    sizeBytes: video?.size ?? null,
    activeJobId: activeJobFor(record.id)?.id ?? null,
  };
}

function videoDetail(record: VideoRecord) {
  const dir = videoDir(record.id);
  let script: { sources?: unknown; factCheckNote?: unknown } = {};
  try {
    script = JSON.parse(fs.readFileSync(path.join(dir, "script.json"), "utf8"));
  } catch {
    // Video lama tanpa script.json tetap bisa ditampilkan.
  }
  const sources = Array.isArray(script.sources)
    ? script.sources
        .filter((source): source is { title?: unknown; url: string } => typeof source?.url === "string")
        .map((source) => ({ title: typeof source.title === "string" ? source.title : source.url, url: source.url }))
    : [];
  let canRerender = true;
  try {
    loadProps(dir);
  } catch {
    canRerender = false;
  }
  let caption = "";
  try {
    caption = readCaption(record.id);
  } catch {
    // caption.txt belum ada.
  }
  let directions: VisualDirection[] = [];
  try {
    directions = loadDirections(dir);
  } catch {
    // directions.json rusak: halaman tetap tampil tanpa daftar arahan.
  }
  const title = youtubeTitle(record);
  return {
    ...videoJson(record),
    caption,
    youtubeTitle: title.title,
    youtubeTitleCustom: title.custom,
    folder: dir,
    sources,
    factCheckNote: typeof script.factCheckNote === "string" ? script.factCheckNote : null,
    hasVisual: fs.existsSync(path.join(dir, "visual", "Visual.tsx")),
    canRerender,
    directions,
  };
}

function brandJson(slug: string, profile: BrandProfile) {
  const logo = resolveBrandLogo(profile);
  const stat = logo ? statOrNull(logo) : null;
  return {
    slug,
    name: profile.name,
    instagram: profile.instagram ?? null,
    brief: profile.brief,
    colors: profile.colors ?? null,
    disclosure: profile.disclosure ?? null,
    logoUrl: stat ? `/brand-logo/${encodeURIComponent(slug)}?v=${Math.round(stat.mtimeMs)}` : null,
  };
}

export function requireBrand(slug: string): BrandProfile {
  try {
    return loadBrand(slug);
  } catch (error) {
    throw new HttpError(404, (error as Error).message);
  }
}

function brandName(slug: string | null): string | null {
  if (!slug) return null;
  try {
    return loadBrand(slug).name;
  } catch {
    return null;
  }
}

function draftSummary(draft: ScriptDraft, config: AppConfig) {
  const check = checkScript(draft.script, draft.brand !== null, config);
  return {
    id: draft.id,
    idea: draft.idea,
    title: draft.script.title,
    brand: draft.brand,
    brandName: brandName(draft.brand),
    createdAt: draft.createdAt,
    updatedAt: draft.updatedAt,
    scenes: draft.script.scenes.length,
    stats: scriptStats(draft.script, config),
    errors: check.errors.length,
    warnings: check.warnings.length,
    narration: draftNarrationSummary(draft, config),
    activeJobId: activeJobForDraft(draft.id)?.id ?? null,
  };
}

function draftDetail(draft: ScriptDraft, config: AppConfig = loadConfig()) {
  return {
    ...draft,
    brandName: brandName(draft.brand),
    check: checkScript(draft.script, draft.brand !== null, config),
    stats: scriptStats(draft.script, config),
    cta: { spoken: ctaLine(config, true), card: followCardText(config), handle: config.account.handle },
    narration: draftNarrationSummary(draft, config),
    activeJobId: activeJobForDraft(draft.id)?.id ?? null,
  };
}

const CREDENTIAL_KEYS: Record<Platform, string[]> = {
  instagram: ["META_APP_ID", "META_APP_SECRET"],
  youtube: ["YOUTUBE_CLIENT_ID", "YOUTUBE_CLIENT_SECRET"],
  tiktok: ["TIKTOK_CLIENT_KEY", "TIKTOK_CLIENT_SECRET"],
};

function connectionJson(platform: Platform, port: number, live: ConnectionStatus | null = null) {
  const base = {
    platform,
    label: PLATFORM_LABEL[platform],
    credentials: Object.fromEntries(CREDENTIAL_KEYS[platform].map((key) => [key, Boolean(process.env[key]?.trim())])),
    redirectUri: platform === "instagram" ? null : redirectUri(platform, port),
  };
  if (live) {
    const { connected, account, ok, details, problems } = live;
    return { ...base, connected, account, checked: true, ok, details, problems };
  }
  const connected = isConnected(platform);
  return { ...base, connected, account: connectedAccount(platform), checked: false, ok: connected, details: [], problems: [] };
}

function parsePlatformParam(value: string): Platform {
  const parsed = PLATFORM.safeParse(value);
  if (!parsed.success) throw new HttpError(404, `Platform tidak dikenal: ${value}`);
  return parsed.data;
}

function requireConnected(platforms: Platform[]): void {
  const connected = connectedPlatforms();
  const missing = platforms.filter((platform) => !connected.includes(platform));
  if (missing.length > 0) {
    const labels = missing.map((platform) => PLATFORM_LABEL[platform]).join(", ");
    throw new HttpError(400, `${labels} belum terhubung. Hubungkan dulu di halaman Akun.`);
  }
}

/** Kunci reels.config.json yang boleh diubah dari dashboard. */
const SETTINGS_KEYS: Record<string, readonly string[]> = {
  account: ["handle", "handleSpoken", "cta", "hashtags", "language", "niche", "audience", "pillars"],
  video: ["engine", "targetSeconds", "captions", "sfx", "musicLevelDb", "maxSeconds"],
  llm: ["research"],
  publish: ["platforms", "markAiGenerated"],
  instagram: ["paidPartnershipLabel", "inviteBrandAsCollaborator"],
  youtube: ["privacy", "categoryId", "madeForKids", "notifySubscribers"],
  autopilot: ["publish", "brainstormCount", "minConfidence"],
  schedule: ["times"],
};

function settingsJson(config: AppConfig = loadConfig()) {
  const sections = config as unknown as Record<string, Record<string, unknown>>;
  return Object.fromEntries(
    Object.entries(SETTINGS_KEYS).map(([section, keys]) => [
      section,
      Object.fromEntries(keys.map((key) => [key, sections[section][key]])),
    ]),
  );
}

async function updateSettings(req: IncomingMessage) {
  const patch = await readJsonBody(req);
  for (const [section, values] of Object.entries(patch)) {
    const keys = SETTINGS_KEYS[section];
    if (!keys || !values || typeof values !== "object" || Array.isArray(values)) {
      throw new HttpError(400, `Bagian pengaturan tidak dikenal: ${section}`);
    }
    const unknown = Object.keys(values).filter((key) => !keys.includes(key));
    if (unknown.length > 0) throw new HttpError(400, `Pengaturan tidak dikenal: ${unknown.map((key) => `${section}.${key}`).join(", ")}`);
  }
  let config: AppConfig;
  try {
    config = updateConfigFile((raw) => {
      for (const [section, values] of Object.entries(patch)) {
        const current = raw[section];
        raw[section] = { ...(current && typeof current === "object" ? current : {}), ...(values as object) };
      }
    });
  } catch (error) {
    throw new HttpError(400, (error as Error).message);
  }
  return settingsJson(config);
}

function meta(port: number) {
  const config = loadConfig();
  return {
    handle: config.account.handle,
    language: config.account.language,
    port,
    themes: THEME_IDS,
    sounds: SFX_IDS,
    platforms: PLATFORMS.map((id) => ({ id, label: PLATFORM_LABEL[id] })),
    defaults: {
      engine: config.video.engine,
      publishPlatforms: config.publish.platforms,
      autopilotPublish: config.autopilot.publish,
      research: config.llm.research,
      voice: config.voice.enabled,
    },
    voiceLabel: voiceLabel(resolveVoiceProvider(config), config),
    scheduleTimes: config.schedule.times,
    redirectUris: { youtube: redirectUri("youtube", port), tiktok: redirectUri("tiktok", port) },
  };
}

async function saveCaption(req: IncomingMessage, id: string) {
  const record = requireVideo(id);
  const { caption } = await parseBody(req, z.object({ caption: z.string().max(10_000) }));
  fs.writeFileSync(path.join(videoDir(record.id), "caption.txt"), caption.replace(/\r\n/g, "\n").trim(), "utf8");
  uiEvents.emit("videos", {});
  return videoDetail(record);
}

async function saveTitle(req: IncomingMessage, id: string) {
  const record = requireVideo(id);
  const body = await parseBody(req, z.object({ title: z.string().max(1000) }));
  const title = body.title.replace(/\s+/g, " ").trim();
  const file = path.join(videoDir(record.id), "title.txt");
  if (!title) {
    fs.rmSync(file, { force: true });
  } else {
    if ([...title].length > YOUTUBE_TITLE_MAX) throw new HttpError(400, `Judul YouTube maksimal ${YOUTUBE_TITLE_MAX} karakter.`);
    if (/[<>]/.test(title)) throw new HttpError(400, "Judul YouTube tidak boleh berisi tanda < atau >.");
    fs.writeFileSync(file, title, "utf8");
  }
  uiEvents.emit("videos", {});
  return videoDetail(record);
}

async function publish(req: IncomingMessage, id: string) {
  const record = requireVideo(id);
  const { platforms } = await parseBody(
    req,
    z.object({ platforms: z.array(PLATFORM).min(1, "Pilih minimal satu platform.") }),
  );
  requireConnected(platforms);
  if (!fs.existsSync(path.join(videoDir(record.id), "video.mp4"))) throw new HttpError(400, "File video.mp4 tidak ada.");
  const targets = PLATFORMS.filter((platform) => platforms.includes(platform));
  return startCliJob({
    kind: "publish",
    title: `Posting: ${record.title}`,
    videoId: record.id,
    args: ["upload", record.id, "--to", targets.join(",")],
  });
}

async function refreshTikTok(id: string) {
  const record = requireVideo(id);
  try {
    await refreshTikTokPost(record.id);
  } catch (error) {
    throw new HttpError(400, (error as Error).message);
  }
  uiEvents.emit("videos", {});
  return videoDetail(requireVideo(record.id));
}

async function rerender(req: IncomingMessage, id: string) {
  const record = requireVideo(id);
  const { engine, direction } = await parseBody(
    req,
    z.object({
      engine: ENGINE.nullable().default(null),
      direction: z.string().trim().max(DIRECTION_MAX_CHARS, `Arahan visual maksimal ${DIRECTION_MAX_CHARS} karakter`).nullable().default(null),
    }),
  );
  if (direction && engine === "template") {
    throw new HttpError(400, "Arahan visual hanya bisa dipakai dengan animasi 3D (engine agent), bukan template.");
  }
  // Arahan selalu dikerjakan agent; tanpa arahan engine kosong = ikut CLI (agent kalau Visual.tsx sudah ada).
  const runEngine = direction ? "agent" : engine;
  return startCliJob({
    kind: "rerender",
    title: direction
      ? `Tuning video (arahan visual, animasi 3D): ${record.title}`
      : `Render ulang${runEngine === "agent" ? " (animasi 3D)" : ""}: ${record.title}`,
    videoId: record.id,
    args: [
      "rerender",
      record.id,
      ...(runEngine ? ["--engine", runEngine] : []),
      // Bentuk --opsi=nilai supaya arahan yang diawali "-" tidak dibaca sebagai opsi.
      ...(direction ? [`--direction=${direction}`] : []),
    ],
  });
}

async function createBrand(req: IncomingMessage) {
  const body = await parseBody(
    req,
    z.object({
      name: z.string().trim().min(1, "Nama brand wajib diisi.").max(80),
      instagram: z.string().trim().max(60).optional(),
      brief: z.string().trim().min(1, "Brief brand wajib diisi.").max(5000),
      colors: z.object({ primary: HEX.optional(), secondary: HEX.optional() }).optional(),
      disclosure: z.string().trim().max(300).optional(),
      logo: z.object({ filename: z.string().min(1), base64: z.string().min(1) }).optional(),
    }),
  );
  const slug = slugify(body.name);
  let existing: BrandProfile | null = null;
  try {
    existing = loadBrand(slug);
  } catch {
    // Brand baru.
  }
  let logo = existing?.logo;
  if (body.logo) {
    const ext = path.extname(body.logo.filename).toLowerCase();
    if (![".png", ".jpg", ".jpeg", ".svg", ".webp"].includes(ext)) throw new HttpError(400, "Logo harus PNG, JPG, SVG, atau WebP.");
    logo = path.join("brands", `${slug}-logo${ext}`);
    fs.mkdirSync(paths.brands, { recursive: true });
    fs.writeFileSync(path.join(paths.root, logo), Buffer.from(body.logo.base64.replace(/^data:[^,]*,/, ""), "base64"));
  }
  const handle = body.instagram?.replace(/^@/, "");
  const profile = BrandProfileSchema.parse({
    name: body.name,
    instagram: handle ? `@${handle}` : undefined,
    brief: body.brief,
    colors: body.colors?.primary || body.colors?.secondary ? body.colors : undefined,
    disclosure: body.disclosure || undefined,
    logo,
  });
  return brandJson(saveBrand(profile), profile);
}

async function brandAngles(req: IncomingMessage, slug: string) {
  const brand = requireBrand(slug);
  const { hint } = await parseBody(req, z.object({ hint: z.string().max(1000).default("") }));
  return startCliJob({
    kind: "angles",
    title: `Ide angle: ${brand.name}`,
    args: ["brand", "angles", slug, ...(hint.trim() ? ["--hint", hint.trim()] : [])],
  });
}

/** Langkah 1: ide (dan/atau video referensi Instagram) -> naskah (Claude) sebagai job; hasilnya { draftId }. */
async function writeDraftJob(req: IncomingMessage) {
  const body = await parseBody(
    req,
    z.object({
      idea: z.string().max(5000).default(""),
      inspirationUrl: z.string().max(500).nullable().default(null),
      brand: z.string().nullable().default(null),
      refId: z.string().nullable().default(null),
      theme: z.enum(THEME_IDS).nullable().default(null),
      research: z.boolean().nullable().default(null),
    }),
  );
  // Link Reel yang ditempel di kolom ide juga dipakai sebagai video referensi.
  const explicit = body.inspirationUrl?.trim() || null;
  const typed = explicit ? { idea: body.idea.trim(), url: parseInstagramUrl(explicit) } : splitInspiration(body.idea);
  if (explicit && !typed.url) {
    throw new HttpError(400, "Link video referensi harus link Reel/postingan Instagram, mis. https://www.instagram.com/reel/ABC123xyz/");
  }
  const { idea, url: inspirationUrl } = typed;
  const brand = body.brand ? requireBrand(body.brand) : null;
  if (!idea && !brand && !inspirationUrl) {
    throw new HttpError(400, "Tulis idenya dulu, tempel link Reel Instagram sebagai video referensi, atau pilih brand supaya Claude yang memilih angle.");
  }
  if (body.refId) requireVideo(body.refId);
  const args = ["script"];
  if (inspirationUrl) args.push("--url", inspirationUrl);
  if (body.brand) args.push("--brand", body.brand);
  if (body.refId) args.push("--ref", body.refId);
  if (body.theme) args.push("--theme", body.theme);
  if (body.research !== null) args.push(body.research ? "--research" : "--no-research");
  if (idea) args.push("--", idea);
  const label =
    idea.split("\n")[0].slice(0, 80) || (inspirationUrl ? `dari video referensi ${inspirationUrl}` : `angle pilihan Claude untuk ${brand?.name}`);
  return startCliJob({ kind: "script", title: `Tulis naskah: ${label}`, args });
}

async function saveDraftScript(req: IncomingMessage, id: string) {
  const draft = requireDraft(id);
  requireDraftIdle(draft);
  const { script } = await parseBody(req, z.object({ script: VideoScriptSchema }));
  const updated: ScriptDraft = { ...draft, script, updatedAt: new Date().toISOString() };
  saveDraft(updated);
  uiEvents.emit("drafts", {});
  return draftDetail(updated);
}

/** Tuning naskah: Claude merevisi naskah sesuai arahan user (job); naskah lama masuk riwayat revisi. */
async function reviseDraftJob(req: IncomingMessage, id: string) {
  const draft = requireDraft(id);
  requireDraftIdle(draft);
  const body = await parseBody(
    req,
    z.object({ direction: z.string().trim().min(3, "Tulis arahan revisinya dulu.").max(3000), research: z.boolean().nullable().default(null) }),
  );
  const args = ["revise", draft.id];
  if (body.research !== null) args.push(body.research ? "--research" : "--no-research");
  args.push("--", body.direction);
  return startCliJob({ kind: "revise", title: `Revisi naskah: ${draft.script.title}`, draftId: draft.id, args });
}

function restoreDraftRevision(id: string, index: number) {
  const draft = requireDraft(id);
  requireDraftIdle(draft);
  if (!draft.revisions[index]) throw new HttpError(404, "Riwayat naskah itu tidak ada.");
  const restored = restoreRevision(draft.id, index);
  uiEvents.emit("drafts", {});
  return draftDetail(restored);
}

function removeDraft(id: string) {
  const draft = requireDraft(id);
  requireDraftIdle(draft);
  deleteDraft(draft.id);
  uiEvents.emit("drafts", {});
  return { ok: true };
}

/** Tahap 3: naskah + take narasi pilihan -> video sebagai job; hasilnya { videoId }, naskahnya dihapus kalau berhasil. */
async function makeFromDraft(req: IncomingMessage, id: string) {
  const draft = requireDraft(id);
  const body = await parseBody(
    req,
    z.object({
      engine: ENGINE.nullable().default(null),
      voice: z.boolean().nullable().default(null),
      publish: z.array(PLATFORM).default([]),
    }),
  );
  const config = loadConfig();
  const { errors } = checkScript(draft.script, draft.brand !== null, config);
  if (errors.length > 0) {
    throw new HttpError(400, `Naskah belum bisa dibuat jadi video:\n${errors.map((issue) => `- ${issue.message}`).join("\n")}`);
  }
  const narrationProblem = (body.voice ?? config.voice.enabled) ? readyTakeProblem(draft, config) : null;
  if (narrationProblem) throw new HttpError(400, narrationProblem);
  if (draft.brand) {
    try {
      loadBrand(draft.brand);
    } catch (error) {
      throw new HttpError(400, (error as Error).message);
    }
  }
  if (loadHistory().some((record) => record.id === draft.id)) {
    throw new HttpError(409, `Naskah ini sudah jadi video "${draft.id}".`);
  }
  requireConnected(body.publish);
  const args = ["make", "--draft", draft.id];
  if (body.engine) args.push("--engine", body.engine);
  if (body.voice !== null) args.push(body.voice ? "--voice" : "--no-voice");
  if (body.publish.length > 0) args.push("--upload", "--to", body.publish.join(","));
  return startCliJob({ kind: "make", title: `Bikin video: ${draft.script.title}`, draftId: draft.id, videoId: null, args });
}

async function autopilot(req: IncomingMessage) {
  const body = await parseBody(
    req,
    z.object({ publish: z.boolean().nullable().default(null), engine: ENGINE.nullable().default(null) }),
  );
  const args = ["autopilot"];
  if (body.publish !== null) args.push(body.publish ? "--publish" : "--no-publish");
  if (body.engine) args.push("--engine", body.engine);
  return startCliJob({ kind: "autopilot", title: "Autopilot: ide → video → posting", args });
}

async function saveIdeas(req: IncomingMessage) {
  const { text } = await parseBody(req, z.object({ text: z.string().max(200_000) }));
  fs.mkdirSync(path.dirname(paths.ideasQueue), { recursive: true });
  fs.writeFileSync(paths.ideasQueue, text.replace(/\r\n/g, "\n"), "utf8");
  return { text: fs.readFileSync(paths.ideasQueue, "utf8") };
}

async function saveCredentials(req: IncomingMessage, platform: Platform, port: number) {
  const optional = (pattern: RegExp, message: string) => z.string().trim().regex(pattern, message).optional().or(z.literal(""));
  const secret = optional(/^\S{8,}$/, "Secret terlalu pendek atau berisi spasi.");
  const values: Record<string, string | undefined> = {};
  if (platform === "instagram") {
    const body = await parseBody(req, z.object({ appId: optional(/^\d+$/, "App ID berupa angka."), appSecret: secret }));
    values.META_APP_ID = body.appId;
    values.META_APP_SECRET = body.appSecret;
  } else if (platform === "youtube") {
    const body = await parseBody(
      req,
      z.object({ clientId: optional(/^\S+\.apps\.googleusercontent\.com$/, "Client ID berakhiran .apps.googleusercontent.com"), clientSecret: secret }),
    );
    values.YOUTUBE_CLIENT_ID = body.clientId;
    values.YOUTUBE_CLIENT_SECRET = body.clientSecret;
  } else {
    const body = await parseBody(req, z.object({ clientKey: optional(/^\S{4,}$/, "Client key tidak valid."), clientSecret: secret }));
    values.TIKTOK_CLIENT_KEY = body.clientKey;
    values.TIKTOK_CLIENT_SECRET = body.clientSecret;
  }
  // Kolom kosong = nilai lama tetap dipakai.
  const filled = Object.fromEntries(Object.entries(values).filter((entry): entry is [string, string] => Boolean(entry[1])));
  if (Object.keys(filled).length === 0) throw new HttpError(400, "Isi minimal satu kolom.");
  setEnvValues(filled);
  uiEvents.emit("connections", {});
  return connectionJson(platform, port);
}

async function connectInstagram(req: IncomingMessage, port: number) {
  const body = await parseBody(
    req,
    z.object({
      token: z.string().trim().min(20, "Token terlalu pendek, salin ulang dari Graph API Explorer."),
      pageId: z.string().optional(),
    }),
  );
  const env = graphEnv();
  if (!env.appId || !env.appSecret) throw new HttpError(400, "Isi dan simpan App ID & App Secret Meta dulu.");
  let missingScopes: string[] = [];
  try {
    const { auth, userDebug } = await buildAuth(env.appId, env.appSecret, body.token, async (pages) => {
      const chosen = pages.find((page) => page.pageId === body.pageId);
      if (chosen) return chosen;
      throw new HttpError(409, "Ada beberapa Facebook Page yang terhubung ke Instagram. Pilih salah satu.", {
        pages: pages.map((page) => ({ pageId: page.pageId, pageName: page.pageName, igUsername: page.igUsername })),
      });
    });
    writeAuth(auth);
    missingScopes = userDebug.missingScopes;
  } catch (error) {
    throw error instanceof HttpError ? error : new HttpError(400, (error as Error).message);
  }
  uiEvents.emit("connections", {});
  const connection = connectionJson("instagram", port);
  if (missingScopes.length === 0) return connection;
  return { ...connection, problems: [`Izin token kurang: ${missingScopes.join(", ")}. Buat token baru dengan izin lengkap.`] };
}

async function liveConnections(port: number) {
  return Promise.all(PLATFORMS.map(async (platform) => connectionJson(platform, port, await checkConnection(platform))));
}

function voiceInfo() {
  const config = loadConfig();
  return {
    label: voiceLabel(resolveVoiceProvider(config), config),
    auditionUrl: fs.existsSync(path.join(AUDITION_DIR, "index.html")) ? "/audisi/" : null,
    choices: savedVoiceChoices(),
  };
}

async function voiceAudition(req: IncomingMessage) {
  const body = await parseBody(req, z.object({ mode: z.enum(["semua", "mirip"]), text: z.string().max(2000).optional() }));
  const text = body.text?.trim();
  return startCliJob({
    kind: "voice",
    title: body.mode === "mirip" ? "Audisi suara mirip patokan" : "Audisi semua suara",
    args: ["voice", ...(body.mode === "mirip" ? ["mirip"] : []), ...(text ? [text] : []), "--no-open"],
  });
}

async function useVoice(req: IncomingMessage) {
  const { number } = await parseBody(req, z.object({ number: z.number().int().min(1) }));
  try {
    chooseVoice(number);
  } catch (error) {
    throw new HttpError(400, (error as Error).message);
  }
  uiEvents.emit("voices", {});
  return { label: voiceInfo().label };
}

function schedule(action: "install" | "remove") {
  if (process.platform !== "win32") throw new HttpError(400, "Jadwal otomatis memakai Windows Task Scheduler (khusus Windows).");
  return startCommandJob({
    kind: "schedule",
    title: action === "install" ? "Pasang jadwal autopilot" : "Hapus jadwal autopilot",
    command: "powershell.exe",
    args: ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(paths.root, "scripts", `schedule-${action}.ps1`)],
  });
}

const ROUTES: Route[] = [
  ["GET", /^\/api\/meta$/, ({ port }) => meta(port)],
  ["GET", /^\/api\/videos$/, () => loadHistory().reverse().map(videoJson)],
  ["GET", /^\/api\/videos\/([^/]+)$/, ({ params }) => videoDetail(requireVideo(params[0]))],
  ["PUT", /^\/api\/videos\/([^/]+)\/caption$/, ({ req, params }) => saveCaption(req, params[0])],
  ["PUT", /^\/api\/videos\/([^/]+)\/title$/, ({ req, params }) => saveTitle(req, params[0])],
  ["POST", /^\/api\/videos\/([^/]+)\/publish$/, ({ req, params }) => publish(req, params[0])],
  ["POST", /^\/api\/videos\/([^/]+)\/tiktok-status$/, ({ params }) => refreshTikTok(params[0])],
  ["POST", /^\/api\/videos\/([^/]+)\/rerender$/, ({ req, params }) => rerender(req, params[0])],
  [
    "POST",
    /^\/api\/videos\/([^/]+)\/revoice$/,
    ({ params }) => {
      const record = requireVideo(params[0]);
      return startCliJob({ kind: "revoice", title: `Bacakan ulang: ${record.title}`, videoId: record.id, args: ["revoice", record.id] });
    },
  ],
  [
    "POST",
    /^\/api\/videos\/([^/]+)\/open-folder$/,
    ({ params }) => {
      openInBrowser(videoDir(requireVideo(params[0]).id));
      return { ok: true };
    },
  ],
  ["GET", /^\/api\/brands$/, () => listBrands().map(({ slug, profile }) => brandJson(slug, profile))],
  ["POST", /^\/api\/brands$/, ({ req }) => createBrand(req)],
  ["POST", /^\/api\/brands\/([^/]+)\/angles$/, ({ req, params }) => brandAngles(req, params[0])],
  [
    "GET",
    /^\/api\/drafts$/,
    () => {
      const config = loadConfig();
      return listDrafts().map((draft) => draftSummary(draft, config));
    },
  ],
  ["POST", /^\/api\/drafts$/, ({ req }) => writeDraftJob(req)],
  ["GET", /^\/api\/drafts\/([^/]+)$/, ({ params }) => draftDetail(requireDraft(params[0]))],
  ["PUT", /^\/api\/drafts\/([^/]+)$/, ({ req, params }) => saveDraftScript(req, params[0])],
  ["POST", /^\/api\/drafts\/([^/]+)\/revise$/, ({ req, params }) => reviseDraftJob(req, params[0])],
  ["POST", /^\/api\/drafts\/([^/]+)\/revisions\/(\d+)\/restore$/, ({ params }) => restoreDraftRevision(params[0], Number(params[1]))],
  ["DELETE", /^\/api\/drafts\/([^/]+)$/, ({ params }) => removeDraft(params[0])],
  ["POST", /^\/api\/drafts\/([^/]+)\/make$/, ({ req, params }) => makeFromDraft(req, params[0])],
  ["POST", /^\/api\/autopilot$/, ({ req }) => autopilot(req)],
  ["GET", /^\/api\/ideas$/, () => ({ text: fs.existsSync(paths.ideasQueue) ? fs.readFileSync(paths.ideasQueue, "utf8") : "" })],
  ["PUT", /^\/api\/ideas$/, ({ req }) => saveIdeas(req)],
  ["GET", /^\/api\/jobs$/, () => listJobs()],
  ["GET", /^\/api\/jobs\/([^/]+)$/, ({ params }) => getJob(params[0])],
  ["POST", /^\/api\/jobs\/([^/]+)\/cancel$/, ({ params }) => cancelJob(params[0])],
  [
    "GET",
    /^\/api\/connections$/,
    ({ url, port }) =>
      url.searchParams.get("live") === "1" ? liveConnections(port) : PLATFORMS.map((platform) => connectionJson(platform, port)),
  ],
  [
    "PUT",
    /^\/api\/connections\/([^/]+)\/credentials$/,
    ({ req, params, port }) => saveCredentials(req, parsePlatformParam(params[0]), port),
  ],
  ["POST", /^\/api\/connections\/instagram$/, ({ req, port }) => connectInstagram(req, port)],
  [
    "DELETE",
    /^\/api\/connections\/([^/]+)$/,
    async ({ params, port }) => {
      const platform = parsePlatformParam(params[0]);
      await disconnect(platform);
      uiEvents.emit("connections", {});
      return connectionJson(platform, port);
    },
  ],
  ["GET", /^\/api\/settings$/, () => settingsJson()],
  ["PUT", /^\/api\/settings$/, ({ req }) => updateSettings(req)],
  ["GET", /^\/api\/voice$/, () => voiceInfo()],
  ["POST", /^\/api\/voice\/audition$/, ({ req }) => voiceAudition(req)],
  ["POST", /^\/api\/voice\/choose$/, ({ req }) => useVoice(req)],
  ["POST", /^\/api\/schedule\/install$/, () => schedule("install")],
  ["POST", /^\/api\/schedule\/remove$/, () => schedule("remove")],
  ...narrationRoutes,
];

export async function handleApi(method: string, url: URL, req: IncomingMessage, port: number): Promise<unknown> {
  for (const [routeMethod, pattern, handler] of ROUTES) {
    if (routeMethod !== method) continue;
    const match = pattern.exec(url.pathname);
    if (!match) continue;
    let params: string[];
    try {
      params = match.slice(1).map(decodeURIComponent);
    } catch {
      throw new HttpError(400, "Alamat tidak valid.");
    }
    return handler({ req, url, params, port });
  }
  throw new HttpError(404, `Endpoint tidak ditemukan: ${method} ${url.pathname}`);
}

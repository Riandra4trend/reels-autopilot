import fs from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { type AppConfig, loadConfig } from "../core/config";
import { readJsonFile, slugify, writeJsonFile } from "../core/files";
import { log } from "../core/log";
import { paths, videoDir } from "../core/paths";
import { buildBeats } from "../shared/beats";
import { REEL_FPS } from "../shared/constants";
import { type BrandStyle, type ReelProps, type ThemeId, type VideoScript, VideoScriptSchema } from "../shared/script-schema";
import { agentEntry, createAgentVisual, DIRECTION_MAX_CHARS, visualDir, writeAgentTimeline } from "./agent-visual";
import { type BrandProfile, brandDisclosure, loadBrand, resolveBrandLogo, saveBrand } from "./brands";
import { buildCaption } from "./caption";
import { applyStandardCta, closingLineOfVideo, ctaLine, followWordIndex } from "./cta";
import { deleteDraft, loadDraft, type ScriptDraft, saveDraft, withRevisedScript } from "./drafts";
import { findRecord, loadHistory, recentTitles, upsertRecord, type VideoRecord } from "./history";
import { fetchInspiration } from "./inspiration-fetch";
import { measureLoudness } from "./loudness";
import { renderReel } from "./render";
import { checkScript, normalizeScript, writeScript } from "./script";
import { isTakeCurrent, loadTake, NARRATION_SRC, type Take, takeAudioFile } from "./takes";
import { buildTimeline, coverFrame } from "./timeline";
import { defaultVoiceChoice } from "./voice/choice";
import { recordNarration, type SceneVoice } from "./voice/index";
import { narrationText, speakable } from "./voice/text";

/** Input langkah 1 (ide -> naskah). */
export type DraftInput = {
  /** Ide/arahan dari user; boleh kosong kalau ada video referensi (topiknya diambil dari sana). */
  idea: string;
  brand: BrandProfile | null;
  /** id video lama yang formatnya mau ditiru (lihat `npm run list`). */
  refId: string | null;
  /** Link Reel Instagram yang isinya dijadikan bahan naskah (bahasa apa pun; naskahnya tetap bahasa akun). */
  inspirationUrl: string | null;
  /** Paksa tema tertentu; null = Claude yang memilih (atau ikut video referensi). */
  theme: ThemeId | null;
  /** null = ikut reels.config.json */
  research: boolean | null;
};

export type ProduceInput = DraftInput & {
  voice: boolean | null;
  /** null = ikut reels.config.json (video.engine). */
  engine: VideoRecord["engine"] | null;
  source: VideoRecord["source"];
};

/** Narasi video: take pilihan tahap Suara, direkam saat video dibuat (sekali jalan/autopilot), atau tanpa suara. */
type NarrationSource = { kind: "take"; take: Take; file: string } | { kind: "record" } | { kind: "none" };

type VideoOptions = {
  engine: VideoRecord["engine"] | null;
  narration: NarrationSource;
  source: VideoRecord["source"];
  createdAt: Date;
};

const CONFIDENCE_RANK = { low: 0, medium: 1, high: 2 } as const;
const MUSIC_EXTENSIONS: Record<string, true> = { ".mp3": true, ".m4a": true, ".aac": true, ".wav": true, ".ogg": true };
/** Kenyaringan khas narasi TTS; acuan level musik kalau video tanpa voiceover. */
const REFERENCE_VOICE_LUFS = -17;
/** Alasan review soal narasi; diganti setiap narasinya dibuat ulang (revoice). */
const VOICE_FALLBACK_REASON = "narasi memakai suara cadangan Edge";
const VOICE_FAILED_REASON = "voiceover gagal dibuat, video tanpa suara narasi";

const countWords = (text: string) => text.split(/\s+/).filter(Boolean).length;

function videoId(now: Date, label: string): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  return `${stamp}-${slugify(label, 40)}`;
}

/**
 * Volume musik dihitung dari kenyaringan terukur, bukan angka tetap: musik selalu `video.musicLevelDb` dB di
 * bawah narasi, apa pun mastering track-nya (lagu komersial bisa 10 dB lebih keras daripada bed bawaan).
 */
async function musicBed(publicDir: string, src: string | null, narrationSrc: string | null, config: AppConfig): Promise<ReelProps["music"]> {
  if (!src) return null;
  const [musicLufs, voiceLufs] = await Promise.all([
    measureLoudness(path.join(publicDir, src)),
    narrationSrc ? measureLoudness(path.join(publicDir, narrationSrc)) : null,
  ]);
  if (musicLufs === null) return null;
  const gainDb = (voiceLufs ?? REFERENCE_VOICE_LUFS) + config.video.musicLevelDb - musicLufs;
  return { src, volume: Math.min(1, 10 ** (gainDb / 20)) };
}

/** Salin aset statis yang dibutuhkan render ke publicDir milik video ini. */
function stageAssets(publicDir: string, config: AppConfig, brand: BrandProfile | null) {
  fs.cpSync(paths.sfxDir, path.join(publicDir, "sfx"), { recursive: true });

  let musicSrc: string | null = null;
  const tracks = fs.existsSync(paths.musicDir)
    ? fs.readdirSync(paths.musicDir).filter((file) => MUSIC_EXTENSIONS[path.extname(file).toLowerCase()])
    : [];
  if (tracks.length > 0) {
    const track = tracks[Math.floor(Math.random() * tracks.length)];
    musicSrc = `music${path.extname(track).toLowerCase()}`;
    fs.copyFileSync(path.join(paths.musicDir, track), path.join(publicDir, musicSrc));
    log.info(`Musik latar: ${track}`);
  }

  let brandStyle: BrandStyle | null = null;
  if (brand) {
    const logoFile = resolveBrandLogo(brand);
    let logo: string | null = null;
    if (logoFile) {
      logo = `brand/logo${path.extname(logoFile).toLowerCase()}`;
      fs.mkdirSync(path.join(publicDir, "brand"), { recursive: true });
      fs.copyFileSync(logoFile, path.join(publicDir, logo));
    } else if (brand.logo) {
      log.warn(`Logo brand tidak ditemukan: ${brand.logo} (render tanpa logo)`);
    }
    brandStyle = {
      name: brand.name,
      logo,
      primary: brand.colors?.primary ?? null,
      secondary: brand.colors?.secondary ?? null,
      disclosure: brandDisclosure(brand, config.account.language),
    };
  }
  return { musicSrc, brandStyle };
}

/**
 * Tampilan template hanya cadangan darurat kalau animasi 3D gagal (mis. kuota Claude habis): videonya tetap dibuat
 * supaya naskah & narasi tidak hilang, tapi tidak pernah diposting otomatis.
 */
const TEMPLATE_FALLBACK_REASON = "animasi 3D gagal dibuat, jadi video memakai tampilan template cadangan";

function reviewReasons(script: VideoScript, durationSec: number, voiceIssue: string | null, config: AppConfig): string[] {
  const reasons: string[] = [];
  if (CONFIDENCE_RANK[script.confidence] < CONFIDENCE_RANK[config.autopilot.minConfidence]) {
    reasons.push(`confidence fakta "${script.confidence}" (minimal "${config.autopilot.minConfidence}"): ${script.factCheckNote}`);
  }
  if (durationSec > config.video.maxSeconds) {
    reasons.push(`durasi ${durationSec.toFixed(1)} detik > batas ${config.video.maxSeconds} detik`);
  }
  if (voiceIssue) reasons.push(voiceIssue);
  return reasons;
}

/**
 * Kata pertama ajakan follow di scene terakhir (kartu follow muncul di kata itu). Dengan narasi dihitung dari kata
 * yang benar-benar dibacakan: teks lisan bisa punya jumlah kata berbeda dari naskah (mis. "50%" → "50 persen").
 */
function followIndex(script: VideoScript, voices: SceneVoice[], config: AppConfig): number {
  const words = voices.at(-1)?.words;
  if (!words || script.scenes.at(-1)?.type !== "cta") return followWordIndex(script, config);
  return Math.max(0, words.length - countWords(speakable(ctaLine(config, true), config.account.language)));
}

/**
 * Naskah video lama dengan ajakan follow dari Pengaturan sekarang: ajakan yang dipakai saat video itu dibuat (bisa
 * sudah diganti, mis. akun ganti nama) dibuang dulu.
 */
function withCurrentCta(script: VideoScript, config: AppConfig): VideoScript {
  const last = script.scenes.at(-1);
  if (!last || last.type !== "cta") return script;
  const closing = { ...last, voiceover: closingLineOfVideo(last.voiceover, last.text, config) };
  return applyStandardCta({ ...script, scenes: [...script.scenes.slice(0, -1), closing] }, config);
}

/**
 * Naskah video lama yang bisa dijadikan contoh format (`--ref`): null kalau script.json tidak ada atau dibuat
 * dengan format lama (tipe scene yang sudah tidak dikenal).
 */
export function findReferenceScript(id: string): VideoScript | null {
  const parsed = VideoScriptSchema.safeParse(readJsonFile<unknown>(path.join(videoDir(id), "script.json"), null));
  return parsed.success ? parsed.data : null;
}

/** Label id naskah/video: ide yang diketik; tanpa ide (hanya video referensi) dipakai judul naskah buatan Claude. */
function idLabel(input: DraftInput, script: VideoScript): string {
  const topic = input.idea.trim() || script.title;
  return input.brand ? `${input.brand.name} ${topic}` : topic;
}

/** Ide (dan video referensi) -> naskah (Claude). Belum disimpan ke mana pun; id naskah = id video nantinya. */
async function scriptStage(input: DraftInput, config: AppConfig): Promise<ScriptDraft> {
  const createdAt = new Date().toISOString();
  const research = input.research ?? config.llm.research;
  const reference = input.refId ? findReferenceScript(findRecord(input.refId).id) : null;
  if (input.refId && !reference) {
    throw new Error(`Video "${input.refId}" tidak bisa jadi referensi: script.json tidak ada atau dibuat dengan format lama.`);
  }
  const inspiration = input.inspirationUrl ? await fetchInspiration(input.inspirationUrl, config) : null;

  log.step("Menulis naskah...");
  const written = await writeScript({
    config,
    idea: input.idea,
    brand: input.brand,
    reference,
    inspiration,
    avoidTitles: recentTitles(),
    research,
    revision: null,
  });
  const script: VideoScript = { ...written.value, theme: input.theme ?? reference?.theme ?? written.value.theme };
  const id = videoId(new Date(createdAt), idLabel(input, script));
  log.ok(`Naskah ${id}: "${script.title}" (${script.scenes.length} scene, confidence ${script.confidence})`);
  return {
    id,
    idea: input.idea,
    brand: input.brand ? slugify(input.brand.name) : null,
    refId: input.refId,
    inspiration,
    research,
    createdAt,
    updatedAt: createdAt,
    llm: { provider: written.provider, durationMs: written.durationMs, attempts: written.attempts },
    script,
    chosenTake: null,
    revisions: [],
  };
}

/** Naskah + narasi -> visual (animasi atau template) -> render (Remotion) -> output/<id>/ + riwayat. */
async function videoStage(draft: ScriptDraft, brand: BrandProfile | null, options: VideoOptions, config: AppConfig): Promise<VideoRecord> {
  const { id } = draft;
  const dir = videoDir(id);
  const publicDir = path.join(dir, "public");
  log.step(`Video ${id}`);

  const script = applyStandardCta(normalizeScript(draft.script), config);
  fs.mkdirSync(publicDir, { recursive: true });
  writeJsonFile(path.join(dir, "script.json"), script);

  const brandSlug = brand ? saveBrand(brand) : null;
  const { musicSrc, brandStyle } = stageAssets(publicDir, config, brand);

  let voices: SceneVoice[] = [];
  // Terisi kalau narasi tidak sesuai pilihan user: video ditahan untuk review, tidak diposting otomatis.
  let voiceIssue: string | null = null;
  const narrationFile = path.join(publicDir, NARRATION_SRC);
  const { narration } = options;
  if (narration.kind === "take") {
    fs.mkdirSync(path.dirname(narrationFile), { recursive: true });
    fs.copyFileSync(narration.file, narrationFile);
    voices = narration.take.voices;
    if (narration.take.fallbackReason) voiceIssue = `${VOICE_FALLBACK_REASON}: ${narration.take.fallbackReason}`;
    log.info(`Narasi: take ${narration.take.number} (${narration.take.label}).`);
  } else if (narration.kind === "record") {
    try {
      const recorded = await recordNarration({
        text: narrationText(script, config),
        choice: defaultVoiceChoice(config),
        fallback: config.voice.provider === "auto",
        outFile: narrationFile,
        src: NARRATION_SRC,
        config,
      });
      voices = recorded.voices;
      if (recorded.fallbackReason) voiceIssue = `${VOICE_FALLBACK_REASON}: ${recorded.fallbackReason}`;
    } catch (error) {
      voiceIssue = VOICE_FAILED_REASON;
      log.warn(`${(error as Error).message} — lanjut render tanpa voiceover`);
    }
  }

  const { timings, followCardFrom } = buildTimeline(script.scenes, voices, followIndex(script, voices, config));
  const music = await musicBed(publicDir, musicSrc, voices[0]?.src ?? null, config);
  const props: ReelProps = {
    script,
    timings,
    handle: config.account.handle,
    followCardFrom,
    locale: config.account.language === "id" ? "id-ID" : "en-US",
    captions: config.video.captions,
    sfx: config.video.sfx,
    music,
    brand: brandStyle,
  };
  writeJsonFile(path.join(dir, "props.json"), props);

  const cover = coverFrame(timings);
  const output = {
    videoFile: path.join(dir, "video.mp4"),
    coverFile: path.join(dir, "cover.jpg"),
    coverFrame: cover,
    crf: config.video.crf,
  };
  const templateSource = { entryPoint: paths.remotionEntry, props, publicDir, webgl: false };
  let engine: VideoRecord["engine"] = "template";
  let engineNote: string | null = null;
  let rendered: { durationSec: number; sizeBytes: number } | null = null;
  if ((options.engine ?? config.video.engine) === "agent") {
    try {
      const entryPoint = await createAgentVisual({ id, dir, props, config });
      rendered = await renderReel({ entryPoint, props, publicDir, webgl: true }, output);
      engine = "agent";
    } catch (error) {
      if (!config.video.fallbackToTemplate) throw error;
      engineNote = `Animasi custom gagal, dirender dengan template: ${(error as Error).message.split("\n")[0]}`;
      log.warn(engineNote);
    }
  }
  const { durationSec, sizeBytes } = rendered ?? (await renderReel(templateSource, output));
  fs.writeFileSync(path.join(dir, "caption.txt"), buildCaption(script, config, brand), "utf8");

  const reasons = reviewReasons(script, durationSec, voiceIssue, config);
  if (engineNote) reasons.push(`${TEMPLATE_FALLBACK_REASON}; buat animasinya nanti: npm run rerender -- ${id} --engine agent`);
  const record: VideoRecord = {
    id,
    title: script.title,
    topic: script.topic,
    idea: draft.idea,
    inspirationUrl: draft.inspiration?.url ?? null,
    kind: brand ? "brand" : "organic",
    brand: brandSlug,
    source: options.source,
    createdAt: options.createdAt.toISOString(),
    status: reasons.length > 0 ? "needs_review" : "rendered",
    theme: script.theme,
    confidence: script.confidence,
    durationSec: Number(durationSec.toFixed(2)),
    thumbOffsetMs: Math.round((cover / REEL_FPS) * 1000),
    llm: draft.llm,
    voice: voices.length > 0,
    engine,
    engineNote,
    reviewReasons: reasons,
    posts: {},
  };
  upsertRecord(record);
  log.ok(`Selesai: ${path.join(dir, "video.mp4")} (${durationSec.toFixed(1)} detik, ${(sizeBytes / 1_048_576).toFixed(1)} MB)`);
  for (const reason of reasons) log.warn(`Perlu review: ${reason}`);
  return record;
}

/** Ide -> naskah (Claude) -> narasi (TTS) -> render (Remotion) -> output/<id>/ + riwayat, sekali jalan. */
export async function produceVideo(input: ProduceInput, config: AppConfig = loadConfig()): Promise<VideoRecord> {
  const draft = await scriptStage(input, config);
  const narration: NarrationSource = (input.voice ?? config.voice.enabled) ? { kind: "record" } : { kind: "none" };
  return videoStage(draft, input.brand, { engine: input.engine, narration, source: input.source, createdAt: new Date(draft.createdAt) }, config);
}

/** Tahap 1: ide -> naskah (Claude) yang disimpan di data/drafts/<id>.json supaya bisa diedit dulu. */
export async function writeDraft(input: DraftInput, config: AppConfig = loadConfig()): Promise<ScriptDraft> {
  const draft = await scriptStage(input, config);
  saveDraft(draft);
  return draft;
}

/**
 * Tahap 1, revisi: Claude menulis ulang naskah mengikuti arahan user (alur, pembuka, gaya, fakta, visual …).
 * Naskah lama masuk riwayat revisi supaya bisa dikembalikan; take narasi lama otomatis jadi basi.
 */
export async function reviseDraft(id: string, direction: string, research: boolean | null, config: AppConfig = loadConfig()): Promise<ScriptDraft> {
  const draft = loadDraft(id);
  log.step(`Merevisi naskah "${draft.script.title}"...`);
  const written = await writeScript({
    config,
    idea: draft.idea,
    brand: draft.brand ? loadBrand(draft.brand) : null,
    reference: null,
    inspiration: draft.inspiration,
    avoidTitles: [],
    research: research ?? draft.research,
    revision: { script: draft.script, direction },
  });
  const revised: ScriptDraft = {
    ...withRevisedScript(draft, written.value, direction, new Date().toISOString()),
    llm: { provider: written.provider, durationMs: written.durationMs, attempts: written.attempts },
  };
  saveDraft(revised);
  log.ok(`Naskah direvisi: "${revised.script.title}" (${revised.script.scenes.length} scene, confidence ${revised.script.confidence})`);
  return revised;
}

/**
 * Narasi untuk video dari naskah: take yang dipilih di tahap Suara. Belum ada take terpilih (mis. langsung
 * `npm run make -- --draft`) → narasi direkam saat video dibuat dengan suara default. Take basi ditolak.
 */
function draftNarration(draft: ScriptDraft, voice: boolean | null, config: AppConfig): NarrationSource {
  if (!(voice ?? config.voice.enabled)) return { kind: "none" };
  if (draft.chosenTake === null) {
    log.info("Belum ada take narasi yang dipilih: narasi direkam sekarang dengan suara default.");
    return { kind: "record" };
  }
  const take = loadTake(draft.id, draft.chosenTake);
  if (!isTakeCurrent(take, draft, config)) {
    throw new Error(
      `Take ${take.number} direkam sebelum naskah atau ajakan follow-nya diubah. Rekam take baru di tahap Suara ` +
        `(dashboard, atau npm run take -- ${draft.id}).`,
    );
  }
  return { kind: "take", take, file: takeAudioFile(draft.id, take.number) };
}

/**
 * Tahap 3: naskah (sudah diedit) + narasi pilihan -> video. Naskah dan rekamannya dihapus setelah video jadi; kalau
 * gagal, semuanya tetap ada dan bisa dicoba lagi.
 */
export async function produceFromDraft(
  id: string,
  options: { engine: VideoRecord["engine"] | null; voice: boolean | null },
  config: AppConfig = loadConfig(),
): Promise<VideoRecord> {
  const draft = loadDraft(id);
  const brand = draft.brand ? loadBrand(draft.brand) : null;
  const { errors } = checkScript(draft.script, brand !== null, config);
  if (errors.length > 0) {
    throw new Error(`Naskah belum bisa dibuat jadi video:\n${errors.map((issue) => `- ${issue.message}`).join("\n")}`);
  }
  if (loadHistory().some((record) => record.id === draft.id)) {
    throw new Error(`Video "${draft.id}" sudah ada di riwayat; naskah ini sudah pernah dibuat jadi video.`);
  }
  const narration = draftNarration(draft, options.voice, config);
  // Sisa percobaan sebelumnya yang gagal di tengah jalan (mis. render error): mulai dari folder bersih.
  fs.rmSync(videoDir(draft.id), { recursive: true, force: true });

  const record = await videoStage(draft, brand, { engine: options.engine, narration, source: "manual", createdAt: new Date() }, config);
  deleteDraft(draft.id);
  return record;
}

/**
 * props.json milik output/<id>/. Video dari versi lama (sebelum format "bikin dari nol": tanpa header babak,
 * narasi per scene) tidak cocok lagi dengan komponen Remotion sekarang, jadi ditolak dengan pesan yang jelas.
 */
export function loadProps(dir: string): ReelProps {
  const props = readJsonFile<Partial<ReelProps> | null>(path.join(dir, "props.json"), null);
  if (!props) throw new Error(`props.json tidak ada di ${dir}`);
  if (props.followCardFrom === undefined) {
    throw new Error(
      `Video di ${dir} dibuat dengan format lama dan tidak bisa dirender ulang. video.mp4-nya tetap bisa diupload; untuk versi baru, buat ulang dengan "npm run make".`,
    );
  }
  return props as ReelProps;
}

/** Total waktu menunggu file tujuan yang sedang dibuka aplikasi lain (Windows mengunci file yang sedang diputar). */
const LOCKED_FILE_WAIT_MS = 60_000;

/**
 * Ganti `to` dengan `from`. Di Windows file yang sedang diputar pemutar video (atau dipindai antivirus) tidak bisa
 * ditimpa, jadi dicoba lagi beberapa kali sebelum menyerah dengan pesan yang menjelaskan penyebabnya.
 */
async function replaceLockedFile(from: string, to: string): Promise<void> {
  const deadline = Date.now() + LOCKED_FILE_WAIT_MS;
  for (;;) {
    try {
      fs.renameSync(from, to);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "EPERM" && code !== "EBUSY" && code !== "EACCES") throw error;
      if (Date.now() > deadline) {
        throw new Error(`${path.basename(to)} sedang dibuka aplikasi lain (mis. pemutar video), jadi tidak bisa diganti. Tutup dulu, lalu render ulang.`);
      }
      log.warn(`${path.basename(to)} sedang dibuka aplikasi lain; mencoba lagi sebentar lagi...`);
      await sleep(5_000);
    }
  }
}

/**
 * Render video yang sudah ada dari output/<id>/ (props.json + aset). Video & cover baru ditulis ke file sementara dan
 * baru menggantikan yang lama kalau render berhasil. Engine default: agent kalau visual/Visual.tsx ada, selain itu
 * template; engine agent tanpa Visual.tsx (dulu jatuh ke template) → animasinya dibuat dulu. `direction` (tuning,
 * hanya engine agent): agent merevisi Visual.tsx sesuai arahan sebelum dirender. Riwayat tidak diubah; pemanggil
 * menyimpan record hasilnya.
 */
async function renderStored(
  record: VideoRecord,
  engine: VideoRecord["engine"] | null,
  config: AppConfig,
  direction: string | null = null,
): Promise<VideoRecord> {
  const dir = videoDir(record.id);
  const props = loadProps(dir);
  const hasVisual = fs.existsSync(path.join(dir, "visual", "Visual.tsx"));
  const useAgent = (engine ?? (hasVisual ? "agent" : "template")) === "agent";
  if (useAgent && (!hasVisual || direction)) await createAgentVisual({ id: record.id, dir, props, config, direction });
  const next = { videoFile: path.join(dir, "video.next.mp4"), coverFile: path.join(dir, "cover.next.jpg") };
  let rendered: { durationSec: number; sizeBytes: number };
  try {
    rendered = await renderReel(
      { entryPoint: useAgent ? agentEntry(dir) : paths.remotionEntry, props, publicDir: path.join(dir, "public"), webgl: useAgent },
      { ...next, coverFrame: Math.round((record.thumbOffsetMs / 1000) * REEL_FPS), crf: config.video.crf },
    );
    await replaceLockedFile(next.videoFile, path.join(dir, "video.mp4"));
    await replaceLockedFile(next.coverFile, path.join(dir, "cover.jpg"));
  } finally {
    fs.rmSync(next.videoFile, { force: true });
    fs.rmSync(next.coverFile, { force: true });
  }
  // Animasi 3D menggantikan tampilan template cadangan, jadi alasan review itu tidak berlaku lagi.
  const remainingReasons = useAgent
    ? record.reviewReasons.filter((reason) => !reason.startsWith(TEMPLATE_FALLBACK_REASON))
    : record.reviewReasons;
  log.ok(
    `Render selesai: ${path.join(dir, "video.mp4")} (${rendered.durationSec.toFixed(1)} detik, ${(rendered.sizeBytes / 1_048_576).toFixed(1)} MB)`,
  );
  return {
    ...record,
    durationSec: Number(rendered.durationSec.toFixed(2)),
    engine: useAgent ? "agent" : "template",
    engineNote: null,
    reviewReasons: remainingReasons,
    status: remainingReasons.length > 0 ? "needs_review" : "rendered",
  };
}

/**
 * Render ulang video yang sudah ada, mis. setelah Visual.tsx atau props.json diedit. caption.txt tidak diubah.
 * `direction`: arahan visual (tuning) yang diterapkan agent ke animasinya dulu; engine kosong = agent.
 */
export async function rerenderVideo(
  id: string,
  engine: VideoRecord["engine"] | null,
  config: AppConfig = loadConfig(),
  direction: string | null = null,
): Promise<VideoRecord> {
  const text = direction?.trim() || null;
  if (text && (engine ?? "agent") !== "agent") {
    throw new Error("Arahan visual hanya bisa dipakai dengan engine agent (animasi 3D custom), bukan template.");
  }
  if (text && [...text].length > DIRECTION_MAX_CHARS) {
    throw new Error(`Arahan visual terlalu panjang: ${[...text].length} karakter (maksimal ${DIRECTION_MAX_CHARS}).`);
  }
  const updated = await renderStored(findRecord(id), text ? "agent" : engine, config, text);
  upsertRecord(updated);
  return updated;
}

/** File video yang ikut diganti saat narasi dibacakan ulang (dicadangkan supaya bisa dikembalikan kalau gagal). */
const REVOICE_FILES = ["props.json", "script.json", path.join("visual", "timeline.json")];

/**
 * Bacakan ulang narasi video yang sudah jadi dengan suara default sekarang dan ajakan follow (slogan) dari Pengaturan
 * sekarang, lalu render ulang. Animasi dan caption.txt tetap; animasi 3D ikut timing baru karena semua gerakannya
 * terikat ke kata. Kalau render gagal, narasi dan props lama dikembalikan.
 */
export async function revoiceVideo(id: string, config: AppConfig = loadConfig()): Promise<VideoRecord> {
  const record = findRecord(id);
  const dir = videoDir(record.id);
  const publicDir = path.join(dir, "public");
  const props = loadProps(dir);
  const script = withCurrentCta(props.script, config);

  // Rekam di folder sementara dulu: kalau suaranya gagal dibuat, video lama tetap utuh.
  const staging = path.join(dir, ".revoice");
  const backup = path.join(dir, ".revoice-backup");
  fs.rmSync(staging, { recursive: true, force: true });
  fs.rmSync(backup, { recursive: true, force: true });
  try {
    const narration = await recordNarration({
      text: narrationText(script, config),
      choice: defaultVoiceChoice(config),
      fallback: config.voice.provider === "auto",
      outFile: path.join(staging, NARRATION_SRC),
      src: NARRATION_SRC,
      config,
    });

    fs.mkdirSync(backup, { recursive: true });
    if (fs.existsSync(path.join(publicDir, "voice"))) fs.renameSync(path.join(publicDir, "voice"), path.join(backup, "voice"));
    for (const file of REVOICE_FILES) {
      if (!fs.existsSync(path.join(dir, file))) continue;
      fs.mkdirSync(path.dirname(path.join(backup, file)), { recursive: true });
      fs.copyFileSync(path.join(dir, file), path.join(backup, file));
    }
    try {
      fs.renameSync(path.join(staging, "voice"), path.join(publicDir, "voice"));
      const { timings, followCardFrom } = buildTimeline(script.scenes, narration.voices, followIndex(script, narration.voices, config));
      const music = await musicBed(publicDir, props.music?.src ?? null, narration.voices[0]?.src ?? null, config);
      writeJsonFile(path.join(dir, "props.json"), { ...props, script, timings, followCardFrom, music } satisfies ReelProps);
      writeJsonFile(path.join(dir, "script.json"), script);
      if (fs.existsSync(visualDir(dir))) writeAgentTimeline(dir, buildBeats(script, timings));

      const reasons = [
        ...record.reviewReasons.filter((reason) => !reason.startsWith(VOICE_FALLBACK_REASON) && reason !== VOICE_FAILED_REASON),
        ...(narration.fallbackReason ? [`${VOICE_FALLBACK_REASON}: ${narration.fallbackReason}`] : []),
      ];
      const thumbOffsetMs = Math.round((coverFrame(timings) / REEL_FPS) * 1000);
      const updated = await renderStored({ ...record, voice: true, reviewReasons: reasons, thumbOffsetMs }, null, config);
      upsertRecord(updated);
      log.ok(`Narasi baru: ${narration.label}${narration.slogan === "tetap" ? " + slogan tetap" : ""}`);
      return updated;
    } catch (error) {
      fs.rmSync(path.join(publicDir, "voice"), { recursive: true, force: true });
      if (fs.existsSync(path.join(backup, "voice"))) fs.renameSync(path.join(backup, "voice"), path.join(publicDir, "voice"));
      for (const file of REVOICE_FILES) {
        if (fs.existsSync(path.join(backup, file))) fs.copyFileSync(path.join(backup, file), path.join(dir, file));
      }
      log.warn("Bacakan ulang gagal: narasi dan props lama dikembalikan.");
      throw error;
    }
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
    fs.rmSync(backup, { recursive: true, force: true });
  }
}

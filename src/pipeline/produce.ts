import fs from "node:fs";
import path from "node:path";
import { type AppConfig, loadConfig } from "../core/config";
import { readJsonFile, slugify, writeJsonFile } from "../core/files";
import { log } from "../core/log";
import { paths, videoDir } from "../core/paths";
import { buildBeats } from "../shared/beats";
import { REEL_FPS } from "../shared/constants";
import { type BrandStyle, type ReelProps, type SceneTiming, type ThemeId, type VideoScript, VideoScriptSchema } from "../shared/script-schema";
import { agentEntry, createAgentVisual, visualDir, writeAgentTimeline } from "./agent-visual";
import { type BrandProfile, brandDisclosure, resolveBrandLogo, saveBrand } from "./brands";
import { buildCaption } from "./caption";
import { followWordIndex } from "./cta";
import { findRecord, recentTitles, upsertRecord, type VideoRecord } from "./history";
import { measureLoudness } from "./loudness";
import { renderReel } from "./render";
import { writeScript } from "./script";
import { buildTimeline, coverFrame } from "./timeline";
import { type Narration, narrate } from "./voice/index";

export type ProduceInput = {
  idea: string;
  brand: BrandProfile | null;
  /** id video lama yang formatnya mau ditiru (lihat `npm run list`). */
  refId: string | null;
  /** Paksa tema tertentu; null = Claude yang memilih (atau ikut video referensi). */
  theme: ThemeId | null;
  /** null = ikut reels.config.json */
  research: boolean | null;
  voice: boolean | null;
  /** null = ikut reels.config.json (video.engine). */
  engine: VideoRecord["engine"] | null;
  source: VideoRecord["source"];
};

const CONFIDENCE_RANK = { low: 0, medium: 1, high: 2 } as const;
const MUSIC_EXTENSIONS: Record<string, true> = { ".mp3": true, ".m4a": true, ".aac": true, ".wav": true, ".ogg": true };
/** Kenyaringan khas narasi TTS; acuan level musik kalau video tanpa voiceover. */
const REFERENCE_VOICE_LUFS = -17;
/** Alasan review soal narasi; diganti setiap narasinya dibuat ulang (revoice). */
const VOICE_FALLBACK_REASON = "narasi memakai suara cadangan Edge";
const VOICE_FAILED_REASON = "voiceover gagal dibuat, video tanpa suara narasi";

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
 * Naskah video lama yang bisa dijadikan contoh format (`--ref`): null kalau script.json tidak ada atau dibuat
 * dengan format lama (tipe scene yang sudah tidak dikenal).
 */
export function findReferenceScript(id: string): VideoScript | null {
  const parsed = VideoScriptSchema.safeParse(readJsonFile<unknown>(path.join(videoDir(id), "script.json"), null));
  return parsed.success ? parsed.data : null;
}

/** Ide -> naskah (Claude) -> narasi (TTS) -> render (Remotion) -> output/<id>/ + riwayat. */
export async function produceVideo(input: ProduceInput, config: AppConfig = loadConfig()): Promise<VideoRecord> {
  const createdAt = new Date();
  const id = videoId(createdAt, input.brand ? `${input.brand.name} ${input.idea}` : input.idea);
  const dir = videoDir(id);
  const publicDir = path.join(dir, "public");
  log.step(`Video ${id}`);

  const research = input.research ?? config.llm.research;
  const reference = input.refId ? findReferenceScript(findRecord(input.refId).id) : null;
  if (input.refId && !reference) {
    throw new Error(`Video "${input.refId}" tidak bisa jadi referensi: script.json tidak ada atau dibuat dengan format lama.`);
  }

  const written = await writeScript({
    config,
    idea: input.idea,
    brand: input.brand,
    reference,
    avoidTitles: recentTitles(),
    research,
  });
  const script: VideoScript = { ...written.value, theme: input.theme ?? reference?.theme ?? written.value.theme };
  // Folder baru dibuat setelah naskah jadi, supaya kegagalan Claude (limit, timeout) tidak meninggalkan folder kosong.
  fs.mkdirSync(publicDir, { recursive: true });
  writeJsonFile(path.join(dir, "script.json"), script);
  log.ok(`Naskah: "${script.title}" (${script.scenes.length} scene, confidence ${script.confidence})`);

  const brandSlug = input.brand ? saveBrand(input.brand) : null;
  const { musicSrc, brandStyle } = stageAssets(publicDir, config, input.brand);

  let voices: Array<SceneTiming["voice"]> = [];
  // Terisi kalau narasi tidak sesuai pilihan user: video ditahan untuk review, tidak diposting otomatis.
  let voiceIssue: string | null = null;
  if (input.voice ?? config.voice.enabled) {
    try {
      const narration = await narrate(
        script.scenes.map((scene) => scene.voiceover),
        publicDir,
        config,
        script.scenes.map((scene) => scene.keywords),
      );
      voices = narration.voices;
      if (narration.fallbackReason) voiceIssue = `${VOICE_FALLBACK_REASON}: ${narration.fallbackReason}`;
    } catch (error) {
      voiceIssue = VOICE_FAILED_REASON;
      log.warn(`${(error as Error).message} — lanjut render tanpa voiceover`);
    }
  }

  const { timings, followCardFrom } = buildTimeline(script.scenes, voices, followWordIndex(script, config));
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
  if ((input.engine ?? config.video.engine) === "agent") {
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
  fs.writeFileSync(path.join(dir, "caption.txt"), buildCaption(script, config, input.brand), "utf8");

  const reasons = reviewReasons(script, durationSec, voiceIssue, config);
  if (engineNote) reasons.push(`${TEMPLATE_FALLBACK_REASON}; buat animasinya nanti: npm run rerender -- ${id} --engine agent`);
  const record: VideoRecord = {
    id,
    title: script.title,
    topic: script.topic,
    idea: input.idea,
    kind: input.brand ? "brand" : "organic",
    brand: brandSlug,
    source: input.source,
    createdAt: createdAt.toISOString(),
    status: reasons.length > 0 ? "needs_review" : "rendered",
    theme: script.theme,
    confidence: script.confidence,
    durationSec: Number(durationSec.toFixed(2)),
    thumbOffsetMs: Math.round((cover / REEL_FPS) * 1000),
    llm: { provider: written.provider, durationMs: written.durationMs, attempts: written.attempts },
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

/**
 * Render ulang video yang sudah ada dari output/<id>/ (props.json + aset), mis. setelah Visual.tsx atau props diedit.
 * Engine default: agent kalau visual/Visual.tsx ada, selain itu template. Kalau engine agent diminta tapi Visual.tsx
 * belum ada (mis. dulu jatuh ke template karena kuota Claude habis), animasinya dibuat dulu untuk naskah dan narasi
 * yang sama. caption.txt tidak diubah.
 */
export async function rerenderVideo(
  id: string,
  engine: VideoRecord["engine"] | null,
  config: AppConfig = loadConfig(),
): Promise<VideoRecord> {
  const record = findRecord(id);
  const dir = videoDir(record.id);
  const props = loadProps(dir);
  const hasVisual = fs.existsSync(path.join(dir, "visual", "Visual.tsx"));
  const useAgent = (engine ?? (hasVisual ? "agent" : "template")) === "agent";
  if (useAgent && !hasVisual) await createAgentVisual({ id: record.id, dir, props, config });
  const { durationSec, sizeBytes } = await renderReel(
    {
      entryPoint: useAgent ? agentEntry(dir) : paths.remotionEntry,
      props,
      publicDir: path.join(dir, "public"),
      webgl: useAgent,
    },
    {
      videoFile: path.join(dir, "video.mp4"),
      coverFile: path.join(dir, "cover.jpg"),
      coverFrame: Math.round((record.thumbOffsetMs / 1000) * REEL_FPS),
      crf: config.video.crf,
    },
  );
  // Animasi 3D menggantikan tampilan template cadangan, jadi alasan review itu tidak berlaku lagi.
  const remainingReasons = useAgent
    ? record.reviewReasons.filter((reason) => !reason.startsWith(TEMPLATE_FALLBACK_REASON))
    : record.reviewReasons;
  const updated: VideoRecord = {
    ...record,
    durationSec: Number(durationSec.toFixed(2)),
    engine: useAgent ? "agent" : "template",
    engineNote: null,
    reviewReasons: remainingReasons,
    status: remainingReasons.length > 0 ? "needs_review" : "rendered",
  };
  upsertRecord(updated);
  log.ok(`Render ulang selesai: ${path.join(dir, "video.mp4")} (${durationSec.toFixed(1)} detik, ${(sizeBytes / 1_048_576).toFixed(1)} MB)`);
  return updated;
}

/**
 * Bacakan ulang narasi video yang sudah jadi dengan suara yang sekarang dipilih di config, lalu render ulang.
 * Naskah, animasi, dan caption.txt tetap; animasi 3D ikut timing baru karena semua gerakannya terikat ke kata.
 */
export async function revoiceVideo(id: string, config: AppConfig = loadConfig()): Promise<VideoRecord> {
  const record = findRecord(id);
  const dir = videoDir(record.id);
  const publicDir = path.join(dir, "public");
  const props = loadProps(dir);
  const { script } = props;

  // Rekam di folder sementara dulu: kalau suaranya gagal dibuat, narasi lama tetap utuh.
  const staging = path.join(dir, ".revoice");
  fs.rmSync(staging, { recursive: true, force: true });
  let narration: Narration;
  try {
    narration = await narrate(
      script.scenes.map((scene) => scene.voiceover),
      staging,
      config,
      script.scenes.map((scene) => scene.keywords),
    );
    fs.rmSync(path.join(publicDir, "voice"), { recursive: true, force: true });
    fs.renameSync(path.join(staging, "voice"), path.join(publicDir, "voice"));
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }

  const { timings, followCardFrom } = buildTimeline(script.scenes, narration.voices, followWordIndex(script, config));
  const music = await musicBed(publicDir, props.music?.src ?? null, narration.voices[0]?.src ?? null, config);
  writeJsonFile(path.join(dir, "props.json"), { ...props, timings, followCardFrom, music } satisfies ReelProps);
  if (fs.existsSync(visualDir(dir))) writeAgentTimeline(dir, buildBeats(script, timings));

  const reviewReasons = [
    ...record.reviewReasons.filter((reason) => !reason.startsWith(VOICE_FALLBACK_REASON) && reason !== VOICE_FAILED_REASON),
    ...(narration.fallbackReason ? [`${VOICE_FALLBACK_REASON}: ${narration.fallbackReason}`] : []),
  ];
  upsertRecord({ ...record, voice: true, reviewReasons, thumbOffsetMs: Math.round((coverFrame(timings) / REEL_FPS) * 1000) });
  log.ok(`Narasi baru: ${narration.label}`);
  return rerenderVideo(record.id, null, config);
}

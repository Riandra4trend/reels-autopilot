import { z } from "zod";
import type { AppConfig } from "../core/config";
import { findWordFrame } from "../shared/beats";
import { type Scene, type VideoScript, VideoScriptSchema } from "../shared/script-schema";
import type { BrandProfile } from "./brands";
import { normalizeHashtags } from "./caption";
import { closingLine, ctaLine, withoutFollowCta } from "./cta";
import type { Inspiration } from "./inspiration";
import { brainstormPrompt, brandAnglesPrompt, type ScriptRevision, scriptPrompt, targetWords, WORDS_PER_SECOND, WRITER_SYSTEM } from "./prompts";
import { generateStructured, type StructuredResult } from "./structured";

const countWords = (text: string) => text.split(/\s+/).filter(Boolean).length;

/** Batas toleransi jumlah kata narasi terhadap target (durasi video ikut jumlah kata). */
const MIN_WORDS_RATIO = 0.72;
const MAX_WORDS_RATIO = 1.3;
const MAX_HOOK_WORDS = 22;
const MIN_CHAPTERS = 3;

/** Aturan struktur yang tidak bisa diekspresikan di JSON Schema; naskah yang melanggar tidak bisa dijadikan video. */
export function scriptStructureProblems(script: VideoScript, expectBrand: boolean, config: AppConfig): string[] {
  const problems: string[] = [];
  const types = script.scenes.map((scene) => scene.type);
  if (types[0] !== "hook") problems.push('scenes[0] harus bertipe "hook"');
  if (types.at(-1) !== "cta") problems.push('scene terakhir harus bertipe "cta"');
  if (types.slice(1, -1).includes("hook") || types.slice(0, -1).includes("cta")) {
    problems.push('"hook" hanya di scene pertama dan "cta" hanya di scene terakhir');
  }
  if (script.scenes.length - 2 < MIN_CHAPTERS) {
    problems.push(`butuh minimal ${MIN_CHAPTERS} babak (masalah → solusi) di antara hook dan cta`);
  }
  const brandScenes = types.filter((type) => type === "brand").length;
  if (expectBrand && brandScenes !== 1) problems.push('video brand wajib punya TEPAT satu scene "brand"');
  if (!expectBrand && brandScenes > 0) problems.push('video non-brand tidak boleh punya scene "brand"');
  script.scenes.forEach((scene, index) => {
    if (scene.type === "number" && /\d/.test(`${scene.prefix ?? ""}${scene.suffix ?? ""}`)) {
      problems.push(`scene ${index} (number): prefix/suffix tidak boleh berisi angka; taruh rentang di label`);
    }
  });
  const last = script.scenes.at(-1);
  if (last?.type === "cta" && countWords(closingLine(last.voiceover, config)) < 3) {
    problems.push('voiceover scene "cta" harus berisi kalimat penutup (mis. "Selamat, kamu udah bikin …"), tanpa ajakan follow');
  }
  return problems;
}

/** Panjang narasi (total kata & hook); `scene` = indeks scene yang bermasalah, null = seluruh naskah. */
function lengthIssues(script: VideoScript, config: AppConfig): ScriptIssue[] {
  const issues: ScriptIssue[] = [];
  const words = script.scenes.reduce((sum, scene) => sum + countWords(scene.voiceover), 0);
  const target = targetWords(config);
  if (words < target * MIN_WORDS_RATIO || words > target * MAX_WORDS_RATIO) {
    issues.push({ scene: null, message: `total kata voiceover ${words}; targetkan sekitar ${target} kata` });
  }
  const hookWords = countWords(script.scenes[0]?.voiceover ?? "");
  if (hookWords > MAX_HOOK_WORDS) {
    issues.push({ scene: 0, message: `voiceover hook ${hookWords} kata; cukup SATU kalimat 10-18 kata` });
  }
  return issues;
}

export function scriptLengthProblems(script: VideoScript, config: AppConfig): string[] {
  return lengthIssues(script, config).map((issue) => issue.message);
}

/** Semua aturan untuk naskah buatan Claude (dipakai untuk minta perbaikan). */
export function scriptProblems(script: VideoScript, expectBrand: boolean, config: AppConfig): string[] {
  return [...scriptStructureProblems(script, expectBrand, config), ...scriptLengthProblems(script, config)];
}

/** Satu temuan pemeriksaan naskah; `scene` = indeks di `script.scenes`, null = seluruh naskah. */
export type ScriptIssue = { scene: number | null; message: string };
export type ScriptCheck = { errors: ScriptIssue[]; warnings: ScriptIssue[] };

function sceneLabel(index: number, count: number): string {
  if (index === 0) return "Pembuka";
  if (index === count - 1) return "Penutup";
  return `Babak ${index}`;
}

/**
 * Pemeriksaan naskah yang diedit user. Error = struktur rusak (video tidak bisa dibuat);
 * peringatan = panjang narasi, kata kunci/efek suara yang tidak diucapkan (dibuang saat video dibuat),
 * dan ajakan follow yang ikut diketik di penutup (diganti ajakan dari config).
 */
export function checkScript(script: VideoScript, expectBrand: boolean, config: AppConfig): ScriptCheck {
  const errors = scriptStructureProblems(script, expectBrand, config).map((message) => ({ scene: null, message }));
  const warnings = lengthIssues(script, config);
  const count = script.scenes.length;
  script.scenes.forEach((scene, index) => {
    const label = sceneLabel(index, count);
    for (const keyword of scene.keywords) {
      if (!isSpoken(scene.voiceover, keyword.trim())) {
        warnings.push({ scene: index, message: `${label}: kata kunci "${keyword}" tidak diucapkan di narasi, jadi tidak disorot.` });
      }
    }
    for (const cue of scene.sfx) {
      if (!isSpoken(scene.voiceover, cue.word)) {
        warnings.push({
          scene: index,
          message: `${label}: efek suara "${cue.sound}" di kata "${cue.word}" tidak diucapkan di narasi, jadi tidak dipakai.`,
        });
      }
    }
  });
  const last = script.scenes.at(-1);
  if (last?.type === "cta" && countWords(closingLine(last.voiceover, config)) < countWords(last.voiceover)) {
    warnings.push({ scene: count - 1, message: "Penutup: ajakan follow diganti otomatis dengan ajakan dari Pengaturan." });
  }
  return { errors, warnings };
}

export type ScriptStats = { words: number; targetWords: number; estSeconds: number };

/** Jumlah kata naskah (tanpa ajakan follow) dan perkiraan durasi video setelah ajakan follow ditambahkan. */
export function scriptStats(script: VideoScript, config: AppConfig): ScriptStats {
  const words = script.scenes.reduce((sum, scene) => sum + countWords(scene.voiceover), 0);
  return {
    words,
    targetWords: targetWords(config),
    estSeconds: Math.round((words + countWords(ctaLine(config, true))) / WORDS_PER_SECOND),
  };
}

/** Apakah kata/frasa ini benar-benar diucapkan di voiceover (aturan pencocokan sama dengan renderer). */
function isSpoken(voiceover: string, phrase: string): boolean {
  const words = voiceover
    .split(/\s+/)
    .filter(Boolean)
    .map((text, index) => ({ text, frame: index, endFrame: index + 1 }));
  return findWordFrame({ from: 0, durationInFrames: Math.max(1, words.length), voiceover: "", words }, phrase) !== null;
}

function normalizeScene(scene: Scene): Scene {
  return {
    ...scene,
    kicker: scene.kicker.trim().toLocaleUpperCase(),
    title: scene.title.trim(),
    // undefined tidak ikut tertulis ke JSON, jadi istilah kosong hilang dari naskah.
    term: scene.term?.trim() || undefined,
    keywords: [...new Set(scene.keywords.map((keyword) => keyword.trim()))].filter((keyword) =>
      isSpoken(scene.voiceover, keyword),
    ),
    sfx: scene.sfx.filter((cue) => isSpoken(scene.voiceover, cue.word)),
  };
}

/**
 * Rapikan output model: hashtag, kicker kapital, dan kata kunci/efek suara yang tidak ada di voiceover dibuang
 * (tidak bisa disinkronkan dengan ucapan).
 */
export function normalizeScript(script: VideoScript): VideoScript {
  return { ...script, hashtags: normalizeHashtags(script.hashtags), scenes: script.scenes.map(normalizeScene) };
}

export type WriteScriptInput = {
  config: AppConfig;
  idea: string;
  brand: BrandProfile | null;
  reference: VideoScript | null;
  inspiration: Inspiration | null;
  avoidTitles: string[];
  research: boolean;
  /** Naskah yang direvisi + arahan user; null = tulis naskah baru. */
  revision: ScriptRevision | null;
};

export async function writeScript(input: WriteScriptInput): Promise<StructuredResult<VideoScript>> {
  const result = await generateStructured(
    {
      label: input.revision ? "revisi naskah" : "naskah video",
      system: WRITER_SYSTEM,
      prompt: scriptPrompt(input),
      schema: VideoScriptSchema,
      research: input.research,
      check: (script) => scriptProblems(normalizeScript(script), input.brand !== null, input.config),
    },
    input.config,
  );
  // Ajakan follow baru ditempel saat video dibuat (applyStandardCta), jadi naskah hanya menyimpan kalimat penutup.
  return { ...result, value: withoutFollowCta(normalizeScript(result.value), input.config) };
}

const IdeasSchema = z.object({
  ideas: z
    .array(
      z.object({
        title: z.string().min(3).max(90).describe('Mis. "Bikin kamar mandi dari nol".'),
        hook: z.string().min(3).max(160).describe('Kalimat pembuka lengkap: "Kalau kamu …, kamu udah punya …".'),
        angle: z.string().min(3).max(400).describe("Rantai 5–7 langkah masalah → solusi, beberapa kata per langkah."),
        pillar: z.string().max(80),
        familiarity: z.number().int().min(1).max(10).describe("Seberapa akrab bendanya bagi penonton."),
        surprise: z.number().int().min(1).max(10).describe("Seberapa tidak terduga alasan di balik tiap bagiannya."),
        verifiable: z.boolean(),
      }),
    )
    .min(3)
    .max(20),
});
export type VideoIdea = z.infer<typeof IdeasSchema>["ideas"][number];

export async function brainstormIdeas(config: AppConfig, avoidTitles: string[]): Promise<VideoIdea[]> {
  const result = await generateStructured(
    {
      label: "brainstorm ide",
      system: WRITER_SYSTEM,
      prompt: brainstormPrompt(config, config.autopilot.brainstormCount, avoidTitles),
      schema: IdeasSchema,
    },
    config,
  );
  return result.value.ideas;
}

/** Ide terbaik: yang bisa diverifikasi, skor akrab + kejutan tertinggi. */
export function pickBestIdea(ideas: VideoIdea[]): VideoIdea {
  const ranked = [...ideas].sort(
    (a, b) => Number(b.verifiable) - Number(a.verifiable) || b.familiarity + b.surprise - (a.familiarity + a.surprise),
  );
  return ranked[0];
}

const AnglesSchema = z.object({
  angles: z
    .array(
      z.object({
        title: z.string().min(3).max(90),
        hook: z.string().min(3).max(160).describe('Kalimat pembuka lengkap: "Kalau kamu …, kamu udah punya …".'),
        payoff: z.string().min(3).max(400).describe("Rantai 5–7 langkah masalah → solusi, beberapa kata per langkah."),
        brandTieIn: z.string().min(3).max(300).describe("Masalah babak mana yang diselesaikan produk brand, dan bagaimana."),
      }),
    )
    .min(3)
    .max(6),
});
export type BrandAngle = z.infer<typeof AnglesSchema>["angles"][number];

export async function proposeBrandAngles(config: AppConfig, brand: BrandProfile, hint: string): Promise<BrandAngle[]> {
  const result = await generateStructured(
    {
      label: "ide konten brand",
      system: WRITER_SYSTEM,
      prompt: brandAnglesPrompt(config, brand, hint),
      schema: AnglesSchema,
    },
    config,
  );
  return result.value.angles;
}

/** Angle terpilih -> teks ide untuk penulisan naskah. */
export function brandAngleToIdea(angle: BrandAngle): string {
  return `${angle.title}\nHook: ${angle.hook}\nAlur: ${angle.payoff}\nPeran brand: ${angle.brandTieIn}`;
}

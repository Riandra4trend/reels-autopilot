import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import type { AppConfig } from "../core/config";
import { readJsonFile, writeJsonFile } from "../core/files";
import { log } from "../core/log";
import { paths } from "../core/paths";
import { draftDir, loadDraft, type ScriptDraft, saveDraft } from "./drafts";
import { type GeminiChoice, type VoiceChoice, VoiceChoiceSchema } from "./voice/choice";
import { recordNarration } from "./voice/index";
import { type Synthesizer, synthesize } from "./voice/synthesize";
import { emphasize, narrationFingerprint, narrationText } from "./voice/text";

/**
 * Tahap Suara: setiap naskah bisa punya beberapa take narasi (suara + gaya bicara berbeda) yang bisa dibandingkan,
 * satu dipilih (`ScriptDraft.chosenTake`) dan dipakai apa adanya saat video dibuat. Take menyimpan sidik naskah yang
 * dibacakan; kalau naskahnya diedit sesudah itu, take-nya basi dan tidak bisa dipakai.
 */

const WordSchema = z.object({ text: z.string(), startMs: z.number(), endMs: z.number() });
const SceneVoiceSchema = z.object({ src: z.string(), startMs: z.number(), endMs: z.number(), words: z.array(WordSchema) });

export const TakeSchema = z.object({
  number: z.number().int().positive(),
  createdAt: z.string(),
  voice: VoiceChoiceSchema,
  label: z.string(),
  fingerprint: z.string(),
  durationMs: z.number().positive(),
  voices: z.array(SceneVoiceSchema),
  fallbackReason: z.string().nullable(),
  slogan: z.enum(["tetap", "baru"]).nullable(),
});
export type Take = z.infer<typeof TakeSchema>;

/** Nama file narasi di folder take; sama dengan file di public/voice video yang dibuat dari take ini. */
export const NARRATION_FILE = "narration.wav";
export const NARRATION_SRC = `voice/${NARRATION_FILE}`;
/** Take lama (yang tidak dipilih) dihapus kalau lebih dari ini; tiap take ±10 MB. */
const MAX_TAKES = 8;
/** Cuplikan gaya paling banyak sekali jalan. */
export const MAX_PREVIEW_STYLES = 6;

const takesDir = (draftId: string, dir: string) => path.join(draftDir(draftId, dir), "takes");
const takeDir = (draftId: string, number: number, dir: string) => path.join(takesDir(draftId, dir), `take-${number}`);
export const takeAudioFile = (draftId: string, number: number, dir: string = paths.drafts) =>
  path.join(takeDir(draftId, number, dir), NARRATION_FILE);

/** Take naskah ini, terbaru dulu; folder yang rusak atau setengah jadi dilewati. */
export function listTakes(draftId: string, dir: string = paths.drafts): Take[] {
  const root = takesDir(draftId, dir);
  if (!fs.existsSync(root)) return [];
  const takes: Take[] = [];
  for (const name of fs.readdirSync(root)) {
    if (!/^take-\d+$/.test(name)) continue;
    const parsed = TakeSchema.safeParse(readJsonFile<unknown>(path.join(root, name, "take.json"), null));
    if (parsed.success && fs.existsSync(path.join(root, name, NARRATION_FILE))) takes.push(parsed.data);
  }
  return takes.sort((a, b) => b.number - a.number);
}

export function loadTake(draftId: string, number: number, dir: string = paths.drafts): Take {
  const take = listTakes(draftId, dir).find((item) => item.number === number);
  if (!take) throw new Error(`Take ${number} tidak ada di naskah "${draftId}".`);
  return take;
}

export const draftFingerprint = (draft: ScriptDraft, config: AppConfig) =>
  narrationFingerprint(narrationText(draft.script, config));

/** Take masih cocok dengan naskah (dan ajakan follow) yang sekarang. */
export const isTakeCurrent = (take: Take, draft: ScriptDraft, config: AppConfig) => take.fingerprint === draftFingerprint(draft, config);

/** Take terpilih yang masih cocok dengan naskahnya; null kalau belum dipilih, hilang, atau basi. */
export function readyTake(draft: ScriptDraft, config: AppConfig, dir: string = paths.drafts): Take | null {
  if (draft.chosenTake === null) return null;
  const take = listTakes(draft.id, dir).find((item) => item.number === draft.chosenTake);
  return take && isTakeCurrent(take, draft, config) ? take : null;
}

/** Hapus take lama melebihi MAX_TAKES, kecuali yang sedang dipilih. */
function pruneTakes(draft: ScriptDraft, dir: string): void {
  const removable = listTakes(draft.id, dir).filter((take) => take.number !== draft.chosenTake);
  const keep = MAX_TAKES - (draft.chosenTake === null ? 0 : 1);
  for (const take of removable.slice(keep)) {
    fs.rmSync(takeDir(draft.id, take.number, dir), { recursive: true, force: true });
  }
}

/**
 * Rekam take narasi baru untuk naskah ini. `fallback` = boleh jatuh ke Edge kalau provider gagal (hanya untuk
 * pembuatan otomatis; di tahap Suara pilihan suaranya harus dihormati). Take baru tidak otomatis dipilih.
 */
export async function recordTake(
  draft: ScriptDraft,
  choice: VoiceChoice,
  options: { fallback: boolean },
  config: AppConfig,
  dir: string = paths.drafts,
  synth: Synthesizer = synthesize,
): Promise<Take> {
  const text = narrationText(draft.script, config);
  const root = takesDir(draft.id, dir);
  const work = path.join(root, `.rekam-${process.pid}`);
  fs.rmSync(work, { recursive: true, force: true });
  fs.mkdirSync(work, { recursive: true });
  try {
    const narration = await recordNarration(
      { text, choice, fallback: options.fallback, outFile: path.join(work, NARRATION_FILE), src: NARRATION_SRC, config },
      synth,
    );
    const number = Math.max(0, ...listTakes(draft.id, dir).map((take) => take.number)) + 1;
    const take = TakeSchema.parse({
      number,
      createdAt: new Date().toISOString(),
      voice: narration.choice,
      label: narration.label,
      fingerprint: narrationFingerprint(text),
      durationMs: narration.durationMs,
      voices: narration.voices,
      fallbackReason: narration.fallbackReason,
      slogan: narration.slogan,
    });
    writeJsonFile(path.join(work, "take.json"), take);
    fs.renameSync(work, takeDir(draft.id, number, dir));
    pruneTakes(loadDraft(draft.id, dir), dir);
    log.ok(`Take ${number} siap: ${take.label}, ${(take.durationMs / 1000).toFixed(1)} detik.`);
    return take;
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

/** Pilih take untuk dipakai video (null = batal pilih). Take yang basi ditolak. */
export function chooseTake(draftId: string, number: number | null, config: AppConfig, dir: string = paths.drafts): ScriptDraft {
  const draft = loadDraft(draftId, dir);
  if (number !== null && !isTakeCurrent(loadTake(draftId, number, dir), draft, config)) {
    throw new Error(`Take ${number} direkam sebelum naskahnya diubah. Rekam take baru dulu.`);
  }
  const updated: ScriptDraft = { ...draft, chosenTake: number, updatedAt: new Date().toISOString() };
  saveDraft(updated, dir);
  return updated;
}

export function deleteTake(draftId: string, number: number, dir: string = paths.drafts): ScriptDraft {
  loadTake(draftId, number, dir);
  fs.rmSync(takeDir(draftId, number, dir), { recursive: true, force: true });
  const draft = loadDraft(draftId, dir);
  if (draft.chosenTake !== number) return draft;
  const updated: ScriptDraft = { ...draft, chosenTake: null, updatedAt: new Date().toISOString() };
  saveDraft(updated, dir);
  return updated;
}

// ---------- cuplikan gaya bicara ----------

export const PreviewSetSchema = z.object({
  createdAt: z.string(),
  text: z.string(),
  items: z.array(
    z.object({
      index: z.number().int().positive(),
      voice: VoiceChoiceSchema,
      /** Nama file di folder cuplikan; null kalau gagal. */
      file: z.string().nullable(),
      error: z.string().nullable(),
    }),
  ),
});
export type PreviewSet = z.infer<typeof PreviewSetSchema>;

const previewsDir = (draftId: string, dir: string) => path.join(draftDir(draftId, dir), "previews");
export const previewAudioFile = (draftId: string, file: string, dir: string = paths.drafts) => path.join(previewsDir(draftId, dir), file);

export function loadPreviews(draftId: string, dir: string = paths.drafts): PreviewSet | null {
  const parsed = PreviewSetSchema.safeParse(readJsonFile<unknown>(path.join(previewsDir(draftId, dir), "previews.json"), null));
  return parsed.success ? parsed.data : null;
}

/** Teks cuplikan: pembuka + babak pertama, cukup untuk mendengar intonasi tanpa merekam narasi lengkap. */
export function previewText(draft: ScriptDraft, config: AppConfig): { text: string; keywords: string[] } {
  const narration = narrationText(draft.script, config);
  return {
    text: narration.scenes.slice(0, 2).filter(Boolean).join(" "),
    keywords: narration.keywords.slice(0, 2).flat(),
  };
}

/**
 * Bacakan cuplikan naskah dengan beberapa gaya bicara Gemini (suara sama) supaya bisa dibandingkan berdampingan.
 * Cuplikan sebelumnya diganti. Gaya yang gagal dicatat per item; kalau semuanya gagal, error.
 */
export async function recordPreviews(
  draft: ScriptDraft,
  choice: GeminiChoice,
  styles: string[],
  config: AppConfig,
  dir: string = paths.drafts,
  synth: Synthesizer = synthesize,
): Promise<PreviewSet> {
  const unique = [...new Set(styles.map((style) => style.trim()))].slice(0, MAX_PREVIEW_STYLES);
  if (unique.length === 0) throw new Error("Pilih minimal satu gaya bicara untuk cuplikan.");
  const sample = previewText(draft, config);
  if (!sample.text) throw new Error("Naskah belum punya narasi untuk dicuplik.");
  const spoken = choice.emphasis ? emphasize(sample.text, sample.keywords) : sample.text;
  const target = previewsDir(draft.id, dir);
  const work = `${target}.rekam-${process.pid}`;
  fs.rmSync(work, { recursive: true, force: true });
  fs.mkdirSync(work, { recursive: true });
  try {
    const items: PreviewSet["items"] = [];
    for (const [offset, style] of unique.entries()) {
      const index = offset + 1;
      const voice: GeminiChoice = { ...choice, style };
      log.step(`Cuplikan ${index}/${unique.length}: "${style || "tanpa arahan gaya"}"`);
      try {
        const synthesis = await synth(voice, spoken, path.join(work, `tmp-${index}`), config);
        const file = `${index}${path.extname(synthesis.file).toLowerCase()}`;
        fs.renameSync(path.join(work, `tmp-${index}`, synthesis.file), path.join(work, file));
        items.push({ index, voice, file, error: null });
      } catch (error) {
        log.warn(`Cuplikan ${index} gagal: ${(error as Error).message}`);
        items.push({ index, voice, file: null, error: (error as Error).message });
      } finally {
        fs.rmSync(path.join(work, `tmp-${index}`), { recursive: true, force: true });
      }
    }
    const set = PreviewSetSchema.parse({ createdAt: new Date().toISOString(), text: sample.text, items });
    writeJsonFile(path.join(work, "previews.json"), set);
    fs.rmSync(target, { recursive: true, force: true });
    fs.renameSync(work, target);
    if (items.every((item) => item.error)) throw new Error("Semua cuplikan gagal dibuat.");
    log.ok(`${items.filter((item) => !item.error).length} cuplikan siap dibandingkan di tahap Suara.`);
    return set;
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

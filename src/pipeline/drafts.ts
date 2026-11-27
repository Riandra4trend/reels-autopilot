import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { readJsonFile, writeJsonFile } from "../core/files";
import { paths } from "../core/paths";
import { VideoScriptSchema } from "../shared/script-schema";

/**
 * Naskah (tahap 1): hasil tulisan Claude yang disimpan dulu supaya bisa diedit sebelum dijadikan video.
 * `id` = id video nantinya; voiceover scene "cta" hanya kalimat penutup, ajakan follow ditempel saat video dibuat.
 * Rekaman tahap 2 (take narasi, cuplikan gaya) disimpan di folder data/drafts/<id>/.
 */
export const ScriptDraftSchema = z.object({
  id: z.string().min(1),
  idea: z.string(),
  /** Slug brand (brands/<slug>.json). */
  brand: z.string().nullable(),
  /** Video referensi format, hanya informasi. */
  refId: z.string().nullable(),
  research: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
  llm: z.object({ provider: z.string(), durationMs: z.number(), attempts: z.number() }),
  script: VideoScriptSchema,
  /** Take narasi (tahap Suara) yang dipakai saat video dibuat; null = belum dipilih. */
  chosenTake: z.number().int().positive().nullable().default(null),
});
export type ScriptDraft = z.infer<typeof ScriptDraftSchema>;

/** Id dipakai sebagai nama file: tolak apa pun selain huruf/angka/strip (cegah path traversal). */
const DRAFT_ID = /^[A-Za-z0-9][A-Za-z0-9-]*$/;

function draftFile(id: string, dir: string): string | null {
  return DRAFT_ID.test(id) ? path.join(dir, `${id}.json`) : null;
}

/** Folder kerja naskah (take narasi, cuplikan): data/drafts/<id>/. */
export function draftDir(id: string, dir: string = paths.drafts): string {
  if (!DRAFT_ID.test(id)) throw new Error(`Id naskah tidak valid: "${id}"`);
  return path.join(dir, id);
}

const notFound = (id: string) => new Error(`Naskah "${id}" tidak ditemukan.`);

/** `dir` hanya diganti di test; default data/drafts. */
export function loadDraft(id: string, dir: string = paths.drafts): ScriptDraft {
  const file = draftFile(id, dir);
  if (!file || !fs.existsSync(file)) throw notFound(id);
  const parsed = ScriptDraftSchema.safeParse(readJsonFile<unknown>(file, null));
  if (!parsed.success) throw new Error(`${file} tidak valid:\n${z.prettifyError(parsed.error)}`);
  return parsed.data;
}

/** Semua naskah, terbaru dulu; file yang rusak dilewati. */
export function listDrafts(dir: string = paths.drafts): ScriptDraft[] {
  if (!fs.existsSync(dir)) return [];
  const drafts: ScriptDraft[] = [];
  for (const file of fs.readdirSync(dir)) {
    if (!file.endsWith(".json")) continue;
    try {
      drafts.push(loadDraft(file.slice(0, -".json".length), dir));
    } catch {
      // File setengah jadi atau diedit manual sampai rusak: jangan bikin daftar gagal total.
    }
  }
  return drafts.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function saveDraft(draft: ScriptDraft, dir: string = paths.drafts): void {
  const file = draftFile(draft.id, dir);
  if (!file) throw new Error(`Id naskah tidak valid: "${draft.id}"`);
  writeJsonFile(file, ScriptDraftSchema.parse(draft));
}

/** Hapus naskah beserta rekaman tahap Suara-nya. */
export function deleteDraft(id: string, dir: string = paths.drafts): void {
  const file = draftFile(id, dir);
  if (!file || !fs.existsSync(file)) throw notFound(id);
  fs.rmSync(file);
  fs.rmSync(draftDir(id, dir), { recursive: true, force: true });
}

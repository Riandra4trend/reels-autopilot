import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { readJsonFile, writeJsonFile } from "../core/files";
import { paths } from "../core/paths";
import { VideoScriptSchema } from "../shared/script-schema";
import { InspirationSchema } from "./inspiration";

/** Riwayat naskah sebelum diganti (revisi AI atau mengembalikan naskah lama); terbaru dulu. */
export const MAX_REVISIONS = 10;

const RevisionSchema = z.object({
  /** Kapan naskah ini diganti. */
  at: z.string(),
  /** Arahan revisi AI yang menggantikan naskah ini; null = diganti karena naskah dari riwayat dikembalikan. */
  direction: z.string().nullable(),
  script: VideoScriptSchema,
});
export type ScriptRevisionEntry = z.infer<typeof RevisionSchema>;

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
  /** Video lama yang gaya/formatnya ditiru (`--ref`), hanya informasi. */
  refId: z.string().nullable(),
  /** Video referensi (Reel Instagram) yang isinya dijadikan bahan naskah, beserta transkrip & terjemahannya. */
  inspiration: InspirationSchema.nullable().default(null),
  research: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
  llm: z.object({ provider: z.string(), durationMs: z.number(), attempts: z.number() }),
  script: VideoScriptSchema,
  /** Take narasi (tahap Suara) yang dipakai saat video dibuat; null = belum dipilih. */
  chosenTake: z.number().int().positive().nullable().default(null),
  revisions: z.array(RevisionSchema).default([]),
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

/** Naskah baru menggantikan yang sekarang; naskah lama masuk riwayat revisi (terbaru dulu, maks MAX_REVISIONS). */
export function withRevisedScript(draft: ScriptDraft, script: ScriptDraft["script"], direction: string | null, at: string): ScriptDraft {
  const previous: ScriptRevisionEntry = { at, direction, script: draft.script };
  return { ...draft, script, updatedAt: at, revisions: [previous, ...draft.revisions].slice(0, MAX_REVISIONS) };
}

/** Kembalikan naskah riwayat nomor `index` (0 = terbaru); naskah yang sekarang ikut masuk riwayat, jadi bisa dibatalkan. */
export function restoreRevision(id: string, index: number, dir: string = paths.drafts): ScriptDraft {
  const draft = loadDraft(id, dir);
  const entry = draft.revisions[index];
  if (!entry) throw new Error(`Riwayat naskah nomor ${index + 1} tidak ada.`);
  const others = draft.revisions.filter((_, position) => position !== index);
  const restored = withRevisedScript({ ...draft, revisions: others }, entry.script, null, new Date().toISOString());
  saveDraft(restored, dir);
  return restored;
}

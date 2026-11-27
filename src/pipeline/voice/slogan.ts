import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import type { AppConfig } from "../../core/config";
import { readJsonFile, slugify, writeJsonFile } from "../../core/files";
import { log } from "../../core/log";
import { paths } from "../../core/paths";
import { ctaLine } from "../cta";
import { audioDurationMs } from "./audio";
import { STYLE_PRESETS } from "./catalog";
import { choiceLabel, type VoiceChoice, VoiceChoiceSchema, voiceKey } from "./choice";
import { buildNarration } from "./narration";
import { type Synthesizer, synthesize, tokenTimes } from "./synthesize";
import { speakable } from "./text";

/**
 * Slogan tetap: ajakan follow ("Begitulah cara dunia bekerja! …") direkam beberapa kali, satu dipilih dan dikunci,
 * lalu rekaman yang sama persis dipasang di akhir setiap narasi dengan suara itu. Satu slogan terkunci per suara;
 * slogan hanya dipakai kalau teksnya masih sama dengan ajakan follow di Pengaturan.
 */
export const SloganClipSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  createdAt: z.string(),
  /** Suara + gaya saat direkam. */
  voice: VoiceChoiceSchema,
  /** Kalimat yang diucapkan (ajakan follow versi lisan). */
  text: z.string().min(1),
  /** Nama file di folder slogan. */
  file: z.string().regex(/^[a-z0-9-]+\.[a-z0-9]+$/),
  durationMs: z.number().positive(),
  /** Waktu tiap kata `text` (dipisah spasi), ms dari awal file. */
  words: z.array(z.object({ startMs: z.number(), endMs: z.number() })),
});
export type SloganClip = z.infer<typeof SloganClipSchema>;

const StoreSchema = z.object({
  /** Kunci = voiceKey suara. */
  locked: z.record(z.string(), SloganClipSchema).default({}),
  /** Kandidat dari rekaman terakhir; diganti setiap kali merekam kandidat baru. */
  candidates: z.array(SloganClipSchema).default([]),
});
export type SloganStore = z.infer<typeof StoreSchema>;

const storeFile = (dir: string) => path.join(dir, "slogan.json");

export function loadSloganStore(dir: string = paths.slogan): SloganStore {
  const parsed = StoreSchema.safeParse(readJsonFile<unknown>(storeFile(dir), {}));
  if (!parsed.success) throw new Error(`${storeFile(dir)} tidak valid:\n${z.prettifyError(parsed.error)}`);
  return parsed.data;
}

function saveStore(store: SloganStore, dir: string): SloganStore {
  const valid = StoreSchema.parse(store);
  writeJsonFile(storeFile(dir), valid);
  return valid;
}

export const sloganFile = (clip: SloganClip, dir: string = paths.slogan) => path.join(dir, clip.file);

/** Ajakan follow versi lisan yang sedang berlaku (teks yang direkam untuk slogan). */
export const sloganText = (config: AppConfig) => speakable(ctaLine(config, true), config.account.language);

/** Slogan terkunci untuk suara ini yang teksnya sama persis dengan `text`; null kalau tidak ada atau tidak cocok. */
export function lockedSlogan(choice: VoiceChoice, text: string, dir: string = paths.slogan): SloganClip | null {
  let store: SloganStore;
  try {
    store = loadSloganStore(dir);
  } catch (error) {
    log.warn(`Slogan tetap diabaikan: ${(error as Error).message}`);
    return null;
  }
  const clip = store.locked[voiceKey(choice)];
  const tokens = buildNarration([text]).tokens.length;
  if (!clip || clip.text !== text || clip.words.length !== tokens || !fs.existsSync(sloganFile(clip, dir))) return null;
  return clip;
}

/** Variasi yang direkam: Gemini dengan beberapa gaya (gaya sekarang dulu), ElevenLabs diulang, Edge selalu sama. */
export function sloganVariants(choice: VoiceChoice, count: number): VoiceChoice[] {
  if (choice.provider === "gemini") {
    return [...new Set([choice.style, ...STYLE_PRESETS.map((preset) => preset.style)])]
      .slice(0, count)
      .map((style) => ({ ...choice, style }));
  }
  if (choice.provider === "edge") return [choice];
  return Array.from({ length: count }, () => choice);
}

/** Rekam kandidat slogan dengan suara ini; kandidat lama diganti. Variasi yang gagal dilewati. */
export async function recordSloganCandidates(
  { choice, count, config, dir = paths.slogan }: { choice: VoiceChoice; count: number; config: AppConfig; dir?: string },
  synth: Synthesizer = synthesize,
): Promise<SloganClip[]> {
  const text = sloganText(config);
  if (!text) throw new Error("Ajakan follow masih kosong: isi dulu di Pengaturan → Akun.");
  const tokens = buildNarration([text]).tokens;
  const variants = sloganVariants(choice, count);
  const work = path.join(dir, `.rekam-${process.pid}`);
  // Unik per rekaman: id kandidat tidak pernah dipakai ulang (dashboard mengenali slogan terkunci lewat id).
  const batch = `${Date.now().toString(36)}${crypto.randomBytes(2).toString("hex")}`;
  const candidates: SloganClip[] = [];
  fs.rmSync(work, { recursive: true, force: true });
  fs.mkdirSync(work, { recursive: true });
  try {
    for (const [index, variant] of variants.entries()) {
      const style = variant.provider === "gemini" && variant.style ? ` · "${variant.style}"` : "";
      log.step(`Slogan ${index + 1}/${variants.length}: ${choiceLabel(variant)}${style}`);
      try {
        const synthesis = await synth(variant, text, path.join(work, String(index)), config);
        const audio = path.join(work, String(index), synthesis.file);
        const durationMs = await audioDurationMs(audio);
        const words = await tokenTimes(audio, synthesis.spans, tokens, durationMs, config.account.language);
        const id = `k${batch}-${index + 1}`;
        const file = `${id}${path.extname(synthesis.file).toLowerCase()}`;
        fs.renameSync(audio, path.join(dir, file));
        candidates.push({ id, createdAt: new Date().toISOString(), voice: variant, text, file, durationMs, words });
      } catch (error) {
        log.warn(`Slogan ${index + 1} gagal: ${(error as Error).message}`);
      }
    }
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
  if (candidates.length === 0) throw new Error("Tidak ada kandidat slogan yang berhasil direkam.");
  const store = loadSloganStore(dir);
  for (const old of store.candidates) fs.rmSync(sloganFile(old, dir), { force: true });
  saveStore({ ...store, candidates }, dir);
  log.ok(`${candidates.length} kandidat slogan siap didengarkan. Kunci yang paling enak di tahap Suara.`);
  return candidates;
}

/** Kunci kandidat jadi slogan tetap untuk suaranya (menggantikan slogan terkunci sebelumnya untuk suara itu). */
export function lockSlogan(candidateId: string, dir: string = paths.slogan): SloganStore {
  const store = loadSloganStore(dir);
  const candidate = store.candidates.find((clip) => clip.id === candidateId);
  if (!candidate) throw new Error(`Kandidat slogan "${candidateId}" tidak ada (mungkin sudah diganti rekaman baru).`);
  const key = voiceKey(candidate.voice);
  const file = `tetap-${slugify(key, 60)}-${candidate.id}${path.extname(candidate.file)}`;
  fs.copyFileSync(sloganFile(candidate, dir), path.join(dir, file));
  const previous = store.locked[key];
  const next = saveStore({ ...store, locked: { ...store.locked, [key]: { ...candidate, file } } }, dir);
  if (previous && previous.file !== file) fs.rmSync(sloganFile(previous, dir), { force: true });
  return next;
}

export function unlockSlogan(key: string, dir: string = paths.slogan): SloganStore {
  const store = loadSloganStore(dir);
  const clip = store.locked[key];
  if (!clip) throw new Error("Suara ini belum punya slogan terkunci.");
  const locked = { ...store.locked };
  delete locked[key];
  const next = saveStore({ ...store, locked }, dir);
  fs.rmSync(sloganFile(clip, dir), { force: true });
  return next;
}

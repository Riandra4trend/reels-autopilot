import fs from "node:fs";
import type { IncomingMessage } from "node:http";
import path from "node:path";
import { z } from "zod";
import { type AppConfig, loadConfig } from "../core/config";
import { paths } from "../core/paths";
import { loadDraft, type ScriptDraft } from "../pipeline/drafts";
import { checkScript } from "../pipeline/script";
import {
  chooseTake,
  deleteTake,
  isTakeCurrent,
  listTakes,
  loadPreviews,
  MAX_PREVIEW_STYLES,
  previewAudioFile,
  previewText,
  readyTake,
  type Take,
  takeAudioFile,
} from "../pipeline/takes";
import { listVoiceOptions, STYLE_PRESETS, type VoiceOption } from "../pipeline/voice/catalog";
import { choiceLabel, defaultVoiceChoice, saveDefaultVoice, type VoiceChoice, VoiceChoiceSchema, voiceKey } from "../pipeline/voice/choice";
import { loadSloganStore, lockSlogan, type SloganClip, type SloganStore, sloganText, unlockSlogan } from "../pipeline/voice/slogan";
import { type Context, HttpError, parseBody, type Route } from "./http";
import { activeJobForDraft, activeJobOfKind, startCliJob, uiEvents } from "./jobs";

/** Tahap 2 (Suara) di dashboard: daftar suara, take narasi per naskah, cuplikan gaya bicara, dan slogan tetap. */

/** Naskah di data/drafts; id tidak dikenal atau tidak valid -> 404. */
export function requireDraft(id: string): ScriptDraft {
  try {
    return loadDraft(id);
  } catch (error) {
    throw new HttpError(404, (error as Error).message);
  }
}

/** Naskah terkunci selama ada job yang sedang memprosesnya (rekam narasi, dijadikan video). */
export function requireDraftIdle(draft: ScriptDraft): void {
  const job = activeJobForDraft(draft.id);
  if (job) throw new HttpError(409, `Naskah ini sedang diproses: "${job.title}". Tunggu selesai atau batalkan dulu.`);
}

function requireScriptOk(draft: ScriptDraft, config: AppConfig): void {
  const { errors } = checkScript(draft.script, draft.brand !== null, config);
  if (errors.length > 0) {
    throw new HttpError(400, `Betulkan naskahnya dulu di tahap Naskah:\n${errors.map((issue) => `- ${issue.message}`).join("\n")}`);
  }
}

/** Layanan suara pilihan butuh API key; tanpa key prosesnya pasti gagal, jadi ditolak di depan. */
function requireVoiceKey(choice: VoiceChoice): void {
  if (choice.provider === "gemini" && !process.env.GEMINI_API_KEY) throw new HttpError(400, "GEMINI_API_KEY belum diisi di .env.");
  if (choice.provider === "elevenlabs" && !process.env.ELEVENLABS_API_KEY) {
    throw new HttpError(400, "ELEVENLABS_API_KEY belum diisi di .env.");
  }
}

export function draftNarrationSummary(draft: ScriptDraft, config: AppConfig) {
  return { takes: listTakes(draft.id).length, chosenTake: draft.chosenTake, ready: readyTake(draft, config) !== null };
}

/** Kenapa naskah belum bisa dibuat jadi video dengan narasi; null = take terpilih siap dipakai. */
export function readyTakeProblem(draft: ScriptDraft, config: AppConfig): string | null {
  if (draft.chosenTake === null) return "Pilih take narasi dulu di tahap Suara (atau matikan voiceover).";
  if (readyTake(draft, config)) return null;
  return `Take ${draft.chosenTake} yang dipilih sudah tidak cocok dengan naskah atau ajakan follow-nya. Rekam take baru di tahap Suara.`;
}

// ---------- daftar suara ----------

const VOICE_CACHE_MS = 10 * 60_000;
let voiceCache: { at: number; options: VoiceOption[]; problems: string[] } | null = null;

async function voicesView(refresh: boolean) {
  const config = loadConfig();
  if (refresh || !voiceCache || Date.now() - voiceCache.at > VOICE_CACHE_MS) {
    voiceCache = { at: Date.now(), ...(await listVoiceOptions(config)) };
  }
  let defaultChoice: VoiceChoice | null = null;
  try {
    defaultChoice = defaultVoiceChoice(config);
  } catch {
    // ElevenLabs tanpa voice: belum ada suara default.
  }
  const { gemini, edge, elevenlabs } = config.voice;
  return {
    defaultChoice,
    defaultLabel: defaultChoice ? choiceLabel(defaultChoice) : "Belum ada suara default",
    options: voiceCache.options,
    stylePresets: STYLE_PRESETS,
    templates: {
      gemini: { model: gemini.model, style: gemini.style, emphasis: gemini.emphasis, contextual: gemini.contextual },
      edge: { rate: edge.rate, pitch: edge.pitch },
      elevenlabs: {
        model: elevenlabs.model,
        stability: elevenlabs.stability,
        similarity: elevenlabs.similarity,
        style: elevenlabs.style,
        speed: elevenlabs.speed,
        contextual: elevenlabs.contextual,
      },
    },
    providers: { gemini: Boolean(process.env.GEMINI_API_KEY), elevenlabs: Boolean(process.env.ELEVENLABS_API_KEY), edge: true },
    problems: voiceCache.problems,
  };
}

async function saveDefault(req: IncomingMessage) {
  const { choice } = await parseBody(req, z.object({ choice: VoiceChoiceSchema }));
  const config = saveDefaultVoice(choice);
  uiEvents.emit("voices", {});
  const saved = defaultVoiceChoice(config);
  return { defaultChoice: saved, defaultLabel: choiceLabel(saved) };
}

// ---------- take & cuplikan ----------

const draftPath = (draft: ScriptDraft) => `/media/drafts/${encodeURIComponent(draft.id)}`;

function sceneLabel(index: number, count: number): string {
  if (index === 0) return "Pembuka";
  return index === count - 1 ? "Penutup" : `Babak ${index}`;
}

function takeView(draft: ScriptDraft, take: Take, config: AppConfig) {
  const version = Math.round(fs.statSync(takeAudioFile(draft.id, take.number)).mtimeMs);
  return {
    number: take.number,
    createdAt: take.createdAt,
    voice: take.voice,
    voiceKey: voiceKey(take.voice),
    label: take.label,
    durationMs: take.durationMs,
    slogan: take.slogan,
    fallbackReason: take.fallbackReason,
    current: isTakeCurrent(take, draft, config),
    audioUrl: `${draftPath(draft)}/takes/${take.number}/narration.wav?v=${version}`,
    scenes: take.voices.map((voice, index) => ({
      index,
      label: sceneLabel(index, take.voices.length),
      startMs: voice.startMs,
      endMs: voice.endMs,
      text: voice.words.map((word) => word.text).join(" "),
    })),
  };
}

function narrationView(draft: ScriptDraft, config: AppConfig = loadConfig()) {
  const previews = loadPreviews(draft.id);
  const version = previews ? Date.parse(previews.createdAt) : 0;
  return {
    draftId: draft.id,
    chosenTake: draft.chosenTake,
    ready: readyTake(draft, config) !== null,
    cta: sloganText(config),
    sampleText: previewText(draft, config).text,
    takes: listTakes(draft.id).map((take) => takeView(draft, take, config)),
    previews: previews && {
      createdAt: previews.createdAt,
      text: previews.text,
      items: previews.items.map((item) => ({
        index: item.index,
        voice: item.voice,
        style: item.voice.provider === "gemini" ? item.voice.style : "",
        audioUrl: item.file ? `${draftPath(draft)}/previews/${item.file}?v=${version}` : null,
        error: item.error,
      })),
    },
    activeJobId: activeJobForDraft(draft.id)?.id ?? null,
  };
}

async function startTake(req: IncomingMessage, id: string) {
  const draft = requireDraft(id);
  requireDraftIdle(draft);
  const { choice } = await parseBody(req, z.object({ choice: VoiceChoiceSchema }));
  requireScriptOk(draft, loadConfig());
  requireVoiceKey(choice);
  return startCliJob({
    kind: "take",
    title: `Rekam narasi: ${draft.script.title}`,
    draftId: draft.id,
    args: ["take", draft.id, "--choice", JSON.stringify(choice)],
  });
}

async function setChosenTake(req: IncomingMessage, id: string) {
  const draft = requireDraft(id);
  requireDraftIdle(draft);
  const { number } = await parseBody(req, z.object({ number: z.number().int().positive().nullable() }));
  const config = loadConfig();
  let updated: ScriptDraft;
  try {
    updated = chooseTake(draft.id, number, config);
  } catch (error) {
    throw new HttpError(400, (error as Error).message);
  }
  uiEvents.emit("drafts", {});
  return narrationView(updated, config);
}

function removeTake(id: string, number: number) {
  const draft = requireDraft(id);
  requireDraftIdle(draft);
  let updated: ScriptDraft;
  try {
    updated = deleteTake(draft.id, number);
  } catch (error) {
    throw new HttpError(404, (error as Error).message);
  }
  uiEvents.emit("drafts", {});
  return narrationView(updated);
}

async function startPreviews(req: IncomingMessage, id: string) {
  const draft = requireDraft(id);
  requireDraftIdle(draft);
  const { choice, styles } = await parseBody(
    req,
    z.object({
      choice: VoiceChoiceSchema,
      styles: z.array(z.string().trim().max(300)).min(1).max(MAX_PREVIEW_STYLES),
    }),
  );
  if (choice.provider !== "gemini") throw new HttpError(400, "Cuplikan gaya bicara hanya untuk suara Gemini.");
  if (new Set(styles).size !== styles.length) throw new HttpError(400, "Ada gaya bicara yang sama dua kali.");
  requireScriptOk(draft, loadConfig());
  requireVoiceKey(choice);
  return startCliJob({
    kind: "preview",
    title: `Cuplikan gaya bicara: ${draft.script.title}`,
    draftId: draft.id,
    args: ["take", draft.id, "--preview", "--choice", JSON.stringify(choice), ...styles.flatMap((style) => ["--style", style])],
  });
}

// ---------- slogan tetap ----------

function sloganClipView(clip: SloganClip, text: string) {
  return {
    id: clip.id,
    voiceKey: voiceKey(clip.voice),
    voice: clip.voice,
    label: choiceLabel(clip.voice),
    text: clip.text,
    durationMs: clip.durationMs,
    createdAt: clip.createdAt,
    audioUrl: `/media/slogan/${clip.file}`,
    current: clip.text === text,
  };
}

function sloganView(store?: SloganStore) {
  let current: SloganStore;
  try {
    current = store ?? loadSloganStore();
  } catch (error) {
    throw new HttpError(500, (error as Error).message);
  }
  const text = sloganText(loadConfig());
  return {
    text,
    locked: Object.values(current.locked).map((clip) => sloganClipView(clip, text)),
    candidates: current.candidates.map((clip) => sloganClipView(clip, text)),
    activeJobId: activeJobOfKind("slogan")?.id ?? null,
  };
}

async function startSlogan(req: IncomingMessage) {
  const { choice, count } = await parseBody(
    req,
    z.object({ choice: VoiceChoiceSchema, count: z.number().int().min(1).max(6).default(4) }),
  );
  if (!sloganText(loadConfig())) throw new HttpError(400, "Ajakan follow masih kosong: isi dulu di Pengaturan → Akun.");
  requireVoiceKey(choice);
  return startCliJob({
    kind: "slogan",
    title: `Rekam slogan: ${choiceLabel(choice)}`,
    args: ["slogan", "--choice", JSON.stringify(choice), "--count", String(count)],
  });
}

/** Perubahan slogan (kunci/lepas) tidak boleh menimpa kandidat yang sedang direkam. */
function requireNoSloganJob(): void {
  const job = activeJobOfKind("slogan");
  if (job) throw new HttpError(409, `Slogan sedang direkam: "${job.title}". Tunggu selesai dulu.`);
}

async function lock(req: IncomingMessage) {
  const { id } = await parseBody(req, z.object({ id: z.string().min(1).max(80) }));
  requireNoSloganJob();
  let store: SloganStore;
  try {
    store = lockSlogan(id);
  } catch (error) {
    throw new HttpError(400, (error as Error).message);
  }
  uiEvents.emit("voices", {});
  return sloganView(store);
}

async function unlock(req: IncomingMessage) {
  const { voiceKey: key } = await parseBody(req, z.object({ voiceKey: z.string().min(1).max(200) }));
  requireNoSloganJob();
  let store: SloganStore;
  try {
    store = unlockSlogan(key);
  } catch (error) {
    throw new HttpError(404, (error as Error).message);
  }
  uiEvents.emit("voices", {});
  return sloganView(store);
}

// ---------- file audio (dipakai server.ts) ----------

/** Hasil TTS: WAV (Gemini) atau MP3 (Edge, ElevenLabs). File lain di folder itu (JSON) tidak dikirim. */
const AUDIO_EXT = "(?:wav|mp3)";
const PREVIEW_FILE = new RegExp(`^\\d+\\.${AUDIO_EXT}$`);
const SLOGAN_FILE = new RegExp(`^[a-z0-9-]+\\.${AUDIO_EXT}$`);

/** Audio take: /media/drafts/<id>/takes/<n>/narration.wav. */
export function takeAudioPath(draftId: string, number: string): string {
  if (!/^\d+$/.test(number) || Number(number) < 1) throw new HttpError(404, "Take tidak ditemukan.");
  return takeAudioFile(requireDraft(draftId).id, Number(number));
}

/** Audio cuplikan: /media/drafts/<id>/previews/<n>.<wav|mp3>. */
export function previewAudioPath(draftId: string, file: string): string {
  if (!PREVIEW_FILE.test(file)) throw new HttpError(404, "Cuplikan tidak ditemukan.");
  return previewAudioFile(requireDraft(draftId).id, file);
}

/** Audio slogan: /media/slogan/<file>.<wav|mp3>. */
export function sloganAudioPath(file: string): string {
  if (!SLOGAN_FILE.test(file)) throw new HttpError(404, "Slogan tidak ditemukan.");
  return path.join(paths.slogan, file);
}

const draftRoute = (method: string, suffix: string, handler: (ctx: Context, id: string) => unknown): Route => [
  method,
  new RegExp(`^/api/drafts/([^/]+)${suffix}$`),
  (ctx) => handler(ctx, ctx.params[0]),
];

export const narrationRoutes: Route[] = [
  ["GET", /^\/api\/voices$/, ({ url }) => voicesView(url.searchParams.get("refresh") === "1")],
  ["PUT", /^\/api\/voices\/default$/, ({ req }) => saveDefault(req)],
  draftRoute("GET", "/narration", (_ctx, id) => narrationView(requireDraft(id))),
  draftRoute("POST", "/takes", ({ req }, id) => startTake(req, id)),
  draftRoute("PUT", "/takes/chosen", ({ req }, id) => setChosenTake(req, id)),
  ["DELETE", /^\/api\/drafts\/([^/]+)\/takes\/(\d+)$/, ({ params }) => removeTake(params[0], Number(params[1]))],
  draftRoute("POST", "/previews", ({ req }, id) => startPreviews(req, id)),
  ["GET", /^\/api\/slogan$/, () => sloganView()],
  ["POST", /^\/api\/slogan\/candidates$/, ({ req }) => startSlogan(req)],
  ["POST", /^\/api\/slogan\/lock$/, ({ req }) => lock(req)],
  ["DELETE", /^\/api\/slogan\/locked$/, ({ req }) => unlock(req)],
];

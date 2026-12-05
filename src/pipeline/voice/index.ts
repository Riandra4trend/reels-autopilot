import fs from "node:fs";
import path from "node:path";
import type { AppConfig } from "../../core/config";
import { log } from "../../core/log";
import { paths } from "../../core/paths";
import type { SceneTiming } from "../../shared/script-schema";
import { measureLoudness } from "../loudness";
import { capPauses, joinAudio, type NarrationPart, speechBounds } from "./audio";
import { choiceLabel, type VoiceChoice, voiceChoiceFor } from "./choice";
import { directIntonation, supportsAudioTags, tagIntonation } from "./director";
import { buildNarration, segmentScenes, type TimedSpan, type TokenTime } from "./narration";
import { lockedSlogan, sloganFile } from "./slogan";
import { type Synthesizer, synthesize, tokenTimes } from "./synthesize";
import { emphasize, type NarrationText } from "./text";

export type SceneVoice = NonNullable<SceneTiming["voice"]>;

export type RecordedNarration = {
  /** Suara yang benar-benar dipakai (Edge kalau provider pilihan gagal dan cadangan diizinkan). */
  choice: VoiceChoice;
  label: string;
  durationMs: number;
  /** Satu segmen per scene, semuanya menunjuk file narasi yang sama. */
  voices: SceneVoice[];
  /** Terisi kalau narasi terpaksa dibuat dengan Edge. */
  fallbackReason: string | null;
  /** tetap = slogan terkunci dipasang; baru = ajakan follow direkam untuk narasi ini; null = tanpa ajakan follow. */
  slogan: "tetap" | "baru" | null;
};

export type RecordNarrationInput = {
  text: NarrationText;
  choice: VoiceChoice;
  /** true = kalau provider gagal, narasi dibuat dengan Edge (autopilot); false = error apa adanya (tahap Suara). */
  fallback: boolean;
  /** File WAV hasil (absolut). */
  outFile: string;
  /** Path file itu di props render (relatif publicDir), mis. "voice/narration.wav". */
  src: string;
  config: AppConfig;
  sloganDir?: string;
};

/** Jeda antara kalimat penutup dan ajakan follow, sama untuk setiap video supaya ritme slogannya selalu sama. */
const CTA_GAP_MS = 400;
/** Hening sebelum kata pertama dipangkas sampai sekian supaya kalimat pembuka langsung terdengar. */
const BODY_LEAD_MS = 150;
/** Penyesuaian kenyaringan klip penutup terhadap badan narasi dibatasi segini. */
const MAX_GAIN_DB = 12;
/**
 * Intonasi ikut konteks: tiap giliran bicara Gemini diberi hening sendiri di awal/akhir (bisa sampai 2 detik), jadi
 * jeda di atas batas ini dipendekkan. Jeda antarkalimat narator patokan ±0,3 detik.
 */
const MAX_TURN_PAUSE_MS = 350;

type Part = NarrationPart & { times: TokenTime[] };

/** Badan narasi (semua scene, scene terakhir sampai kalimat penutup) dalam satu take. */
async function bodyPart(text: NarrationText, choice: VoiceChoice, dir: string, config: AppConfig, synth: Synthesizer): Promise<Part | null> {
  const { text: plain, tokens } = buildNarration(text.scenes);
  if (tokens.length === 0) return null;
  // Gemini dan narasi dengan audio tag tidak memakai timing per karakter (diselaraskan Whisper), jadi teksnya boleh
  // beda huruf besar-kecil dan boleh berisi tag: timing tetap dicocokkan ke kata naskah.
  const gemini = choice.provider === "gemini" ? choice : null;
  const eleven = choice.provider === "elevenlabs" && choice.contextual ? choice : null;
  if (eleven && !supportsAudioTags(eleven.model)) {
    throw new Error(`Intonasi ikut konteks ElevenLabs butuh model eleven_v4 atau eleven_v3 (sekarang ${eleven.model}, yang membacakan tag [ … ]).`);
  }
  const scenes = gemini?.emphasis ? text.scenes.map((scene, index) => emphasize(scene, text.keywords[index] ?? [])) : text.scenes;
  const turns = gemini?.contextual ? await directIntonation(scenes, gemini.style, config) : undefined;
  const tagged = eleven ? await tagIntonation(text.scenes, config) : null;
  const spoken = turns ? turns.map((turn) => turn.text).join(" ") : (tagged ?? (gemini?.emphasis ? buildNarration(scenes).text : plain));
  log.step(`Voiceover (${choiceLabel(choice)}${turns || tagged ? ", intonasi ikut konteks" : ""})...`);
  const synthesis = await synth(choice, spoken, dir, config, turns);
  let file = path.join(dir, synthesis.file);
  if (turns) {
    const capped = path.join(dir, "rapat.wav");
    const shortened = await capPauses(file, capped, MAX_TURN_PAUSE_MS);
    log.info(`${shortened} jeda antar-giliran dipendekkan jadi maks ${MAX_TURN_PAUSE_MS} ms.`);
    file = capped;
  }
  const bounds = await speechBounds(file, { leadMs: BODY_LEAD_MS });
  const times = await tokenTimes(file, synthesis.spans, tokens, bounds.endMs, config.account.language);
  return { file, startMs: bounds.startMs, endMs: bounds.endMs, gainDb: 0, times };
}

/** Ajakan follow: slogan terkunci untuk suara ini kalau ada, selain itu direkam sekarang. */
async function ctaPart(
  text: string,
  choice: VoiceChoice,
  dir: string,
  config: AppConfig,
  sloganDir: string,
  synth: Synthesizer,
): Promise<{ part: Part; slogan: "tetap" | "baru" }> {
  const locked = lockedSlogan(choice, text, sloganDir);
  let file: string;
  let spans: TimedSpan[] | null = null;
  if (locked) {
    file = sloganFile(locked, sloganDir);
    log.info("Penutup: slogan tetap (rekaman yang sama di setiap video).");
  } else {
    const synthesis = await synth(choice, text, dir, config);
    file = path.join(dir, synthesis.file);
    spans = synthesis.spans;
    log.info("Penutup direkam untuk narasi ini (belum ada slogan tetap untuk suara ini).");
  }
  const bounds = await speechBounds(file, { leadMs: 30, tailMs: 250 });
  const times = locked
    ? locked.words
    : await tokenTimes(file, spans, buildNarration([text]).tokens, bounds.endMs, config.account.language);
  return { part: { file, startMs: bounds.startMs, endMs: bounds.endMs, gainDb: 0, times }, slogan: locked ? "tetap" : "baru" };
}

/** Samakan kenyaringan klip penutup dengan badan narasi (rekaman terpisah bisa beda beberapa dB). */
async function matchLoudness(body: Part, cta: Part): Promise<number> {
  const [bodyLufs, ctaLufs] = await Promise.all([measureLoudness(body.file), measureLoudness(cta.file)]);
  if (bodyLufs === null || ctaLufs === null) return 0;
  return Math.max(-MAX_GAIN_DB, Math.min(MAX_GAIN_DB, bodyLufs - ctaLufs));
}

const shift = (times: TokenTime[], offsetMs: number, fromMs: number, toMs: number): TokenTime[] =>
  times.map(({ startMs, endMs }) => {
    const start = Math.min(toMs, Math.max(fromMs, startMs + offsetMs));
    return { startMs: start, endMs: Math.min(toMs, Math.max(start, endMs + offsetMs)) };
  });

async function record(input: RecordNarrationInput, choice: VoiceChoice, synth: Synthesizer): Promise<Omit<RecordedNarration, "fallbackReason">> {
  const { text, config, outFile, src } = input;
  const work = `${outFile}.parts`;
  fs.rmSync(work, { recursive: true, force: true });
  fs.mkdirSync(work, { recursive: true });
  try {
    const body = await bodyPart(text, choice, path.join(work, "badan"), config, synth);
    const cta = text.cta
      ? await ctaPart(text.cta, choice, path.join(work, "penutup"), config, input.sloganDir ?? paths.slogan, synth)
      : null;
    if (!body && !cta) throw new Error("Narasi kosong.");
    if (body && cta) cta.part.gainDb = await matchLoudness(body, cta.part);

    const parts = [body, cta?.part].filter((part): part is Part => Boolean(part));
    const gapMs = body && cta ? CTA_GAP_MS : 0;
    const durationMs = await joinAudio(parts, gapMs, outFile);

    // Posisi tiap potongan di file gabungan: badan mulai di 0, penutup sesudah jeda.
    const times: TokenTime[] = [];
    let cursor = 0;
    for (const [index, part] of parts.entries()) {
      const at = cursor + (index > 0 ? gapMs : 0);
      const length = part.endMs - part.startMs;
      times.push(...shift(part.times, at - part.startMs, at, at + length));
      cursor = at + length;
    }
    // Token lengkap = badan + ajakan follow di scene terakhir, urutannya sama dengan `times`.
    const scenes = text.cta ? [...text.scenes.slice(0, -1), [text.scenes.at(-1), text.cta].filter(Boolean).join(" ")] : text.scenes;
    const { tokens } = buildNarration(scenes);
    if (tokens.length !== times.length) throw new Error(`Timing narasi tidak lengkap (${times.length} dari ${tokens.length} kata).`);
    return {
      choice,
      label: choiceLabel(choice),
      durationMs,
      voices: segmentScenes(tokens, times, text.scenes.length, src, durationMs),
      slogan: cta?.slogan ?? null,
    };
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

/**
 * Rekam narasi satu video ke `outFile`: seluruh badan narasi dibacakan dalam satu take (intonasi menyambung), lalu
 * ajakan follow dipasang sesudah jeda tetap — dari slogan terkunci kalau ada, jadi bunyinya sama di setiap video.
 * Hasilnya dipotong per scene beserta timing kata (relatif ke awal segmen scene).
 */
export async function recordNarration(input: RecordNarrationInput, synth: Synthesizer = synthesize): Promise<RecordedNarration> {
  try {
    return { ...(await record(input, input.choice, synth)), fallbackReason: null };
  } catch (error) {
    if (!input.fallback || input.choice.provider === "edge") throw error;
    const reason = (error as Error).message;
    log.warn(`${reason} — narasi dibuat dengan Edge TTS.`);
    const edge = voiceChoiceFor(input.config, "edge");
    if (!edge) throw error;
    return { ...(await record(input, edge, synth)), fallbackReason: reason };
  }
}

import fs from "node:fs";
import path from "node:path";
import { ALL_FORMATS, FilePathSource, Input } from "mediabunny";
import type { AppConfig } from "../../core/config";
import { log } from "../../core/log";
import type { SceneTiming } from "../../shared/script-schema";
import { alignNarration } from "./align";
import { synthesizeEdge } from "./edge";
import { synthesizeElevenLabs } from "./elevenlabs";
import { synthesizeGemini } from "./gemini";
import { buildNarration, fillMissingTimes, segmentScenes, timesFromSpans } from "./narration";
import { resolveVoiceProvider, type Synthesis, type VoiceProviderId, voiceLabel } from "./provider";

export type SceneVoice = NonNullable<SceneTiming["voice"]>;

export type Narration = {
  provider: VoiceProviderId;
  label: string;
  /** Satu segmen per scene, semuanya menunjuk file narasi yang sama. */
  voices: SceneVoice[];
  /** Terisi kalau provider pilihan "auto" gagal dan narasi dibuat dengan Edge. */
  fallbackReason: string | null;
};

/** Minimal sekian kata harus punya timing dari provider; kurang dari itu timing diambil ulang lewat Whisper. */
const MIN_TIMED_RATIO = 0.6;

/** Simbol yang sering terbaca aneh oleh TTS. Claude sudah diminta menghindarinya; ini jaring pengaman. */
export function speakable(text: string, language: "id" | "en"): string {
  return text
    .replace(/(\d)\s*%/g, `$1${language === "id" ? " persen" : " percent"}`)
    .replace(/\s*&\s*/g, language === "id" ? " dan " : " and ")
    .replace(/[#*_~`<>]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Tulis kata/frasa kunci dengan huruf kapital: Gemini TTS memberi tekanan pada kata kapital, jadi nadanya naik di kata
 * penting seperti narator patokan. Hanya kata utuh yang diubah; frasa terpanjang didahulukan.
 */
export function emphasize(text: string, keywords: readonly string[]): string {
  let result = text;
  for (const keyword of [...keywords].sort((a, b) => b.length - a.length)) {
    const phrase = keyword.trim();
    if (!phrase) continue;
    const pattern = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(phrase)}(?![\\p{L}\\p{N}])`, "giu");
    result = result.replace(pattern, (match) => match.toLocaleUpperCase("id"));
  }
  return result;
}

async function audioDurationMs(file: string): Promise<number> {
  const input = new Input({ formats: ALL_FORMATS, source: new FilePathSource(file) });
  try {
    return Math.round((await input.computeDuration()) * 1000);
  } finally {
    input.dispose();
  }
}

function synthesizeWith(provider: VoiceProviderId, text: string, dir: string, config: AppConfig): Promise<Synthesis> {
  if (provider === "elevenlabs") return synthesizeElevenLabs(text, dir, config);
  if (provider === "gemini") return synthesizeGemini(text, dir, config);
  return synthesizeEdge(text, dir, config);
}

/**
 * Bacakan seluruh narasi dalam satu take ke `<publicDir>/voice/audio.*`, lalu potong per scene berikut timing kata
 * (relatif ke awal segmen scene). Dengan provider "auto", kegagalan provider cloud jatuh ke Edge dan dicatat di
 * `fallbackReason`; provider yang dipilih eksplisit melempar error apa adanya.
 * `keywords` (per scene) diberi tekanan saat dibacakan Gemini; caption tetap memakai teks asli.
 */
export async function narrate(
  sceneTexts: string[],
  publicDir: string,
  config: AppConfig,
  keywords: ReadonlyArray<readonly string[]> = [],
): Promise<Narration> {
  const dir = path.join(publicDir, "voice");
  fs.mkdirSync(dir, { recursive: true });
  const language = config.account.language;
  const spoken = sceneTexts.map((sceneText) => speakable(sceneText, language));
  const { text, tokens } = buildNarration(spoken);
  if (tokens.length === 0) throw new Error("Narasi kosong.");
  // Gemini tidak memberi timing per karakter (diselaraskan Whisper), jadi teksnya boleh beda huruf besar-kecil.
  const geminiText = config.voice.gemini.emphasis
    ? buildNarration(spoken.map((sceneText, index) => emphasize(sceneText, keywords[index] ?? []))).text
    : text;

  let provider = resolveVoiceProvider(config);
  if (config.voice.provider === "auto" && process.env.ELEVENLABS_API_KEY && !config.voice.elevenlabs.voiceId) {
    log.warn("ELEVENLABS_API_KEY sudah ada tapi suaranya belum dipilih (voice.elevenlabs.voiceId), jadi ElevenLabs dilewati. Bandingkan dulu: npm run voice");
  }
  let fallbackReason: string | null = null;
  let synthesis: Synthesis;
  log.step(`Voiceover (${voiceLabel(provider, config)})...`);
  try {
    synthesis = await synthesizeWith(provider, provider === "gemini" ? geminiText : text, dir, config);
  } catch (error) {
    if (config.voice.provider !== "auto" || provider === "edge") throw error;
    fallbackReason = (error as Error).message;
    log.warn(`${fallbackReason} — narasi dibuat dengan Edge TTS.`);
    provider = "edge";
    synthesis = await synthesizeEdge(text, dir, config);
  }

  const file = path.join(dir, synthesis.file);
  const durationMs = await audioDurationMs(file);
  if (durationMs <= 0) throw new Error("Audio narasi kosong.");

  let rough = synthesis.spans ? timesFromSpans(tokens, synthesis.spans) : await alignNarration(file, tokens, language);
  const timedRatio = () => rough.filter(Boolean).length / tokens.length;
  if (synthesis.spans && timedRatio() < MIN_TIMED_RATIO) rough = await alignNarration(file, tokens, language);
  if (timedRatio() < MIN_TIMED_RATIO) {
    throw new Error(`Timing kata tidak bisa ditentukan (hanya ${Math.round(timedRatio() * 100)}% kata dikenali).`);
  }

  const times = fillMissingTimes(rough, durationMs);
  return {
    provider,
    label: voiceLabel(provider, config),
    voices: segmentScenes(tokens, times, sceneTexts.length, `voice/${synthesis.file}`, durationMs),
    fallbackReason,
  };
}

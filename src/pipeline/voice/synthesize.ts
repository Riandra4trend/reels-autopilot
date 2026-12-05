import fs from "node:fs";
import type { AppConfig } from "../../core/config";
import { alignNarration } from "./align";
import { configWithVoice, type VoiceChoice } from "./choice";
import type { SpeechTurn } from "./director";
import { synthesizeEdge } from "./edge";
import { synthesizeElevenLabs } from "./elevenlabs";
import { synthesizeGemini } from "./gemini";
import { fillMissingTimes, type NarrationToken, type TokenTime, timesFromSpans, type TimedSpan } from "./narration";
import type { Synthesis } from "./provider";

/**
 * Pembaca teks: satu request TTS ke folder `dir` (dibuat kalau belum ada). Bisa diganti di test. `turns` (hanya
 * Gemini) = teks yang sama dipecah per giliran bicara dengan arahan intonasinya sendiri.
 */
export type Synthesizer = (choice: VoiceChoice, text: string, dir: string, config: AppConfig, turns?: SpeechTurn[]) => Promise<Synthesis>;

export const synthesize: Synthesizer = (choice, text, dir, config, turns) => {
  fs.mkdirSync(dir, { recursive: true });
  const voiceConfig = configWithVoice(config, choice);
  if (choice.provider === "elevenlabs") return synthesizeElevenLabs(text, dir, voiceConfig, choice.voiceId);
  if (choice.provider === "gemini") return synthesizeGemini(text, dir, voiceConfig, turns);
  return synthesizeEdge(text, dir, voiceConfig);
};

/** Minimal sekian kata harus punya timing; kurang dari itu timing diambil ulang lewat Whisper. */
const MIN_TIMED_RATIO = 0.6;

/**
 * Waktu tiap token di `file`: dari provider kalau cukup lengkap, selain itu Whisper lokal. Token tanpa waktu diisi
 * dari tetangganya sampai `untilMs`. Kurang dari 60% kata dikenali → error.
 */
export async function tokenTimes(
  file: string,
  spans: TimedSpan[] | null,
  tokens: NarrationToken[],
  untilMs: number,
  language: "id" | "en",
): Promise<TokenTime[]> {
  if (tokens.length === 0) return [];
  const timedRatio = (times: Array<TokenTime | null>) => times.filter(Boolean).length / tokens.length;
  let rough = spans ? timesFromSpans(tokens, spans) : await alignNarration(file, tokens, language);
  if (spans && timedRatio(rough) < MIN_TIMED_RATIO) rough = await alignNarration(file, tokens, language);
  if (timedRatio(rough) < MIN_TIMED_RATIO) {
    throw new Error(`Timing kata tidak bisa ditentukan (hanya ${Math.round(timedRatio(rough) * 100)}% kata dikenali).`);
  }
  return fillMissingTimes(rough, untilMs);
}

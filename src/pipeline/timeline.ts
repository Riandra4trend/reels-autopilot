import { REEL_FPS } from "../shared/constants";
import type { Scene, SceneTiming } from "../shared/script-schema";

/** Scene sependek apa pun tetap tampil selama ini supaya animasinya sempat terbaca. */
const MIN_SCENE_MS = 1500;
/** Kartu follow minimal tampil selama ini sebelum video berakhir. */
const MIN_FOLLOW_CARD_MS = 2800;
/** Tahan sebentar setelah kata terakhir supaya video tidak terpotong mendadak. */
const END_HOLD_MS = 500;
/**
 * Napas tambahan di akhir tiap babak (di tengah jeda alami antar-kalimat): pergantian babak jadi terasa seperti
 * narator manusia yang berhenti sejenak (±0,5–0,6 detik) dan animasi punya waktu untuk transisi.
 */
const CHAPTER_BREATH_MS = 250;
/** Perkiraan tempo baca tanpa TTS (kata/detik), setara narasi referensi. */
const ESTIMATED_WORDS_PER_SECOND = 2.5;

const toFrames = (ms: number) => Math.ceil((ms * REEL_FPS) / 1000);
const countWords = (text: string) => text.split(/\s+/).filter(Boolean).length;

export type Timeline = {
  timings: SceneTiming[];
  /** Frame absolut kartu follow muncul: saat kalimat ajakan follow mulai diucapkan di scene terakhir. */
  followCardFrom: number;
};

/**
 * Durasi tiap scene mengikuti segmen narasinya (potongan satu rekaman utuh) plus napas pendek sebelum babak
 * berikutnya. `followWordIndex` = indeks kata pertama ajakan follow di voiceover scene terakhir.
 */
export function buildTimeline(scenes: Scene[], voices: Array<SceneTiming["voice"]>, followWordIndex: number): Timeline {
  const lastIndex = scenes.length - 1;
  let followOffsetMs = 0;
  const timings = scenes.map((scene, index): SceneTiming => {
    const voice = voices[index] ?? null;
    const wordCount = countWords(scene.voiceover);
    const speechMs = voice ? voice.endMs - voice.startMs : Math.round((wordCount / ESTIMATED_WORDS_PER_SECOND) * 1000) + 300;
    let ms = Math.max(speechMs + (index === lastIndex ? 0 : CHAPTER_BREATH_MS), MIN_SCENE_MS);
    if (index === lastIndex) {
      followOffsetMs = voice
        ? (voice.words[Math.min(followWordIndex, voice.words.length - 1)]?.startMs ?? 0)
        : Math.round((followWordIndex / Math.max(1, wordCount)) * speechMs);
      const spokenEndMs = voice ? (voice.words.at(-1)?.endMs ?? speechMs) : speechMs;
      ms = Math.max(ms, spokenEndMs + END_HOLD_MS, followOffsetMs + MIN_FOLLOW_CARD_MS);
    }
    return { durationInFrames: toFrames(ms), voice };
  });
  const lastStart = timings.slice(0, lastIndex).reduce((sum, timing) => sum + timing.durationInFrames, 0);
  return { timings, followCardFrom: lastStart + Math.round((followOffsetMs * REEL_FPS) / 1000) };
}

/** Sesudah kata terakhir hook mulai diucapkan, caption butuh beberapa frame untuk tampil penuh. */
const COVER_SETTLE_FRAMES = 8;

/**
 * Frame cover: sesaat setelah kata terakhir hook muncul. Di titik itu versi pertama bendanya sudah berdiri, maskot
 * sudah menghadap kamera, dan caption menampilkan ujung kalimat hook ("…kamu udah punya <benda>"). Tanpa
 * voiceover: tiga perempat jalan hook.
 */
export function coverFrame(timings: SceneTiming[]): number {
  const hook = timings[0];
  const hookFrames = hook?.durationInFrames ?? REEL_FPS;
  const lastWord = hook?.voice?.words.at(-1);
  const frame = lastWord
    ? Math.round((lastWord.startMs * REEL_FPS) / 1000) + COVER_SETTLE_FRAMES
    : Math.round(hookFrames * 0.75);
  return Math.max(0, Math.min(hookFrames - 6, frame));
}

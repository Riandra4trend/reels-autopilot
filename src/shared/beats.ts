import { REEL_FPS, type SfxId } from "./constants";
import type { ReelProps, SceneType, VideoScript } from "./script-schema";

/**
 * Timeline per scene ("beat") dalam frame absolut — dipakai komponen Visual buatan Claude (engine agent),
 * caption, dan audio untuk menyinkronkan semuanya dengan kata yang diucapkan.
 * Isomorfik & bebas zod: dipakai pipeline (BRIEF.md) dan Remotion.
 */

export type BeatWord = {
  text: string;
  /** Frame absolut saat kata mulai diucapkan. */
  frame: number;
  endFrame: number;
};

export type BeatSfx = { sound: SfxId; frame: number };

export type Beat = {
  index: number;
  type: SceneType;
  /** Frame absolut awal beat. */
  from: number;
  durationInFrames: number;
  voiceover: string;
  /** Arahan visual dari naskah. */
  visual: string;
  /** Header babak: label kecil + judul + istilah kunci (kotak aksen; di dalam judul bila ada di sana, kalau tidak ditempel setelahnya). */
  kicker: string;
  title: string;
  term: string | null;
  /** Kata kunci yang diberi kotak di caption. */
  keywords: string[];
  /** Kosong kalau voiceover mati. */
  words: BeatWord[];
  /** Efek suara dari naskah, sudah dipetakan ke frame absolut. */
  sfx: BeatSfx[];
};

/** Huruf kecil tanpa diakritik/tanda baca: "Mencengkeram," -> "mencengkeram". */
export const normalizeWord = (text: string): string =>
  text
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "");

type Spoken = Pick<Beat, "from" | "durationInFrames" | "voiceover" | "words">;

/**
 * Frame absolut saat `needle` mulai diucapkan di beat ini, atau null bila tidak ada di narasinya.
 * Pencocokan per kata tanpa beda kapital/diakritik/tanda baca; kata terakhir cukup awalan ("mencengk" cocok
 * "mencengkeram,"); frasa multi-kata didukung ("21 gerigi"). Tanpa timing kata (voice mati) → perkiraan dari
 * posisi teks di voiceover.
 */
export function findWordFrame(beat: Spoken, needle: string): number | null {
  const tokens = needle.split(/\s+/).map(normalizeWord).filter(Boolean);
  if (tokens.length === 0) return null;
  const words = beat.words.map((word) => normalizeWord(word.text));
  for (let i = 0; i + tokens.length <= words.length; i++) {
    const matches = tokens.every((token, k) =>
      k === tokens.length - 1 ? words[i + k].startsWith(token) : words[i + k] === token,
    );
    if (matches) return beat.words[i].frame;
  }
  const spoken = normalizeWord(beat.voiceover);
  const at = spoken.indexOf(tokens.join(""));
  if (at < 0 || spoken.length === 0) return null;
  return Math.round(beat.from + (at / spoken.length) * beat.durationInFrames);
}

export function buildBeats(script: VideoScript, timings: ReelProps["timings"]): Beat[] {
  let from = 0;
  return script.scenes.map((scene, index) => {
    const timing = timings[index];
    const start = from;
    from += timing.durationInFrames;
    const toFrame = (ms: number) => start + Math.round((ms / 1000) * REEL_FPS);
    const spoken: Spoken = {
      from: start,
      durationInFrames: timing.durationInFrames,
      voiceover: scene.voiceover,
      words: (timing.voice?.words ?? []).map((word) => ({
        text: word.text,
        frame: toFrame(word.startMs),
        endFrame: toFrame(word.endMs),
      })),
    };
    return {
      index,
      type: scene.type,
      ...spoken,
      visual: scene.visual,
      kicker: scene.kicker,
      title: scene.title,
      term: scene.term?.trim() || null,
      keywords: scene.keywords,
      sfx: scene.sfx.flatMap(({ word, sound }) => {
        const frame = findWordFrame(spoken, word);
        return frame === null ? [] : [{ sound, frame }];
      }),
    };
  });
}

import { Easing, interpolate } from "remotion";
import { findWordFrame, type Beat, type BeatWord } from "../../../shared/beats";
import type { SfxId } from "../../../shared/constants";
import type { BrandStyle, SceneType, VideoScript } from "../../../shared/script-schema";
import type { Theme } from "../../theme";

export type { Beat, BeatWord, SfxId, Theme };

/** Props yang diterima komponen `Visual` buatan Claude. Semua frame absolut (0 = awal video). */
export type VisualProps = {
  script: VideoScript;
  /** Satu beat per scene: frame awal/durasi, header, kata yang diucapkan (frame absolut) dan SFX yang sudah dipetakan. */
  beats: Beat[];
  durationInFrames: number;
  /** Frame absolut saat kartu follow menutup tengah layar (di dalam beat `cta`); sebelum itu rayakan, sesudahnya tenang. */
  followCardFrom: number;
  locale: string;
  /** Palet tema (sudah memakai warna brand bila ada). */
  palette: Theme;
  brand: BrandStyle | null;
};

export type Vec3 = readonly [number, number, number];
export type Keyframes<T> = readonly (readonly [frame: number, value: T])[];
export type EasingFn = (t: number) => number;

/** Preset easing. `outBack`/`inOutBack` melewati target sedikit (overshoot) → gerak terasa hidup. */
export const EASE = {
  linear: Easing.linear,
  in: Easing.in(Easing.cubic),
  out: Easing.out(Easing.cubic),
  inOut: Easing.inOut(Easing.cubic),
  /** Lembut, cocok untuk kamera. */
  soft: Easing.inOut(Easing.sin),
  /** Cepat di awal lalu mendarat halus (aksi yang "nyamber"). */
  snap: Easing.out(Easing.poly(5)),
  outBack: Easing.out(Easing.back(1.7)),
  inBack: Easing.in(Easing.back(1.7)),
  inOutBack: Easing.inOut(Easing.back(1.4)),
  /** Memantul di lantai (benda jatuh). */
  bounce: Easing.bounce,
  elastic: Easing.out(Easing.elastic(1.2)),
} as const satisfies Record<string, EasingFn>;

const CLAMP = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;

/** Beat ke-`n`, atau beat pertama bertipe `type`. Lempar error bila tidak ada (salah tulis harus ketahuan saat still). */
export const getBeat = (beats: readonly Beat[], which: number | SceneType): Beat => {
  const beat = typeof which === "number" ? beats[which] : beats.find((b) => b.type === which);
  if (!beat) throw new Error(`Beat ${JSON.stringify(which)} tidak ada (jumlah beat: ${beats.length}).`);
  return beat;
};

/**
 * Frame absolut saat `needle` mulai diucapkan di beat tsb. Pencocokan per kata, tanpa beda huruf besar/diakritik/tanda baca;
 * kata terakhir needle cukup awalan ("mencengk" cocok "mencengkeram,"). Frasa multi-kata didukung ("21 gerigi").
 * Bila voice mati: perkiraan dari posisi teks di voiceover. Tidak ditemukan sama sekali: `fallbackFrame`, lalu awal beat.
 */
export const wordFrame = (beats: readonly Beat[], which: number | SceneType, needle: string, fallbackFrame?: number): number => {
  const beat = getBeat(beats, which);
  return findWordFrame(beat, needle) ?? fallbackFrame ?? beat.from;
};

/**
 * Frame absolut SFX `sound` ke-`nth` (0 = pertama) di beat tsb — tempat benturan/aksi harus mendarat supaya menyatu
 * dengan suaranya. Naskah tidak memuat SFX itu: `fallbackFrame`, lalu awal beat.
 */
export const sfxFrame = (beats: readonly Beat[], which: number | SceneType, sound: SfxId, nth = 0, fallbackFrame?: number): number => {
  const beat = getBeat(beats, which);
  return beat.sfx.filter((s) => s.sound === sound)[nth]?.frame ?? fallbackFrame ?? beat.from;
};

/** Beat aktif pada `frame` + frame lokal & progres 0..1 di dalam beat. */
export const beatAt = (beats: readonly Beat[], frame: number): { beat: Beat; local: number; progress: number } => {
  let beat = beats[0];
  for (const b of beats) if (b.from <= frame) beat = b;
  const local = frame - beat.from;
  return { beat, local, progress: Math.min(1, Math.max(0, local / Math.max(1, beat.durationInFrames))) };
};

/** 0..1 (clamped) dari frame `from` ke `to`, default ease in-out. */
export const ramp = (frame: number, from: number, to: number, easing: EasingFn = EASE.inOut): number => {
  if (to <= from) return frame >= from ? 1 : 0;
  return interpolate(frame, [from, to], [0, 1], { ...CLAMP, easing });
};

const sortKeys = <T,>(keys: Keyframes<T>): Keyframes<T> => {
  const sorted = [...keys].sort((a, b) => a[0] - b[0]);
  // Frame duplikat → geser agar inputRange tetap naik ketat.
  const out: (readonly [number, T])[] = [];
  for (const [f, v] of sorted) out.push([out.length > 0 ? Math.max(f, out[out.length - 1][0] + 1) : f, v]);
  return out;
};

/** Interpolasi angka antar keyframe `[frame, nilai]` (urutan bebas), clamped, easing per segmen. */
export const keyframes = (frame: number, keys: Keyframes<number>, easing: EasingFn = EASE.inOut): number => {
  if (keys.length === 0) throw new Error("keyframes() butuh minimal 1 keyframe.");
  if (keys.length === 1) return keys[0][1];
  const sorted = sortKeys(keys);
  return interpolate(
    frame,
    sorted.map((k) => k[0]),
    sorted.map((k) => k[1]),
    { ...CLAMP, easing },
  );
};

/** Seperti `keyframes`, untuk posisi [x, y, z]. */
export const keyframesVec3 = (frame: number, keys: Keyframes<Vec3>, easing: EasingFn = EASE.inOut): Vec3 =>
  [0, 1, 2].map((axis) => keyframes(frame, keys.map(([f, v]) => [f, v[axis]] as const), easing)) as unknown as Vec3;

export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

export const lerpVec3 = (a: Vec3, b: Vec3, t: number): Vec3 => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

export const clamp01 = (t: number): number => Math.min(1, Math.max(0, t));

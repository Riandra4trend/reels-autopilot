import { Easing, spring } from "remotion";
import { REEL_FPS } from "../../../shared/constants";
import { parseColor } from "../../theme";
import { clamp01, EASE, lerpVec3, type EasingFn, type Keyframes, type Vec3 } from "./core";

/*
 * Helper gerak anti-kaku. Semuanya fungsi murni dari `frame` (deterministik) dan diam di nilai akhirnya,
 * jadi aman dipanggil di setiap frame tanpa `if`.
 */

/**
 * Pegas `from` → `to` yang mulai di frame `at`. `bounce` 0 = mendarat halus tanpa lewat, 1 = membal jelas.
 * Sebelum `at` nilainya `from`.
 */
export const settle = (frame: number, at: number, from = 0, to = 1, bounce = 0.4): number => {
  if (frame <= at) return from;
  const t = spring({
    frame: frame - at,
    fps: REEL_FPS,
    config: { damping: 20 - 13 * clamp01(bounce), stiffness: 170, mass: 0.6 },
  });
  return from + (to - from) * t;
};

/** Muncul 0 → 1 dengan overshoot (skala benda/label yang "plop"). */
export const pop = (frame: number, at: number, bounce = 0.85): number => settle(frame, at, 0, 1, bounce);

/** `pop` untuk item ke-`index` dalam barisan: tiap item telat `gap` frame dari sebelumnya. */
export const stagger = (frame: number, at: number, index: number, gap = 3, bounce = 0.85): number =>
  pop(frame, at + index * gap, bounce);

/** Tonjolan 0 → 1 → 0 selama `frames` mulai di `at` (kilat, denyut, hentakan sesaat). */
export const pulse = (frame: number, at: number, frames = 10): number => {
  const t = (frame - at) / frames;
  return t <= 0 || t >= 1 ? 0 : Math.sin(t * Math.PI);
};

/**
 * Getar teredam mulai di `at` (benturan, gempa kecil): nilai bertanda dalam ±`amp`, nol sebelum `at` dan setelah
 * `frames`. Pakai `seed` berbeda untuk sumbu berbeda: `x + shake(frame, f, 12, 14, 0)`, `y + shake(frame, f, 12, 14, 1)`.
 */
export const shake = (frame: number, at: number, amp = 1, frames = 14, seed = 0): number => {
  const t = (frame - at) / frames;
  if (t < 0 || t >= 1) return 0;
  const decay = (1 - t) ** 2;
  const n = frame - at;
  return amp * decay * (Math.sin(n * 2.4 + seed * 2.1) * 0.65 + Math.sin(n * 4.3 + seed * 5.3 + 1) * 0.35);
};

/** Ayunan terus-menerus ±`amp` dengan periode `period` frame (napas, daun, benda mengambang). `phase` 0..1. */
export const wobble = (frame: number, period = 60, amp = 1, phase = 0): number =>
  amp * Math.sin((frame / period + phase) * Math.PI * 2);

/**
 * Squash & stretch saat mendarat/terbentur di frame `at`: skala [x, y, z] yang menjaga volume — gepeng `amount`
 * tepat di `at`, memanjang sedikit saat membal, lalu kembali 1. Pakai: `<group scale={squash(frame, land)}>`.
 */
export const squash = (frame: number, at: number, amount = 0.3, frames = 16): Vec3 => {
  const t = (frame - at) / frames;
  if (t < 0 || t >= 1.6) return [1, 1, 1];
  const y = 1 - amount * Math.exp(-3.2 * t) * Math.cos(t * Math.PI * 2.6);
  const xz = 1 / Math.sqrt(y);
  return [xz, y, xz];
};

/**
 * Progres 0 → 1 dari `from` ke `to` dengan ancang-ancang: mundur dulu sebesar `back`, melesat, lewat sedikit, lalu
 * duduk di 1. Nilai bisa < 0 dan > 1 (itu intinya) — pakai untuk posisi/rotasi, jangan untuk opacity.
 */
export const anticipate = (frame: number, from: number, to: number, back = 0.15): number => {
  if (to <= from) return frame >= from ? 1 : 0;
  const t = clamp01((frame - from) / (to - from));
  const windUp = 0.28;
  if (t < windUp) return -back * Math.sin((t / windUp) * (Math.PI / 2));
  return -back + (1 + back) * Easing.out(Easing.back(1.6))((t - windUp) / (1 - windUp));
};

/**
 * Tinggi di atas titik mendarat untuk benda yang jatuh dan MENYENTUH tanah tepat di frame `land` (taruh `land` di
 * `sfxFrame(...)`): `height` sebelum jatuh, makin cepat mendekati 0, lalu 0. Gabungkan dengan `squash(frame, land)`.
 */
export const drop = (frame: number, land: number, height = 3, frames = 9): number => {
  const t = clamp01((frame - (land - frames)) / frames);
  return height * (1 - t * t);
};

/** Lompatan parabola 0 → `height` → 0 selama `frames` mulai di `at`. */
export const hop = (frame: number, at: number, height = 0.5, frames = 12): number => {
  const t = (frame - at) / frames;
  return t <= 0 || t >= 1 ? 0 : height * 4 * t * (1 - t);
};

/**
 * Perjalanan lewat titik-titik `[frame, [x, y, z]]` (jalan kaki, kendaraan): posisi, arah hadap `heading` (untuk
 * `rotationY`), `moving` (sedang bergerak → pose "walk"), dan `distance` tempuh (putaran roda = distance / jari-jari).
 * Dua titik berurutan yang sama = berhenti sebentar.
 */
export const travel = (frame: number, stops: Keyframes<Vec3>, easing: EasingFn = EASE.inOut) => {
  if (stops.length === 0) throw new Error("travel() butuh minimal 1 titik.");
  const sorted = [...stops].sort((a, b) => a[0] - b[0]);
  let position = sorted[0][1];
  let heading: number | null = null;
  let distance = 0;
  let moving = false;
  for (let i = 1; i < sorted.length; i++) {
    const [startFrame, a] = sorted[i - 1];
    const [endFrame, b] = sorted[i];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const started = frame > startFrame;
    // Sebelum mulai bergerak, menghadap arah segmen bergerak pertama.
    if (length > 1e-6 && (started || heading === null)) heading = Math.atan2(b[0] - a[0], b[2] - a[2]);
    if (!started) continue;
    const t = frame >= endFrame ? 1 : easing((frame - startFrame) / (endFrame - startFrame));
    position = lerpVec3(a, b, t);
    distance += length * t;
    moving = moving || (frame < endFrame && length > 1e-6);
  }
  return { position, heading: heading ?? 0, moving, distance };
};

/** Campur dua warna hex/rgb() → hex (dunia yang berubah di tempat: tanah → lumpur). Warna tak dikenal: tanpa campuran. */
export const mixColor = (a: string, b: string, t: number): string => {
  const from = parseColor(a);
  const to = parseColor(b);
  if (!from || !to) return t < 0.5 ? a : b;
  const k = clamp01(t);
  return `#${from.map((value, i) => Math.round(value + (to[i] - value) * k).toString(16).padStart(2, "0")).join("")}`;
};

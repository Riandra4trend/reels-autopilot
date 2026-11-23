import { Easing, interpolate, spring } from "remotion";

export const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;

/** Spring 0→1 yang dimulai di frame `delay`. */
export const enter = (frame: number, fps: number, delay = 0, config: { damping?: number; stiffness?: number; mass?: number } = {}) =>
  spring({ frame: frame - delay, fps, config: { damping: 14, stiffness: 160, mass: 0.7, ...config } });

/** Interpolasi linear 0→1 antara dua frame, dengan easing out. */
export const progress = (frame: number, start: number, end: number) =>
  interpolate(frame, [start, Math.max(start + 1, end)], [0, 1], { ...clamp, easing: Easing.out(Easing.cubic) });

export const EXIT_FRAMES = 6;

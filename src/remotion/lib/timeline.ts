import { buildBeats, type Beat } from "../../shared/beats";
import type { ReelProps, SceneTiming } from "../../shared/script-schema";

/** Durasi tiap scene (frame, bulat, min 1); hanya scene yang punya timing yang dirender. */
export const sceneDurations = (props: Pick<ReelProps, "script" | "timings">): number[] => {
  const count = Math.min(props.script.scenes.length, props.timings.length);
  return props.timings.slice(0, count).map((t) => Math.max(1, Math.round(t.durationInFrames)));
};

/** Total durasi komposisi (frame, min 1). */
export const totalFrames = (props: Pick<ReelProps, "script" | "timings">): number =>
  Math.max(1, sceneDurations(props).reduce((a, b) => a + b, 0));

/** Frame awal tiap scene (kumulatif dari durasi timing). */
export const sceneStarts = (timings: readonly Pick<SceneTiming, "durationInFrames">[]): number[] => {
  const starts: number[] = [];
  let at = 0;
  for (const t of timings) {
    starts.push(at);
    at += Math.max(1, Math.round(t.durationInFrames));
  }
  return starts;
};

/** Index scene yang aktif pada `frame` (-1 bila tidak ada). */
export const sceneIndexAt = (starts: readonly number[], frame: number): number => {
  let index = -1;
  for (let i = 0; i < starts.length; i++) if (starts[i] <= frame) index = i;
  return index;
};

/**
 * Beat per scene yang dirender (frame absolut, SFX sudah dipetakan ke kata). Props lama tanpa
 * `kicker`/`title`/`keywords`/`sfx` tetap aman: dianggap kosong.
 */
export const reelBeats = (props: Pick<ReelProps, "script" | "timings">): Beat[] => {
  const durations = sceneDurations(props);
  const scenes = props.script.scenes.slice(0, durations.length).map((scene) => ({
    ...scene,
    kicker: scene.kicker ?? "",
    title: scene.title ?? "",
    keywords: scene.keywords ?? [],
    sfx: scene.sfx ?? [],
  }));
  return buildBeats(
    { ...props.script, scenes },
    props.timings.slice(0, durations.length).map((timing, i) => ({ ...timing, durationInFrames: durations[i] })),
  );
};

/**
 * Frame absolut saat kartu follow menggantikan momen "selamat" di scene cta terakhir. `followCardFrom` yang
 * kosong/di luar scene itu (props lama) → awal scene cta; tanpa scene cta → Infinity.
 */
export const followCardFrame = (props: Pick<ReelProps, "script" | "timings" | "followCardFrom">): number => {
  const durations = sceneDurations(props);
  const starts = sceneStarts(props.timings);
  for (let i = durations.length - 1; i >= 0; i--) {
    if (props.script.scenes[i].type !== "cta") continue;
    const at = Math.round(props.followCardFrom);
    return at > starts[i] && at < starts[i] + durations[i] ? at : starts[i];
  }
  return Infinity;
};

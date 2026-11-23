import type { Beat } from "../../shared/beats";
import type { SceneOf, SceneType } from "../../shared/script-schema";

export type SceneProps<T extends SceneType> = {
  scene: SceneOf<T>;
  /** Durasi scene ini (frame); `useCurrentFrame()` di dalam scene relatif terhadap awal scene. */
  durationInFrames: number;
  /** Beat scene ini (frame absolut): kata yang diucapkan, kata kunci, dan efek suara untuk sinkronisasi. */
  beat: Beat;
};

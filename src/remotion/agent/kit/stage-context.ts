import { createContext, useContext } from "react";
import type { CameraState, ScreenPoint } from "./camera";
import type { Vec3 } from "./core";

/*
 * Context panggung dipisah dari Stage3D supaya overlay 2D bisa dipakai tanpa ikut mem-bundle three/R3F
 * (engine template memakai Callout/Chip/Burst dengan posisi layar saja).
 */

export type Stage = {
  /** Titik dunia → piksel layar pada frame ini. */
  project: (point: Vec3) => ScreenPoint;
  camera: CameraState;
  /** Frame-frame potongan kamera (`cut: true`): overlay yang sedang memudar dipangkas di sini. */
  cuts: readonly number[];
};

/** `null` di luar Stage3D (overlay yang hanya memakai posisi layar tetap boleh berdiri sendiri). */
export const StageContext = createContext<Stage | null>(null);

/** Kamera & proyeksi frame ini, untuk overlay 2D custom di dalam `overlay` milik Stage3D. */
export const useStage = (): Stage => {
  const stage = useContext(StageContext);
  if (!stage) throw new Error("useStage() hanya bisa dipakai di dalam prop `overlay` milik <Stage3D>.");
  return stage;
};

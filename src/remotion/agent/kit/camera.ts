import { PerspectiveCamera, Vector3 } from "three";
import { REEL_HEIGHT, REEL_WIDTH } from "../../../shared/constants";
import { clamp01, EASE, lerp, lerpVec3, type EasingFn, type Vec3 } from "./core";

/** Satu posisi kamera pada frame `at`. Kamera bergerak dari shot sebelumnya dan TIBA di sini tepat pada `at`. */
export type Shot = {
  at: number;
  position: Vec3;
  lookAt: Vec3;
  /** Sudut pandang vertikal (derajat). Kosong = ikut shot sebelumnya (awal: `fov` milik Stage3D). */
  fov?: number;
  /** Easing gerak menuju shot ini (default `EASE.inOut`; `EASE.linear` untuk menyambung gerak tanpa berhenti). */
  ease?: EasingFn;
  /** `true` = potong langsung di `at` (shot sebelumnya ditahan sampai frame ini), bukan bergerak. */
  cut?: boolean;
};

export type CameraState = { position: Vec3; lookAt: Vec3; fov: number };

export type ScreenPoint = {
  /** Piksel layar 1080×1920. */
  x: number;
  y: number;
  /** Jarak di depan kamera (unit dunia); ≤ 0 = di belakang kamera. */
  depth: number;
  /** Di depan kamera dan di dalam layar. */
  visible: boolean;
};

export const CAMERA_NEAR = 0.1;
export const CAMERA_FAR = 600;

/**
 * Kamera pada `frame`: interpolasi antar shot + goyangan genggam halus (`drift` 1 = default, 0 = mati) yang
 * deterministik, supaya gambar tidak pernah benar-benar diam. Fungsi murni → bisa dipakai di luar canvas.
 */
export const cameraAt = (frame: number, shots: readonly Shot[], defaultFov = 32, drift = 1): CameraState => {
  if (shots.length === 0) throw new Error("Stage3D butuh minimal 1 shot.");
  const sorted = [...shots].sort((a, b) => a.at - b.at);
  const fovs: number[] = [];
  for (const shot of sorted) fovs.push(shot.fov ?? fovs[fovs.length - 1] ?? defaultFov);

  let next = sorted.findIndex((shot) => shot.at > frame);
  if (next < 0) next = sorted.length;
  const a = sorted[Math.max(0, next - 1)];
  const b = sorted[Math.min(sorted.length - 1, next)];
  const fovA = fovs[Math.max(0, next - 1)];
  const fovB = fovs[Math.min(sorted.length - 1, next)];
  const t = a === b || b.cut ? 0 : (b.ease ?? EASE.inOut)(clamp01((frame - a.at) / (b.at - a.at)));
  const position = lerpVec3(a.position, b.position, t);
  const lookAt = lerpVec3(a.lookAt, b.lookAt, t);
  const fov = lerp(fovA, fovB, t);

  // Amplitudo sebanding jarak ke subjek → di layar selalu beberapa piksel saja, baik close-up maupun wide.
  const amp = Math.hypot(position[0] - lookAt[0], position[1] - lookAt[1], position[2] - lookAt[2]) * 0.006 * drift;
  const sway = (speed: number, phase: number) => Math.sin(frame / speed + phase) * 0.6 + Math.sin(frame / (speed * 0.43) + phase * 2.7) * 0.4;
  return {
    position: [position[0] + sway(47, 0.3) * amp, position[1] + sway(39, 1.9) * amp * 0.7, position[2] + sway(53, 4.1) * amp * 0.5],
    lookAt: [lookAt[0] + sway(61, 2.2) * amp * 0.5, lookAt[1] + sway(43, 5.0) * amp * 0.5, lookAt[2]],
    fov,
  };
};

/** Proyektor titik dunia → piksel layar untuk satu keadaan kamera (matematika yang sama dengan kamera di canvas). */
export const makeProjector = (state: CameraState): ((point: Vec3) => ScreenPoint) => {
  const camera = new PerspectiveCamera(state.fov, REEL_WIDTH / REEL_HEIGHT, CAMERA_NEAR, CAMERA_FAR);
  camera.position.set(...state.position);
  camera.lookAt(...state.lookAt);
  camera.updateMatrixWorld();
  const scratch = new Vector3();
  return (point) => {
    const depth = -scratch.set(...point).applyMatrix4(camera.matrixWorldInverse).z;
    scratch.applyMatrix4(camera.projectionMatrix);
    const x = (scratch.x * 0.5 + 0.5) * REEL_WIDTH;
    const y = (0.5 - scratch.y * 0.5) * REEL_HEIGHT;
    return { x, y, depth, visible: depth > CAMERA_NEAR && x >= 0 && x <= REEL_WIDTH && y >= 0 && y <= REEL_HEIGHT };
  };
};

import { useThree } from "@react-three/fiber";
import { ThreeCanvas } from "@remotion/three";
import { useLayoutEffect, useRef, type ReactNode } from "react";
import { AbsoluteFill, useCurrentFrame } from "remotion";
import { PerspectiveCamera, type DirectionalLight } from "three";
import { REEL_HEIGHT, REEL_WIDTH } from "../../../shared/constants";
import { CAMERA_FAR, CAMERA_NEAR, cameraAt, makeProjector, type CameraState, type Shot } from "./camera";
import { clamp01, type Vec3 } from "./core";
import { mixColor } from "./motion";
import { NATURE } from "./palette";
import { StageContext, type Stage } from "./stage-context";

type Stage3DProps = {
  /** Isi dunia 3D (R3F). */
  children: ReactNode;
  /** Overlay 2D di atas canvas (Callout, Chip, Burst, …): boleh menempel ke titik 3D. */
  overlay?: ReactNode;
  /** Daftar shot kamera; lihat `Shot`. Satu shot = kamera diam (tetap bergoyang halus). */
  shots: readonly Shot[];
  /** FOV vertikal default (derajat) untuk shot yang tidak menyebut `fov`. */
  fov?: number;
  /** Besar goyangan genggam (1 = default, 0 = mati). */
  drift?: number;
  /** Guncangan sesaat: geser bidikan naik/turun (unit), mis. `jolt={shake(frame, sfxFrame(beats, 1, "thud"), 0.12)}`. */
  jolt?: number;
  /** Langit: [atas, cakrawala]. Warna cakrawala juga dipakai sebagai kabut jarak. */
  sky?: readonly [top: string, horizon: string];
  /** Kabut jarak [mulai, penuh] dalam unit dunia, atau `false`. */
  haze?: readonly [near: number, far: number] | false;
  /** 0..1 mendung: langit kelabu, matahari redup (hujan/masalah). */
  overcast?: number;
  /** Arah datang matahari (dari titik yang dilihat kamera). */
  sun?: Vec3;
  sunIntensity?: number;
  /** Setengah lebar area bayangan (unit) di sekitar titik yang dilihat kamera; default mengikuti jarak kamera. */
  shadowArea?: number;
  /** `false` = tone mapping ACES (lebih sinematik, warna sedikit pudar). Default `true`: warna palet apa adanya. */
  flat?: boolean;
};

const SHADOW_DISTANCE = 60;

type RigProps = { camera: CameraState; sun: Vec3; sunIntensity: number; shadowArea: number | undefined; overcast: number };

/** Menyetel kamera R3F + matahari (bayangan mengikuti titik yang dilihat) untuk frame ini. */
const Rig = ({ camera: state, sun, sunIntensity, shadowArea, overcast }: RigProps) => {
  const camera = useThree((s) => s.camera);
  const light = useRef<DirectionalLight>(null);
  const [px, py, pz] = state.position;
  const [tx, ty, tz] = state.lookAt;
  const fov = state.fov;
  const distance = Math.hypot(px - tx, py - ty, pz - tz);
  const area = shadowArea ?? Math.min(48, Math.max(6, distance * 0.8));
  const sunLength = Math.hypot(sun[0], sun[1], sun[2]) || 1;

  useLayoutEffect(() => {
    camera.position.set(px, py, pz);
    camera.lookAt(tx, ty, tz);
    if (camera instanceof PerspectiveCamera && camera.fov !== fov) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
    camera.updateMatrixWorld();

    const sunLight = light.current;
    if (!sunLight) return;
    const k = SHADOW_DISTANCE / sunLength;
    sunLight.position.set(tx + sun[0] * k, sun[1] * k, tz + sun[2] * k);
    sunLight.target.position.set(tx, 0, tz);
    sunLight.target.updateMatrixWorld();
    const shadowCamera = sunLight.shadow.camera;
    shadowCamera.left = -area;
    shadowCamera.right = area;
    shadowCamera.top = area;
    shadowCamera.bottom = -area;
    shadowCamera.near = 1;
    shadowCamera.far = SHADOW_DISTANCE * 2;
    shadowCamera.updateProjectionMatrix();
  }, [camera, px, py, pz, tx, ty, tz, fov, area, sun, sunLength]);

  return (
    <>
      <ambientLight intensity={0.5 + overcast * 0.25} color="#fff6e8" />
      {/* Warna lewat props (bukan `args`) supaya objek lampu tidak dibuat ulang tiap frame saat mendung berubah. */}
      <hemisphereLight color={mixColor("#fffaf0", "#dfe6ea", overcast)} groundColor="#b59f84" intensity={1.25} />
      <directionalLight
        ref={light}
        castShadow
        color="#fff0d6"
        intensity={sunIntensity * (1 - overcast * 0.6)}
        shadow-mapSize={[2048, 2048]}
        shadow-bias={-0.0005}
        shadow-normalBias={0.04}
        shadow-radius={5}
      />
    </>
  );
};

/**
 * Panggung 3D layar penuh bergaya siang hangat: langit gradasi yang mengikuti cakrawala, kabut jarak, matahari
 * dengan bayangan lembut, dan kamera berbasis shot. `overlay` digambar di atas canvas dan bisa menempel ke titik 3D.
 */
export const Stage3D = ({
  children,
  overlay,
  shots,
  fov = 32,
  drift = 1,
  jolt = 0,
  sky = [NATURE.skyTop, NATURE.sky],
  haze = [45, 260],
  overcast = 0,
  sun = [5, 9, 6],
  sunIntensity = 2.1,
  shadowArea,
  flat = true,
}: Stage3DProps) => {
  const frame = useCurrentFrame();
  const aim = cameraAt(frame, shots, fov, drift);
  const camera: CameraState = jolt === 0 ? aim : { ...aim, position: [aim.position[0], aim.position[1] + jolt * 0.5, aim.position[2]], lookAt: [aim.lookAt[0], aim.lookAt[1] + jolt, aim.lookAt[2]] };
  const stage: Stage = { project: makeProjector(camera), camera, cuts: shots.filter((shot) => shot.cut).map((shot) => shot.at) };
  const initial = useRef(camera).current;

  const gloom = clamp01(overcast);
  const top = mixColor(sky[0], NATURE.stormSky, gloom * 0.85);
  const horizon = mixColor(sky[1], NATURE.stormSky, gloom * 0.6);
  // Cakrawala = arah pandang mendatar setinggi mata kamera.
  const [px, py, pz] = camera.position;
  const dx = camera.lookAt[0] - px;
  const dz = camera.lookAt[2] - pz;
  const flatLength = Math.hypot(dx, dz) || 1;
  const horizonY = Math.min(REEL_HEIGHT, Math.max(0, stage.project([px + (dx / flatLength) * 1000, py, pz + (dz / flatLength) * 1000]).y));

  return (
    <AbsoluteFill style={{ background: `linear-gradient(180deg, ${top} 0px, ${horizon} ${Math.max(1, horizonY)}px)` }}>
      <ThreeCanvas
        width={REEL_WIDTH}
        height={REEL_HEIGHT}
        shadows="percentage"
        flat={flat}
        gl={{ antialias: true, alpha: true }}
        camera={{ position: [...initial.position], fov: initial.fov, near: CAMERA_NEAR, far: CAMERA_FAR }}
        style={{ position: "absolute", inset: 0 }}
      >
        {/* `args` tetap (objek kabut tidak dibuat ulang); warna frame ini lewat prop. */}
        {haze ? <fog attach="fog" args={[sky[1], haze[0], haze[1]]} color={horizon} /> : null}
        <Rig camera={camera} sun={sun} sunIntensity={sunIntensity} shadowArea={shadowArea} overcast={gloom} />
        {children}
      </ThreeCanvas>
      {overlay ? (
        <StageContext.Provider value={stage}>
          <AbsoluteFill>{overlay}</AbsoluteFill>
        </StageContext.Provider>
      ) : null}
    </AbsoluteFill>
  );
};

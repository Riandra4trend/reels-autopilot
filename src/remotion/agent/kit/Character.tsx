import type { ReactNode } from "react";
import { Easing, useCurrentFrame } from "remotion";
import { CapsuleGeometry, CircleGeometry, ConeGeometry, CylinderGeometry, DoubleSide, IcosahedronGeometry, SphereGeometry, TorusGeometry, BoxGeometry } from "three";
import { clamp01, lerp, type EasingFn, type Vec3 } from "./core";
import { Clay } from "./palette";

/*
 * Maskot "kamu": anak berhoodie kuning, kepala besar, low-poly/clay. Menghadap +Z; titik (0,0,0) = telapak kaki.
 * Tinggi ±1.9 unit (skala 1). Semua sendi digerakkan `Pose` (sudut dalam radian) dan wajah oleh `Face`, keduanya
 * cuma angka sehingga bisa dicampur mulus dengan `poseAt` / `expressionAt`.
 */

/* ---------- Pose ---------- */

/** [ayun ke depan, buka ke samping, tekuk siku, putar lengan atas ke luar] */
export type Arm = readonly [swing: number, spread: number, elbow: number, roll: number];
/** [ayun ke depan, buka ke samping, tekuk lutut] */
export type Leg = readonly [swing: number, spread: number, knee: number];

export type Pose = {
  /** Geser pinggul naik/turun (unit). */
  y: number;
  /** 1 = tinggi pinggul dihitung otomatis supaya kaki terendah menapak; 0 = pinggul di tinggi berdiri + `y` (duduk, naik motor, jatuh). */
  ground: number;
  /** Seluruh badan condong ke depan dari pinggul (jatuh tengkurap ≈ 1.4). */
  pitch: number;
  /** Badan atas membungkuk ke depan. */
  lean: number;
  /** Badan atas menoleh (+ = ke kiri karakter / +X saat menghadap kamera). */
  twist: number;
  /** Seluruh badan miring ke samping. */
  tilt: number;
  /** Kepala [angguk (+ = menunduk), toleh (+ = ke +X), miring]. */
  head: Vec3;
  armL: Arm;
  armR: Arm;
  legL: Leg;
  legR: Leg;
  /** 0..1: lengan kiri melambai mengikuti frame. */
  wave: number;
};

const STAND: Pose = {
  y: 0,
  ground: 1,
  pitch: 0,
  lean: 0,
  twist: 0,
  tilt: 0,
  head: [0, 0, 0],
  armL: [0.08, 0.16, 0.22, 0],
  armR: [0.08, 0.16, 0.22, 0],
  legL: [0, 0.05, 0],
  legR: [0, 0.05, 0],
  wave: 0,
};

const pose = (overrides: Partial<Pose>): Pose => ({ ...STAND, ...overrides });

/** Fase jalan (radian) dari frame: satu siklus (2 langkah) = 22 frame. */
export const walkPhase = (frame: number): number => (frame / 22) * Math.PI * 2;

/** Kecepatan maju (unit/frame pada skala 1) yang pas dengan siklus `walk` supaya kaki tidak meluncur. */
export const WALK_SPEED = 0.06;

/** Pose jalan pada `phase` radian. `stride` 0..1.5 mengatur lebar langkah (1.4 ≈ lari kecil). */
export const walkPose = (phase: number, stride = 1): Pose => {
  const s = Math.sin(phase);
  const c = Math.cos(phase);
  const leg = (dir: number): Leg => [dir * s * 0.6 * stride, 0.04, (0.12 + Math.max(0, -dir * c) * 1.0) * stride];
  const arm = (dir: number): Arm => [dir * s * 0.65 * stride, 0.14, 0.45 + 0.25 * stride, 0];
  return pose({
    y: Math.abs(c) * 0.035 * stride,
    lean: 0.07 * stride,
    twist: s * 0.1 * stride,
    tilt: s * 0.03,
    head: [0, -s * 0.06, 0],
    legL: leg(1),
    legR: leg(-1),
    armL: arm(-1),
    armR: arm(1),
  });
};

export const POSES = {
  stand: STAND,
  /** Jongkok, tangan meraih ke tanah di depan (menaruh/memasang sesuatu). */
  crouch: pose({ lean: 0.6, head: [-0.25, 0, 0], armL: [0.55, 0.12, 0.35, 0], armR: [0.55, 0.12, 0.35, 0], legL: [1.35, 0.14, 2.35], legR: [1.35, 0.14, 2.35] }),
  /** Duduk di benda setinggi ±0.25 unit. */
  sit: pose({ ground: 0, y: -0.24, lean: 0.06, armL: [0.45, 0.12, 0.55, 0], armR: [0.45, 0.12, 0.55, 0], legL: [1.5, 0.1, 1.5], legR: [1.5, 0.1, 1.5] }),
  /** Duduk di jok, tangan memegang setang (motor/alat berat). Pinggul 0.42 di atas `position`. */
  ride: pose({ ground: 0, y: -0.2, lean: 0.22, head: [-0.16, 0, 0], armL: [1.2, 0.14, 0.3, 0], armR: [1.2, 0.14, 0.3, 0], legL: [1.15, 0.22, 1.3], legR: [1.15, 0.22, 1.3] }),
  /** Mendorong benda di depan: badan condong, kedua tangan lurus ke depan, kuda-kuda. */
  push: pose({ lean: 0.5, head: [-0.32, 0, 0], armL: [1.05, 0.1, 0.15, 0], armR: [1.05, 0.1, 0.15, 0], legL: [0.55, 0.06, 0.75], legR: [-0.55, 0.06, 0.08] }),
  /** Membawa/memegang benda di depan dada dengan dua tangan. */
  carry: pose({ lean: -0.1, armL: [0.72, 0.14, 1.25, 0], armR: [0.72, 0.14, 1.25, 0], legL: [0, 0.09, 0], legR: [0, 0.09, 0] }),
  /** Menunjuk dengan lengan kiri (ke +X saat menghadap kamera), tangan kanan di pinggang. */
  point: pose({ twist: 0.18, head: [0, 0.4, 0], armL: [0.75, 1.0, 0.05, 0], armR: [-0.1, 0.42, 1.55, 0.3] }),
  /** Bersorak: dua tangan ke atas membentuk V. */
  cheer: pose({ lean: -0.12, head: [-0.22, 0, 0], armL: [0.1, 2.6, 0.25, 0], armR: [0.1, 2.6, 0.25, 0], legL: [0, 0.16, 0], legR: [0, 0.16, 0] }),
  /** Angkat bahu "nggak tahu / kok bisa?". */
  shrug: pose({ head: [0, 0, 0.14], armL: [0.2, 0.42, 2.0, 1.15], armR: [0.2, 0.42, 2.0, 1.15] }),
  /** Melayang kehilangan keseimbangan (terpeleset/terlempar): atur rotasi/posisi dari luar. */
  fall: pose({ ground: 0, pitch: -0.45, head: [-0.3, 0, 0], armL: [0.4, 1.9, 0.5, 0], armR: [-0.3, 2.1, 0.3, 0], legL: [0.95, 0.25, 0.4], legR: [0.2, 0.22, 0.95] }),
  /** Nyungsep: tengkurap di tanah, tangan ke depan, kaki terangkat. */
  faceplant: pose({ ground: 0, y: -0.4, pitch: 1.36, head: [-0.55, 0, 0], armL: [2.75, 0.5, 0.35, 0], armR: [2.75, 0.5, 0.35, 0], legL: [-0.35, 0.25, 1.15], legR: [-0.12, 0.2, 0.5] }),
  /** Melambai dengan tangan kiri (bergerak sendiri mengikuti frame). */
  wave: pose({ head: [0, 0, 0.1], armL: [0.1, 2.35, 0.55, 0], wave: 1 }),
  /** Berpikir: tangan kanan di dagu. */
  think: pose({ head: [0.08, 0, -0.12], armR: [1.0, 0, 2.45, -0.75], armL: [0.35, -0.25, 1.45, 0] }),
} as const satisfies Record<string, Pose>;

export type PoseName = keyof typeof POSES | "walk";

const mixTuple = <T extends readonly number[]>(a: T, b: T, t: number): T => a.map((v, i) => lerp(v, b[i], t)) as unknown as T;

/** Campur dua pose (t boleh sedikit di luar 0..1 untuk overshoot). */
export const mixPose = (a: Pose, b: Pose, t: number): Pose => ({
  y: lerp(a.y, b.y, t),
  ground: lerp(a.ground, b.ground, t),
  pitch: lerp(a.pitch, b.pitch, t),
  lean: lerp(a.lean, b.lean, t),
  twist: lerp(a.twist, b.twist, t),
  tilt: lerp(a.tilt, b.tilt, t),
  head: mixTuple(a.head, b.head, t),
  armL: mixTuple(a.armL, b.armL, t),
  armR: mixTuple(a.armR, b.armR, t),
  legL: mixTuple(a.legL, b.legL, t),
  legR: mixTuple(a.legR, b.legR, t),
  wave: lerp(a.wave, b.wave, t),
});

const resolvePose = (value: PoseName | Pose, frame: number): Pose =>
  typeof value === "string" ? (value === "walk" ? walkPose(walkPhase(frame)) : POSES[value]) : value;

type Key<T> = readonly [frame: number, value: T, blend?: number];

const POSE_EASE: EasingFn = Easing.out(Easing.back(1.5));
const FACE_EASE: EasingFn = Easing.out(Easing.cubic);

/** Nilai berantai: tiap key mulai berbaur di frame-nya selama `blend` frame, dari keadaan apa pun saat itu. */
const chain = <T,>(frame: number, keys: readonly Key<T>[], fallbackBlend: number, ease: EasingFn, mix: (a: T, b: T, t: number) => T): T => {
  if (keys.length === 0) throw new Error("Timeline pose/ekspresi butuh minimal 1 key.");
  const sorted = [...keys].sort((a, b) => a[0] - b[0]);
  let current = sorted[0][1];
  for (const [at, value, blend = fallbackBlend] of sorted.slice(1)) {
    if (frame <= at) break;
    current = mix(current, value, ease(clamp01((frame - at) / Math.max(1, blend))));
  }
  return current;
};

/**
 * Timeline pose: `poseAt(frame, [[0, "stand"], [f1, "crouch"], [f2, "cheer", 6]])`. Tiap key MULAI berubah di
 * frame-nya dan selesai `blend` frame kemudian (default 10; elemen ke-3 per key) dengan sedikit overshoot.
 * Nilai key boleh nama pose atau objek `Pose` (mis. `walkPose(...)`, `mixPose(...)`).
 */
export const poseAt = (frame: number, keys: readonly Key<PoseName | Pose>[], blend = 10): Pose =>
  chain(
    frame,
    keys.map(([at, value, b]) => [at, resolvePose(value, frame), b] as const),
    blend,
    POSE_EASE,
    mixPose,
  );

/* ---------- Wajah ---------- */

export type Face = {
  /** Tinggi mata: 1 normal, 1.3 melotot, 0 terpejam. */
  eye: number;
  /** 0..1 mata terpejam berbentuk busur (senang). */
  arc: number;
  /** 0..1 busur mata diputar jadi "> <" (mengejan). */
  squeeze: number;
  /** Alis naik (+) / turun (−), unit kepala. */
  browY: number;
  /** Alis: + ujung dalam naik (cemas/sedih), − ujung dalam turun (mengejan/kesal). */
  browTilt: number;
  /** Garis mulut: 1 senyum, 0 datar, −1 cemberut. */
  smile: number;
  /** 0..1 mulut terbuka. */
  open: number;
  /** Lebar mulut (1 normal). */
  wide: number;
  /** 0..1 gigi terkatup. */
  teeth: number;
  /** 0..1 keringat menetes. */
  sweat: number;
};

export const FACES = {
  smile: { eye: 1, arc: 0, squeeze: 0, browY: 0.012, browTilt: 0.1, smile: 1, open: 0, wide: 1, teeth: 0, sweat: 0 },
  /** Mata terpejam senang + mulut terbuka lebar. */
  happy: { eye: 0, arc: 1, squeeze: 0, browY: 0.03, browTilt: 0, smile: 1, open: 1, wide: 1.1, teeth: 0, sweat: 0 },
  worried: { eye: 1, arc: 0, squeeze: 0, browY: 0.035, browTilt: 0.5, smile: -0.7, open: 0, wide: 0.7, teeth: 0, sweat: 0.6 },
  /** Mengejan: mata "> <", gigi terkatup, keringat. */
  strain: { eye: 0, arc: 1, squeeze: 1, browY: -0.02, browTilt: -0.45, smile: 0, open: 0, wide: 1.05, teeth: 1, sweat: 1 },
  shock: { eye: 1.35, arc: 0, squeeze: 0, browY: 0.085, browTilt: 0.2, smile: 0, open: 1, wide: 0.8, teeth: 0, sweat: 0 },
  sad: { eye: 0.8, arc: 0, squeeze: 0, browY: 0.01, browTilt: 0.6, smile: -1, open: 0, wide: 0.9, teeth: 0, sweat: 0 },
} as const satisfies Record<string, Face>;

export type ExpressionName = keyof typeof FACES;

const FACE_KEYS = Object.keys(FACES.smile) as (keyof Face)[];

export const mixFace = (a: Face, b: Face, t: number): Face =>
  Object.fromEntries(FACE_KEYS.map((k) => [k, lerp(a[k], b[k], t)])) as Face;

/** Timeline ekspresi: `expressionAt(frame, [[0, "smile"], [f1, "shock", 3], [f2, "sad"]])` (blend default 5 frame). */
export const expressionAt = (frame: number, keys: readonly Key<ExpressionName | Face>[], blend = 5): Face =>
  chain(
    frame,
    keys.map(([at, value, b]) => [at, typeof value === "string" ? FACES[value] : value, b] as const),
    blend,
    FACE_EASE,
    mixFace,
  );

/* ---------- Rig ---------- */

export type CharacterColors = {
  skin: string;
  hair: string;
  top: string;
  pants: string;
  shoes: string;
  /** Helm proyek (hat="helm"). */
  hat: string;
};

export const CHARACTER_COLORS: CharacterColors = {
  skin: "#f0b98d",
  hair: "#3b2a26",
  top: "#f6b93b",
  pants: "#2c6e7f",
  shoes: "#fdf6e9",
  hat: "#ffd43b",
};

const HIP = 0.64;
const THIGH = 0.3;
const SHIN = 0.3;
const FOOT = 0.05;
const SHOULDER_X = 0.245;
const SHOULDER_Y = 0.4;
const UPPER = 0.25;
const FORE = 0.23;
const NECK = 0.5;
const HEAD_UP = 0.29;
const HEAD_R = 0.36;
const FACE_Z = 0.33;
/** Tinggi pusat kepala dari telapak kaki saat berdiri (skala 1) — berguna untuk anchor callout/`look`. */
export const CHARACTER_HEAD_Y = HIP + NECK + HEAD_UP;

const GEO = {
  ball: new IcosahedronGeometry(1, 1),
  head: new IcosahedronGeometry(1, 2),
  hair: new SphereGeometry(1, 11, 5, 0, Math.PI * 2, 0, 1.5),
  tuft: new ConeGeometry(0.07, 0.2, 5),
  dome: new SphereGeometry(1, 12, 4, 0, Math.PI * 2, 0, Math.PI / 2),
  disc: new CylinderGeometry(1, 1, 1, 14),
  torso: new CapsuleGeometry(0.2, 0.2, 3, 9),
  hips: new CapsuleGeometry(0.195, 0.06, 3, 9),
  upper: new CapsuleGeometry(0.068, UPPER, 2, 7),
  fore: new CapsuleGeometry(0.062, FORE, 2, 7),
  thigh: new CapsuleGeometry(0.088, THIGH, 2, 7),
  shin: new CapsuleGeometry(0.08, SHIN, 2, 7),
  box: new BoxGeometry(1, 1, 1),
  circle: new CircleGeometry(1, 14),
  halfCircle: new CircleGeometry(1, 12, Math.PI, Math.PI),
  eyeArc: new TorusGeometry(0.05, 0.014, 5, 10, Math.PI),
  /** Busur 2 ruas = sudut "^" (diputar jadi "> <"). */
  eyeChevron: new TorusGeometry(0.058, 0.015, 5, 2, Math.PI),
  mouthArc: new TorusGeometry(0.075, 0.014, 5, 12, Math.PI),
};

const INK = "#231c1b";

/** Tinggi pinggul supaya kaki terendah menapak (dipakai sesuai `pose.ground`). */
const groundedHip = (p: Pose): number => {
  const reach = ([swing, , knee]: Leg) => {
    const thigh = swing - p.pitch;
    return THIGH * Math.cos(thigh) + SHIN * Math.cos(thigh - knee);
  };
  return Math.max(reach(p.legL), reach(p.legR)) + FOOT;
};

type CharacterProps = {
  /** Posisi telapak kaki. */
  position?: Vec3;
  /** Arah hadap: 0 = ke +Z (kamera default), π/2 = ke +X. */
  rotationY?: number;
  /** Rotasi penuh [x, y, z] (jungkir balik); menggantikan `rotationY`. */
  rotation?: Vec3;
  scale?: number;
  pose?: PoseName | Pose;
  expression?: ExpressionName | Face;
  colors?: Partial<CharacterColors>;
  /** Titik dunia yang dilihat: kepala menoleh ke sana (dibatasi ±70°). */
  look?: Vec3;
  /** Tambahan toleh kepala (rad, + = ke +X saat menghadap kamera). */
  headTurn?: number;
  /** Skala squash & stretch dari `squash(frame, at)`; berpusat di telapak kaki. */
  squash?: Vec3;
  hat?: "none" | "helm";
  /** Bayangan kontak bulat di bawah kaki (matikan saat melompat tinggi/naik kendaraan). */
  blob?: boolean;
  /** Besar gerak hidup (napas, kedip, ayun kecil); 0 = beku. */
  idle?: number;
  /** Menggeser fase napas/kedip supaya dua karakter tidak kembar. */
  seed?: number;
  /** Benda yang dipegang tangan kiri/kanan (origin = telapak tangan, −Y = arah jari). */
  handL?: ReactNode;
  handR?: ReactNode;
};

/** Maskot. `<Character position={[0, 0, 1]} pose={poseAt(frame, …)} expression={expressionAt(frame, …)} look={[2, 0, 0]} />` */
export const Character = ({
  position = [0, 0, 0],
  rotationY = 0,
  rotation,
  scale = 1,
  pose: poseProp = "stand",
  expression = "smile",
  colors,
  look,
  headTurn = 0,
  squash = [1, 1, 1],
  hat = "none",
  blob = true,
  idle = 1,
  seed = 0,
  handL,
  handR,
}: CharacterProps) => {
  const frame = useCurrentFrame();
  const c = { ...CHARACTER_COLORS, ...colors };
  const p = resolvePose(poseProp, frame);
  const face = typeof expression === "string" ? FACES[expression] : expression;

  const t = frame + seed * 37;
  const breath = Math.sin(t / 11) * 0.014 * idle;
  const sway = Math.sin(t / 17 + 1) * 0.03 * idle;
  const blink = idle > 0 && (t + 40) % 97 < 3 ? 0.12 : 1;

  const hipY = lerp(HIP, groundedHip(p), clamp01(p.ground)) + p.y;
  const yaw = rotation ? rotation[1] : rotationY;

  let lookYaw = 0;
  let lookPitch = 0;
  if (look) {
    const dx = look[0] - position[0];
    const dy = look[1] - (position[1] + (hipY + NECK + HEAD_UP) * scale);
    const dz = look[2] - position[2];
    const turn = Math.atan2(dx, dz) - yaw - p.twist;
    // atan2(sin, cos) membungkus selisih sudut ke −π..π sebelum dibatasi.
    lookYaw = Math.min(1.25, Math.max(-1.25, Math.atan2(Math.sin(turn), Math.cos(turn))));
    // Menunduk dibatasi lebih ketat daripada mendongak supaya wajah tetap terlihat dari kamera yang lebih tinggi.
    lookPitch = Math.min(0.42, Math.max(-0.6, -Math.atan2(dy, Math.hypot(dx, dz)) - p.lean - p.pitch));
  }
  const headRotation = [
    (look ? lookPitch : p.head[0]) + Math.sin(t / 23) * 0.025 * idle,
    p.head[1] + lookYaw + headTurn,
    p.head[2] + sway * 0.5,
    "YXZ",
  ] as const;

  const eyeH = Math.max(0, face.eye) * blink;
  const arc = clamp01(face.arc);
  const smileUp = clamp01(face.smile);
  const open = clamp01(face.open);
  const teeth = clamp01(face.teeth);
  const line = (1 - open) * (1 - teeth);
  const curve = Math.abs(face.smile) < 0.12 ? 0.12 : face.smile;
  const grin = open * smileUp;
  const oh = open * (1 - smileUp);
  const sweat = clamp01(face.sweat);

  const arm = (side: 1 | -1, [swing, spread, elbow, roll]: Arm, extraElbow: number, held: ReactNode) => (
    <group position={[side * SHOULDER_X, SHOULDER_Y, 0]} rotation={[-swing - side * sway * 0.6, 0, side * spread]}>
      <group rotation={[0, side * roll, 0]}>
        <mesh castShadow geometry={GEO.upper} position={[0, -UPPER / 2, 0]}>
          <Clay color={c.top} />
        </mesh>
        <group position={[0, -UPPER, 0]} rotation={[-elbow - extraElbow, 0, 0]}>
          <mesh castShadow geometry={GEO.fore} position={[0, -FORE / 2, 0]}>
            <Clay color={c.top} />
          </mesh>
          <group position={[0, -FORE - 0.03, 0]}>
            <mesh castShadow geometry={GEO.ball} scale={0.082}>
              <Clay color={c.skin} />
            </mesh>
            {held}
          </group>
        </group>
      </group>
    </group>
  );

  const leg = (side: 1 | -1, [swing, spread, knee]: Leg) => {
    const shinAngle = p.pitch - swing + knee;
    return (
      <group position={[side * 0.105, 0, 0]} rotation={[-swing, 0, side * spread]}>
        <mesh castShadow geometry={GEO.thigh} position={[0, -THIGH / 2, 0]}>
          <Clay color={c.pants} />
        </mesh>
        <group position={[0, -THIGH, 0]} rotation={[knee, 0, 0]}>
          <mesh castShadow geometry={GEO.shin} position={[0, -SHIN / 2, 0]}>
            <Clay color={c.pants} />
          </mesh>
          {/* Telapak tetap rata dengan tanah selama pose menapak. */}
          <group position={[0, -SHIN, 0]} rotation={[-shinAngle * clamp01(p.ground), 0, 0]}>
            <mesh castShadow geometry={GEO.ball} position={[0, 0.02, 0.055]} scale={[0.105, 0.07, 0.17]}>
              <Clay color={c.shoes} />
            </mesh>
          </group>
        </group>
      </group>
    );
  };

  return (
    <group position={[position[0], position[1], position[2]]} rotation={rotation ? [rotation[0], rotation[1], rotation[2]] : [0, rotationY, 0]} scale={scale}>
      <group scale={[squash[0], squash[1], squash[2]]}>
        {blob ? (
          <mesh position={[0, 0.012, 0]} rotation={[-Math.PI / 2, 0, 0]} scale={[0.36, 0.3, 1]} geometry={GEO.circle}>
            <meshBasicMaterial color="#3a2c22" transparent opacity={0.22} depthWrite={false} />
          </mesh>
        ) : null}
        <group position={[0, hipY, 0]} rotation={[p.pitch, 0, p.tilt]}>
          <mesh castShadow geometry={GEO.hips} position={[0, 0.02, 0]} scale={[1, 1, 0.86]}>
            <Clay color={c.pants} />
          </mesh>
          {leg(1, p.legL)}
          {leg(-1, p.legR)}
          <group rotation={[p.lean, p.twist, 0]}>
            <mesh castShadow geometry={GEO.torso} position={[0, 0.25, 0]} scale={[1 + breath * 0.6, 1 + breath, 0.86 + breath]}>
              <Clay color={c.top} />
            </mesh>
            {/* Tudung hoodie + kantong depan. */}
            <mesh castShadow geometry={GEO.ball} position={[0, 0.5, -0.14]} scale={[0.2, 0.11, 0.13]}>
              <Clay color={c.top} />
            </mesh>
            <mesh geometry={GEO.box} position={[0, 0.1, 0.168]} scale={[0.2, 0.1, 0.03]}>
              <Clay color={c.top} />
            </mesh>
            {arm(1, p.armL, p.wave * Math.sin(frame / 2.6) * 0.45, handL)}
            {arm(-1, p.armR, 0, handR)}

            <group position={[0, NECK, 0]} rotation={headRotation}>
              <group position={[0, HEAD_UP, 0]}>
                <mesh castShadow geometry={GEO.head} scale={[HEAD_R * 1.05, HEAD_R * 0.97, HEAD_R]}>
                  <Clay color={c.skin} />
                </mesh>
                <mesh castShadow geometry={GEO.hair} rotation={[-0.52, 0, 0]} scale={[HEAD_R * 1.12, HEAD_R * 1.06, HEAD_R * 1.09]}>
                  <Clay color={c.hair} side={DoubleSide} />
                </mesh>
                {hat === "helm" ? (
                  <group position={[0, 0.12, 0]} rotation={[-0.12, 0, 0]}>
                    <mesh castShadow geometry={GEO.dome} scale={[0.41, 0.32, 0.42]}>
                      <Clay color={c.hat} smooth />
                    </mesh>
                    <mesh castShadow geometry={GEO.disc} position={[0, 0.005, 0.07]} scale={[0.45, 0.035, 0.5]}>
                      <Clay color={c.hat} smooth />
                    </mesh>
                  </group>
                ) : (
                  <mesh castShadow geometry={GEO.tuft} position={[0.03, 0.385, 0.03]} rotation={[0.55, 0, -0.35]}>
                    <Clay color={c.hair} />
                  </mesh>
                )}
                {[1, -1].map((side) => (
                  <mesh key={side} castShadow geometry={GEO.ball} position={[side * 0.37, -0.03, -0.01]} scale={[0.05, 0.075, 0.06]}>
                    <Clay color={c.skin} />
                  </mesh>
                ))}

                {/* Wajah: elemen datar tanpa lighting supaya selalu terbaca. */}
                {[1, -1].map((side) => (
                  <group key={side}>
                    <group position={[side * 0.135, 0.03, FACE_Z]}>
                      {eyeH > 0.04 ? (
                        <mesh geometry={GEO.ball} scale={[0.054, 0.064 * eyeH, 0.02]}>
                          <meshBasicMaterial color={INK} />
                        </mesh>
                      ) : null}
                      {eyeH > 0.45 ? (
                        <mesh geometry={GEO.ball} position={[0.018, 0.024 * eyeH, 0.016]} scale={[0.016, 0.016, 0.008]}>
                          <meshBasicMaterial color="#ffffff" />
                        </mesh>
                      ) : null}
                      {arc * (1 - face.squeeze) > 0.04 ? (
                        <mesh geometry={GEO.eyeArc} position={[0, -0.02, 0.012]} scale={[arc * (1 - face.squeeze) * 1.1, arc * (1 - face.squeeze) * 1.1, 1]}>
                          <meshBasicMaterial color={INK} />
                        </mesh>
                      ) : null}
                      {arc * face.squeeze > 0.04 ? (
                        <group rotation={[0, 0, (side * Math.PI) / 2]} scale={[arc * face.squeeze, arc * face.squeeze, 1]}>
                          <mesh geometry={GEO.eyeChevron} position={[0, -0.03, 0.012]}>
                            <meshBasicMaterial color={INK} />
                          </mesh>
                        </group>
                      ) : null}
                    </group>
                    <mesh geometry={GEO.box} position={[side * 0.138, 0.14 + face.browY, FACE_Z + 0.004]} rotation={[0, 0, -side * face.browTilt]} scale={[0.1, 0.024, 0.012]}>
                      <meshBasicMaterial color={c.hair} />
                    </mesh>
                    <mesh geometry={GEO.circle} position={[side * 0.215, -0.085, 0.292]} rotation={[0, side * 0.62, 0]} scale={0.052}>
                      <meshBasicMaterial color="#f08f86" transparent opacity={0.62} depthWrite={false} />
                    </mesh>
                    {sweat > 0.03 ? (
                      <mesh geometry={GEO.ball} position={[side * (0.255 + ((frame / 16 + side * 0.3) % 1) * 0.02), 0.2 - ((frame / 16 + (side + 1) * 0.27) % 1) * 0.2, 0.25]} scale={[0.026 * sweat, 0.042 * sweat, 0.026 * sweat]}>
                        <meshBasicMaterial color="#8fd3f4" />
                      </mesh>
                    ) : null}
                  </group>
                ))}
                <mesh geometry={GEO.ball} position={[0, -0.045, FACE_Z + 0.022]} scale={[0.03, 0.026, 0.022]}>
                  <Clay color={c.skin} smooth />
                </mesh>
                <group position={[0, -0.145, FACE_Z + 0.006]}>
                  {line > 0.04 ? (
                    <mesh geometry={GEO.mouthArc} position={[0, 0.04 * curve, 0]} scale={[face.wide * line, -curve * line, 1]}>
                      <meshBasicMaterial color={INK} side={DoubleSide} />
                    </mesh>
                  ) : null}
                  {grin > 0.04 ? (
                    <group position={[0, 0.035, 0.002]} scale={[face.wide * grin, grin, 1]}>
                      <mesh geometry={GEO.halfCircle} scale={[0.095, 0.1, 1]}>
                        <meshBasicMaterial color="#5c1f24" />
                      </mesh>
                      <mesh geometry={GEO.circle} position={[0, -0.066, 0.002]} scale={[0.05, 0.03, 1]}>
                        <meshBasicMaterial color="#f2777a" />
                      </mesh>
                    </group>
                  ) : null}
                  {oh > 0.04 ? (
                    <mesh geometry={GEO.circle} position={[0, -0.005, 0.003]} scale={[0.06 * face.wide * oh, 0.078 * oh, 1]}>
                      <meshBasicMaterial color="#5c1f24" />
                    </mesh>
                  ) : null}
                  {teeth > 0.04 ? (
                    <group position={[0, 0, 0.004]} scale={[face.wide * teeth, teeth, 1]}>
                      <mesh geometry={GEO.box} scale={[0.2, 0.096, 0.004]}>
                        <meshBasicMaterial color={INK} />
                      </mesh>
                      <mesh geometry={GEO.box} position={[0, 0, 0.003]} scale={[0.172, 0.068, 0.004]}>
                        <meshBasicMaterial color="#ffffff" />
                      </mesh>
                      {[-0.043, 0, 0.043].map((x) => (
                        <mesh key={x} geometry={GEO.box} position={[x, 0, 0.006]} scale={[0.008, 0.068, 0.004]}>
                          <meshBasicMaterial color={INK} />
                        </mesh>
                      ))}
                      <mesh geometry={GEO.box} position={[0, 0, 0.006]} scale={[0.172, 0.008, 0.004]}>
                        <meshBasicMaterial color={INK} />
                      </mesh>
                    </group>
                  ) : null}
                </group>
              </group>
            </group>
          </group>
        </group>
      </group>
    </group>
  );
};

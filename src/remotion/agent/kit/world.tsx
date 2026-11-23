import { useThree } from "@react-three/fiber";
import { useLayoutEffect, useMemo, useRef, type ReactNode } from "react";
import { random, useCurrentFrame } from "remotion";
import { Color, DoubleSide, Object3D, PlaneGeometry, Quaternion, Vector3, type InstancedMesh } from "three";
import { clamp01, EASE, type Vec3 } from "./core";
import { Clay, NATURE } from "./palette";

/*
 * Potongan dunia low-poly yang murah: semuanya parametrik, deterministik (acak lewat `random(seed)`), dan
 * bergerak hanya dari `useCurrentFrame()`. Satuan bebas, tapi maskot tingginya ±1.9 → anggap 1 unit ≈ 1 meter kartun.
 */

/* ---------- Instancing ---------- */

export type Placement = {
  position: Vec3;
  /** Default 1. */
  scale?: number | Vec3;
  /** Euler XYZ (rad). */
  rotation?: Vec3;
  /** Warna per salinan (mengalikan warna material; pakai material putih bila ingin warna persis). */
  color?: string;
};

type InstancesProps = {
  count: number;
  /** Penempatan salinan ke-`index`; `null` = disembunyikan. */
  place: (index: number) => Placement | null;
  /** `true` = `place` dihitung ulang tiap frame (benda bergerak). Default sekali saja (benda diam). */
  animated?: boolean;
  castShadow?: boolean;
  receiveShadow?: boolean;
  /** Geometri + material, mis. `<coneGeometry args={[0.05, 0.4, 4]} /><Clay color="#fff" />`. */
  children: ReactNode;
};

const HIDDEN: Placement = { position: [0, -1000, 0], scale: 0 };

/**
 * Banyak salinan satu bentuk dalam SATU draw call (rumput, kerikil, hujan, kerumunan, lampu jalan…).
 * `<Instances count={40} place={(i) => ({ position: [i * 0.5, 0, 0] })}><boxGeometry /><Clay color="#fff" /></Instances>`
 */
export const Instances = ({ count, place, animated = false, castShadow = false, receiveShadow = false, children }: InstancesProps) => {
  const ref = useRef<InstancedMesh>(null);
  const scratch = useMemo(() => ({ object: new Object3D(), color: new Color() }), []);
  useLayoutEffect(
    () => {
      const mesh = ref.current;
      if (!mesh) return;
      for (let i = 0; i < count; i++) {
        const { position, scale = 1, rotation = [0, 0, 0], color } = place(i) ?? HIDDEN;
        scratch.object.position.set(position[0], position[1], position[2]);
        scratch.object.rotation.set(rotation[0], rotation[1], rotation[2]);
        if (typeof scale === "number") scratch.object.scale.setScalar(scale);
        else scratch.object.scale.set(scale[0], scale[1], scale[2]);
        scratch.object.updateMatrix();
        mesh.setMatrixAt(i, scratch.object.matrix);
        if (color) mesh.setColorAt(i, scratch.color.set(color));
      }
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    },
    // Benda diam: cukup sekali per jumlah salinan. Benda bergerak: tiap render (= tiap frame).
    animated ? undefined : [count],
  );
  return (
    <instancedMesh ref={ref} key={count} args={[undefined, undefined, count]} castShadow={castShadow} receiveShadow={receiveShadow} frustumCulled={false}>
      {children}
    </instancedMesh>
  );
};

/* ---------- Tanah ---------- */

export type SoilLayer = { color: string; thickness: number };

/** Lapisan tanah default dari atas ke bawah (untuk potongan melintang). */
export const SOIL_LAYERS: readonly SoilLayer[] = [
  { color: NATURE.topsoil, thickness: 0.3 },
  { color: NATURE.soil, thickness: 1.7 },
  { color: NATURE.subsoil, thickness: 2.4 },
  { color: NATURE.bedrock, thickness: 8 },
];

type GroundProps = {
  /** Pusat permukaan ATAS. */
  position?: Vec3;
  /** [lebar X, kedalaman Z]. */
  size?: readonly [number, number];
  /** Warna permukaan (rumput). */
  color?: string;
  /** `true` = sisi lempeng memperlihatkan lapisan tanah (shot bawah tanah dari sisi +Z). */
  cutaway?: boolean;
  layers?: readonly SoilLayer[];
  /** Jumlah kerikil di muka potongan (+Z), disebar pada rentang X `pebbleSpan` di sekitar pusat. */
  pebbles?: number;
  pebbleSpan?: number;
  seed?: string;
};

/**
 * Lempeng tanah. Tanpa `cutaway`: hamparan rumput tipis (pakai ukuran besar + kabut untuk cakrawala). Dengan
 * `cutaway`: muka depannya (z = position.z + depth/2) menampilkan lapisan tanah berbintik kerikil.
 */
export const Ground = ({
  position = [0, 0, 0],
  size = [400, 400],
  color = NATURE.grass,
  cutaway = false,
  layers = SOIL_LAYERS,
  pebbles = 90,
  pebbleSpan = 16,
  seed = "ground",
}: GroundProps) => {
  const [width, depth] = size;
  const turf = 0.07;
  const total = layers.reduce((sum, layer) => sum + layer.thickness, 0);
  const stones = useMemo(
    () =>
      Array.from({ length: cutaway ? pebbles : 0 }, (_, i): Placement => {
        const r = (k: string) => random(`${seed}-${k}-${i}`);
        const s = 0.03 + r("s") * 0.06;
        return {
          position: [(r("x") - 0.5) * pebbleSpan, -turf - 0.2 - r("y") ** 1.4 * Math.min(total - 0.4, 5), depth / 2],
          scale: [s * (1 + r("w")), s, 0.03],
          rotation: [0, 0, r("a") * Math.PI],
          color: r("c") > 0.5 ? "#ffffff" : "#3a2a20",
        };
      }),
    [cutaway, pebbles, pebbleSpan, seed, total, depth],
  );
  let top = -turf;
  return (
    <group position={[position[0], position[1], position[2]]}>
      <mesh receiveShadow position={[0, -turf / 2, 0]}>
        <boxGeometry args={[width, turf, depth]} />
        <Clay color={color} />
      </mesh>
      {cutaway ? (
        <>
          {layers.map((layer, i) => {
            const y = top - layer.thickness / 2;
            top -= layer.thickness;
            return (
              <mesh key={i} receiveShadow position={[0, y, 0]}>
                <boxGeometry args={[width, layer.thickness, depth]} />
                <Clay color={layer.color} />
              </mesh>
            );
          })}
          {stones.length > 0 ? (
            <Instances count={stones.length} place={(i) => stones[i]}>
              <icosahedronGeometry args={[1, 0]} />
              <meshBasicMaterial color="#ffffff" transparent opacity={0.22} depthWrite={false} />
            </Instances>
          ) : null}
        </>
      ) : null}
    </group>
  );
};

/* ---------- Air ---------- */

export type Ripple = { x: number; z: number; from: number };

type WaterProps = {
  /** Pusat permukaan air. */
  position?: Vec3;
  size?: readonly [number, number];
  color?: string;
  opacity?: number;
  /** Tinggi riak (unit). */
  amplitude?: number;
  /** Jumlah petak per sisi; makin besar makin halus (dan mahal). */
  segments?: number;
  /** Cincin riak yang melebar dari titik [x, z] (relatif pusat) mulai frame `from`. */
  ripples?: readonly Ripple[];
};

/** Permukaan air low-poly yang beriak pelan mengikuti frame. `<Water position={[0, -0.4, 0]} size={[6, 30]} ripples={[{ x: 0, z: 2, from: f }]} />` */
export const Water = ({ position = [0, 0, 0], size = [20, 20], color = NATURE.water, opacity = 0.86, amplitude = 0.05, segments = 14, ripples = [] }: WaterProps) => {
  const frame = useCurrentFrame();
  const [width, depth] = size;
  const geometry = useMemo(() => new PlaneGeometry(width, depth, segments, segments).rotateX(-Math.PI / 2), [width, depth, segments]);
  useLayoutEffect(() => {
    const vertices = geometry.attributes.position;
    for (let i = 0; i < vertices.count; i++) {
      const x = vertices.getX(i);
      const z = vertices.getZ(i);
      vertices.setY(i, amplitude * (Math.sin(x * 1.3 + frame / 13) * 0.6 + Math.sin(z * 1.7 + x * 0.6 + frame / 17) * 0.4));
    }
    vertices.needsUpdate = true;
  }, [geometry, frame, amplitude]);
  return (
    <group position={[position[0], position[1], position[2]]}>
      <mesh receiveShadow geometry={geometry}>
        <meshStandardMaterial color={color} roughness={0.45} metalness={0} flatShading transparent opacity={opacity} />
      </mesh>
      {ripples.flatMap((ripple, i) =>
        [0, 9].map((delay) => {
          const t = (frame - ripple.from - delay) / 34;
          if (t <= 0 || t >= 1) return null;
          return (
            <mesh key={`${i}-${delay}`} position={[ripple.x, amplitude + 0.02, ripple.z]} rotation={[-Math.PI / 2, 0, 0]} scale={0.25 + EASE.out(t) * 1.5}>
              <ringGeometry args={[0.86, 1, 20]} />
              <meshBasicMaterial color={NATURE.foam} transparent opacity={(1 - t) * 0.85} depthWrite={false} />
            </mesh>
          );
        }),
      )}
    </group>
  );
};

/* ---------- Tumbuhan & batu ---------- */

type GrassProps = {
  /** Pusat petak (y = permukaan tanah). */
  position?: Vec3;
  /** [lebar X, kedalaman Z]. */
  area?: readonly [number, number];
  count?: number;
  /** Tinggi rata-rata helai. */
  height?: number;
  color?: string;
  /** Besar goyangan angin (rad); 0 = diam (lebih murah). */
  sway?: number;
  /** Kembalikan `false` untuk titik [x, z] (relatif pusat) yang harus kosong: jalan, sungai, rumah. */
  keep?: (x: number, z: number) => boolean;
  seed?: string;
};

/** Petak rumput/padi: helai kerucut ber-instancing yang bergoyang pelan. `<Grass position={[-4, 0, -3]} area={[6, 10]} count={700} />` */
export const Grass = ({ position = [0, 0, 0], area = [10, 10], count = 600, height = 0.34, color = NATURE.grassLight, sway = 0.07, keep, seed = "grass" }: GrassProps) => {
  const frame = useCurrentFrame();
  const blades = useMemo(
    () =>
      Array.from({ length: count }, (_, i) => {
        const r = (k: string) => random(`${seed}-${k}-${i}`);
        const x = (r("x") - 0.5) * area[0];
        const z = (r("z") - 0.5) * area[1];
        return keep && !keep(x, z) ? null : { x, z, h: height * (0.6 + r("h") * 0.8), turn: r("t") * Math.PI, tint: r("c") };
      }),
    // `keep` sengaja tidak jadi dependensi: fungsi inline berganti identitas tiap render; ia dievaluasi sekali saja.
    [count, area[0], area[1], height, seed],
  );
  return (
    <group position={[position[0], position[1], position[2]]}>
      <Instances
        count={count}
        animated={sway > 0}
        castShadow
        place={(i) => {
          const blade = blades[i];
          if (!blade) return null;
          const lean = Math.sin(frame / 19 + blade.x * 0.7 + blade.z * 0.4) * sway;
          return {
            position: [blade.x, blade.h / 2, blade.z],
            scale: [1, blade.h, 1],
            rotation: [lean * 0.6, blade.turn, lean],
            color: blade.tint > 0.66 ? NATURE.grass : blade.tint > 0.33 ? color : NATURE.grassDark,
          };
        }}
      >
        <coneGeometry args={[0.055, 1, 4]} />
        <Clay color="#ffffff" />
      </Instances>
    </group>
  );
};

type TreeProps = {
  position?: Vec3;
  scale?: number;
  kind?: "round" | "pine";
  /** Goyangan pucuk (rad). */
  sway?: number;
  seed?: number;
};

/** Pohon low-poly (tinggi ±3 unit pada skala 1). `<Tree position={[3, 0, -6]} kind="pine" scale={1.3} />` */
export const Tree = ({ position = [0, 0, 0], scale = 1, kind = "round", sway = 0.025, seed = 0 }: TreeProps) => {
  const frame = useCurrentFrame();
  const bend = Math.sin(frame / 27 + seed * 1.7) * sway;
  return (
    <group position={[position[0], position[1], position[2]]} scale={scale} rotation={[0, seed * 2.4, 0]}>
      <mesh castShadow position={[0, 0.7, 0]}>
        <cylinderGeometry args={[0.11, 0.17, 1.4, 6]} />
        <Clay color={NATURE.trunk} />
      </mesh>
      <group position={[0, 1.3, 0]} rotation={[bend * 0.6, 0, bend]}>
        {kind === "round" ? (
          <>
            <mesh castShadow position={[0, 0.75, 0]} scale={[1, 0.92, 1]}>
              <icosahedronGeometry args={[0.95, 1]} />
              <Clay color={NATURE.leaf} />
            </mesh>
            <mesh castShadow position={[0.55, 0.45, 0.2]}>
              <icosahedronGeometry args={[0.58, 1]} />
              <Clay color={NATURE.leafDark} />
            </mesh>
            <mesh castShadow position={[-0.5, 0.55, -0.25]}>
              <icosahedronGeometry args={[0.62, 1]} />
              <Clay color={NATURE.leafDark} />
            </mesh>
          </>
        ) : (
          [0, 1, 2].map((i) => (
            <mesh key={i} castShadow position={[0, 0.25 + i * 0.62, 0]}>
              <coneGeometry args={[0.95 - i * 0.24, 1.05, 7]} />
              <Clay color={i === 1 ? NATURE.leaf : NATURE.leafDark} />
            </mesh>
          ))
        )}
      </group>
    </group>
  );
};

type RockProps = { position?: Vec3; scale?: number | Vec3; color?: string; seed?: number };

/** Batu low-poly. `<Rock position={[1, 0, 2]} scale={0.5} seed={3} />` */
export const Rock = ({ position = [0, 0, 0], scale = 1, color = NATURE.rock, seed = 0 }: RockProps) => {
  const s: Vec3 = typeof scale === "number" ? [scale, scale, scale] : scale;
  return (
    <mesh castShadow receiveShadow position={[position[0], position[1] + s[1] * 0.32, position[2]]} rotation={[seed * 1.3, seed * 2.1, seed * 0.7]} scale={[s[0], s[1] * 0.72, s[2] * 0.9]}>
      <icosahedronGeometry args={[0.5, 0]} />
      <Clay color={color} />
    </mesh>
  );
};

type CloudProps = { position?: Vec3; scale?: number; color?: string; /** Unit per frame ke arah +X. */ speed?: number; seed?: number };

/** Awan gumpal yang melayang pelan. `<Cloud position={[-6, 9, -20]} scale={2} />` */
export const Cloud = ({ position = [0, 8, -20], scale = 1, color = NATURE.cloud, speed = 0.004, seed = 0 }: CloudProps) => {
  const frame = useCurrentFrame();
  return (
    <group position={[position[0] + frame * speed * scale, position[1] + Math.sin(frame / 41 + seed) * 0.08, position[2]]} scale={scale}>
      {([[0, 0, 0, 1], [0.95, -0.12, 0.1, 0.72], [-0.9, -0.15, -0.1, 0.66], [0.3, 0.38, -0.2, 0.6]] as const).map(([x, y, z, r], i) => (
        <mesh key={i} position={[x, y, z]} scale={[r, r * 0.72, r * 0.8]}>
          <icosahedronGeometry args={[1, 1]} />
          <meshStandardMaterial color={color} roughness={1} flatShading fog={false} />
        </mesh>
      ))}
    </group>
  );
};

/* ---------- Bangunan & jalan ---------- */

type HouseProps = {
  position?: Vec3;
  rotationY?: number;
  scale?: number;
  /** "rumah" = rumah beratap pelana; "warung" = kios beratap miring dengan etalase & tenda bergaris. */
  kind?: "rumah" | "warung";
  wall?: string;
  roof?: string;
};

/** Rumah/warung low-poly (lebar ±2.4, tinggi ±2.6), pintu menghadap +Z. `<House position={[0, 0, -8]} kind="warung" rotationY={-0.4} />` */
export const House = ({ position = [0, 0, 0], rotationY = 0, scale = 1, kind = "rumah", wall = NATURE.wall, roof = NATURE.roof }: HouseProps) => (
  <group position={[position[0], position[1], position[2]]} rotation={[0, rotationY, 0]} scale={scale}>
    {kind === "rumah" ? (
      <>
        <mesh castShadow receiveShadow position={[0, 0.8, 0]}>
          <boxGeometry args={[2.4, 1.6, 2.2]} />
          <Clay color={wall} />
        </mesh>
        {/* Prisma segitiga: silinder 3 sisi direbahkan, puncak di atas. */}
        <mesh castShadow position={[0, 1.6 + 0.33, 0]} rotation={[-Math.PI / 2, 0, 0]} scale={[1.62, 2.6, 0.66]}>
          <cylinderGeometry args={[1, 1, 1, 3]} />
          <Clay color={roof} />
        </mesh>
        <mesh position={[-0.5, 0.52, 1.11]}>
          <boxGeometry args={[0.56, 1.04, 0.06]} />
          <Clay color={NATURE.door} />
        </mesh>
        <mesh position={[0.55, 0.95, 1.11]}>
          <boxGeometry args={[0.66, 0.56, 0.06]} />
          <Clay color={NATURE.glass} />
        </mesh>
        <mesh position={[0.55, 0.63, 1.14]}>
          <boxGeometry args={[0.8, 0.08, 0.12]} />
          <Clay color={NATURE.woodDark} />
        </mesh>
      </>
    ) : (
      <>
        <mesh castShadow receiveShadow position={[0, 0.9, -0.2]}>
          <boxGeometry args={[2.4, 1.8, 1.6]} />
          <Clay color={wall} />
        </mesh>
        <mesh castShadow position={[0, 1.9, -0.1]} rotation={[0.1, 0, 0]}>
          <boxGeometry args={[2.7, 0.14, 2.1]} />
          <Clay color={roof} />
        </mesh>
        {/* Bukaan etalase + meja. */}
        <mesh position={[0, 1.15, 0.61]}>
          <boxGeometry args={[1.9, 0.8, 0.04]} />
          <Clay color={NATURE.woodDark} />
        </mesh>
        <mesh castShadow position={[0, 0.66, 0.78]}>
          <boxGeometry args={[2.1, 0.12, 0.5]} />
          <Clay color={NATURE.wood} />
        </mesh>
        {/* Tenda bergaris. */}
        {[-2, -1, 0, 1, 2].map((i) => (
          <mesh key={i} castShadow position={[i * 0.46, 1.62, 1.02]} rotation={[0.42, 0, 0]}>
            <boxGeometry args={[0.46, 0.05, 0.9]} />
            <Clay color={i % 2 === 0 ? NATURE.load : NATURE.roadLine} />
          </mesh>
        ))}
        {/* Dagangan di meja. */}
        {([[-0.7, NATURE.warn], [-0.25, NATURE.fix], [0.3, NATURE.ok], [0.72, NATURE.load]] as const).map(([x, color]) => (
          <mesh key={x} castShadow position={[x, 0.84, 0.8]}>
            <boxGeometry args={[0.24, 0.26, 0.2]} />
            <Clay color={color} />
          </mesh>
        ))}
      </>
    )}
  </group>
);

type FenceProps = {
  /** Ujung-ujung pagar di tanah [x, z]. */
  from: readonly [number, number];
  to: readonly [number, number];
  y?: number;
  height?: number;
  /** Jarak antar tiang. */
  gap?: number;
  color?: string;
};

/** Pagar tiang + dua palang. `<Fence from={[-3, 2]} to={[3, 2]} color={NATURE.roadLine} />` */
export const Fence = ({ from, to, y = 0, height = 0.7, gap = 0.7, color = NATURE.wood }: FenceProps) => {
  const dx = to[0] - from[0];
  const dz = to[1] - from[1];
  const length = Math.hypot(dx, dz);
  const posts = Math.max(2, Math.round(length / gap) + 1);
  const angle = Math.atan2(dx, dz);
  return (
    <group position={[from[0], y, from[1]]} rotation={[0, angle, 0]}>
      <Instances count={posts} castShadow place={(i) => ({ position: [0, height / 2, (i / (posts - 1)) * length], scale: [0.09, height, 0.09] })}>
        <boxGeometry />
        <Clay color={color} />
      </Instances>
      {[0.82, 0.45].map((h) => (
        <mesh key={h} castShadow position={[0, height * h, length / 2]}>
          <boxGeometry args={[0.05, 0.08, length]} />
          <Clay color={color} />
        </mesh>
      ))}
    </group>
  );
};

type StripProps = {
  /** Ujung-ujung garis tengah di tanah [x, z]. */
  from: readonly [number, number];
  to: readonly [number, number];
  /** Tinggi permukaan ATAS strip. */
  y?: number;
  width?: number;
  thickness?: number;
  color?: string;
  /** 0..1: strip memanjang dari `from` (jalan yang sedang dibangun). */
  reveal?: number;
  /** Marka putus-putus di tengah: panjang garis & jeda (unit). */
  dashes?: { length: number; gap: number; color?: string; /** 0..1 jumlah garis yang sudah muncul. */ reveal?: number };
};

/** Strip memanjang di tanah: jalan, papan, karpet, rel. `<Strip from={[0, 4]} to={[0, -40]} width={3} color={NATURE.asphalt} dashes={{ length: 1, gap: 1 }} />` */
export const Strip = ({ from, to, y = 0.02, width = 2, thickness = 0.06, color = NATURE.path, reveal = 1, dashes }: StripProps) => {
  const dx = to[0] - from[0];
  const dz = to[1] - from[1];
  const full = Math.hypot(dx, dz);
  const length = full * clamp01(reveal);
  const marks = dashes ? Math.floor(full / (dashes.length + dashes.gap)) : 0;
  const shown = marks * clamp01(dashes?.reveal ?? 1);
  return (
    <group position={[from[0], y, from[1]]} rotation={[0, Math.atan2(dx, dz), 0]}>
      {length > 0.001 ? (
        <mesh receiveShadow position={[0, -thickness / 2, length / 2]}>
          <boxGeometry args={[width, thickness, length]} />
          <Clay color={color} />
        </mesh>
      ) : null}
      {dashes && marks > 0 ? (
        <Instances
          count={marks}
          animated
          receiveShadow
          place={(i) => {
            const grow = clamp01(shown - i);
            const z = (i + 0.5) * (dashes.length + dashes.gap);
            return grow <= 0 || z > length ? null : { position: [0, 0.004, z], scale: [width * 0.045, 0.012, dashes.length * EASE.outBack(grow)] };
          }}
        >
          <boxGeometry />
          <Clay color={dashes.color ?? NATURE.roadLine} />
        </Instances>
      ) : null}
    </group>
  );
};

/* ---------- Anotasi 3D & efek ---------- */

const UP = new Vector3(0, 1, 0);

type ForceArrowProps = {
  from: Vec3;
  to: Vec3;
  /** "load" merah = beban/masalah; "fix" biru = solusi/aliran. */
  kind?: "load" | "fix";
  color?: string;
  /** 0..1: panah tumbuh dari pangkal (animasikan dengan `pop`/`ramp`). */
  grow?: number;
  /** Jari-jari batang. */
  thickness?: number;
};

/** Panah gaya 3D. `<ForceArrow from={[0, 3, 0]} to={[0, 1, 0]} kind="load" grow={pop(frame, f)} />` */
export const ForceArrow = ({ from, to, kind = "load", color, grow = 1, thickness = 0.07 }: ForceArrowProps) => {
  const delta = new Vector3(to[0] - from[0], to[1] - from[1], to[2] - from[2]);
  const full = delta.length();
  const length = full * Math.max(0, grow);
  if (length < 0.02 || full === 0) return null;
  const head = Math.min(thickness * 5, length * 0.5);
  const tint = color ?? (kind === "load" ? NATURE.load : NATURE.fix);
  const material = <meshStandardMaterial color={tint} emissive={tint} emissiveIntensity={0.45} roughness={0.7} fog={false} />;
  return (
    <group position={[from[0], from[1], from[2]]} quaternion={new Quaternion().setFromUnitVectors(UP, delta.divideScalar(full))}>
      <mesh position={[0, (length - head) / 2, 0]}>
        <cylinderGeometry args={[thickness, thickness, length - head, 10]} />
        {material}
      </mesh>
      <mesh position={[0, length - head / 2, 0]}>
        <coneGeometry args={[thickness * 2.5, head, 12]} />
        {material}
      </mesh>
    </group>
  );
};

type BlobShadowProps = { position?: Vec3; radius?: number | readonly [number, number]; opacity?: number };

/** Bayangan kontak bulat lembut di tanah (benda melayang/jatuh: kecilkan & pudarkan sesuai tinggi). */
export const BlobShadow = ({ position = [0, 0, 0], radius = 0.5, opacity = 0.22 }: BlobShadowProps) => {
  const [rx, rz] = typeof radius === "number" ? [radius, radius] : radius;
  return (
    <mesh position={[position[0], position[1] + 0.012, position[2]]} rotation={[-Math.PI / 2, 0, 0]} scale={[rx, rz, 1]}>
      <circleGeometry args={[1, 18]} />
      <meshBasicMaterial color="#3a2c22" transparent opacity={opacity} depthWrite={false} />
    </mesh>
  );
};

type PuffsProps = {
  /** Titik sumber. */
  at: Vec3;
  /** Frame mulai (mis. `sfxFrame(...)`). */
  from: number;
  count?: number;
  color?: string;
  /** Jarak sebar mendatar. */
  spread?: number;
  /** Tinggi lontaran. */
  rise?: number;
  /** > 0 = butir jatuh lagi (cipratan air/lumpur, serpihan); 0 = mengambang naik (debu/asap). */
  gravity?: number;
  /** Umur tiap butir (frame). */
  frames?: number;
  size?: number;
  seed?: string;
};

/**
 * Semburan butir yang menyebar lalu mengecil hilang: debu, asap, cipratan, serpihan.
 * `<Puffs at={[0, 0.1, 2]} from={sfxFrame(beats, 1, "splash")} color={NATURE.mud} gravity={1} rise={1.4} />`
 */
export const Puffs = ({ at, from, count = 9, color = "#e9dfcd", spread = 0.9, rise = 0.5, gravity = 0, frames = 26, size = 0.22, seed = "puff" }: PuffsProps) => {
  const frame = useCurrentFrame();
  if (frame < from || frame > from + frames * 1.3) return null;
  return (
    <Instances
      count={count}
      animated
      place={(i) => {
        const r = (k: string) => random(`${seed}-${k}-${i}`);
        const t = (frame - from) / (frames * (0.7 + r("life") * 0.6));
        if (t <= 0 || t >= 1) return null;
        const angle = r("a") * Math.PI * 2;
        const reach = spread * (0.35 + r("d") * 0.65) * EASE.out(t);
        const height = rise * (0.5 + r("h") * 0.5);
        const y = gravity > 0 ? height * 4 * t * (1 - t * gravity) : height * EASE.out(t);
        return {
          position: [at[0] + Math.cos(angle) * reach, Math.max(0, at[1] + y), at[2] + Math.sin(angle) * reach],
          scale: size * (0.5 + r("s") * 0.7) * Math.sin(Math.min(1, t * 1.15) * Math.PI) ** 0.6,
        };
      }}
    >
      <icosahedronGeometry args={[1, 1]} />
      <meshStandardMaterial color={color} roughness={1} flatShading />
    </Instances>
  );
};

type RainProps = {
  /** Pusat area hujan di tanah. */
  position?: Vec3;
  area?: readonly [number, number];
  /** Tinggi asal tetes. */
  top?: number;
  count?: number;
  /** 0..1 kelebatan (animasikan untuk hujan yang datang/reda). */
  strength?: number;
  color?: string;
};

/**
 * Hujan: garis tetes ber-instancing yang jatuh miring. Tetes yang terlalu dekat lensa otomatis dibuang (kalau
 * tidak, ia tampak sebagai balok raksasa). `<Rain position={[0, 0, 0]} area={[14, 18]} strength={ramp(frame, a, a + 15)} />`
 */
export const Rain = ({ position = [0, 0, 0], area = [14, 16], top = 9, count = 260, strength = 1, color = "#dfeef5" }: RainProps) => {
  const frame = useCurrentFrame();
  const camera = useThree((s) => s.camera);
  const drops = useMemo(
    () => Array.from({ length: count }, (_, i) => ({ x: random(`rain-x-${i}`) - 0.5, z: random(`rain-z-${i}`) - 0.5, offset: random(`rain-o-${i}`), speed: 0.045 + random(`rain-v-${i}`) * 0.02 })),
    [count],
  );
  const shown = Math.round(count * clamp01(strength));
  if (shown === 0) return null;
  return (
    <group position={[position[0], position[1], position[2]]}>
      <Instances
        count={count}
        animated
        place={(i) => {
          if (i >= shown) return null;
          const drop = drops[i];
          const fall = (drop.offset + frame * drop.speed) % 1;
          const x = drop.x * area[0] - fall * 1.2;
          const y = top * (1 - fall);
          const z = drop.z * area[1];
          // `place` dipanggil setelah kamera frame ini disetel (layout effect Stage3D berjalan lebih dulu).
          const near = Math.hypot(position[0] + x - camera.position.x, position[1] + y - camera.position.y, position[2] + z - camera.position.z) < 3.5;
          return near ? null : { position: [x, y, z], scale: [0.016, 0.55, 0.016], rotation: [0, 0, -0.13] };
        }}
      >
        <boxGeometry />
        <meshBasicMaterial color={color} transparent opacity={0.7} depthWrite={false} side={DoubleSide} />
      </Instances>
    </group>
  );
};

/* ---------- Kendaraan ---------- */

type ScooterProps = {
  /** Titik tanah tepat di bawah jok. */
  position?: Vec3;
  rotationY?: number;
  /** Rotasi penuh [x, y, z] (oleng/terguling); menggantikan `rotationY`. */
  rotation?: Vec3;
  scale?: number;
  color?: string;
  /** Putaran roda (rad), mis. `jarakTempuh / 0.21`. */
  wheelSpin?: number;
  /** Pengendara: `<Character pose="ride" blob={false} />` (ikut miring bersama motor). */
  children?: ReactNode;
};

/** Skuter low-poly menghadap +Z; jok tepat di atas `position`, pas dengan pose `ride`. */
export const Scooter = ({ position = [0, 0, 0], rotationY = 0, rotation, scale = 1, color = "#5fa8a0", wheelSpin = 0, children }: ScooterProps) => (
  <group position={[position[0], position[1], position[2]]} rotation={rotation ? [rotation[0], rotation[1], rotation[2]] : [0, rotationY, 0]} scale={scale}>
    {[0.72, -0.34].map((z) => (
      <group key={z} position={[0, 0.21, z]} rotation={[wheelSpin, 0, 0]}>
        <mesh castShadow rotation={[0, 0, Math.PI / 2]}>
          <cylinderGeometry args={[0.21, 0.21, 0.12, 12]} />
          <Clay color="#2b2a2e" />
        </mesh>
        <mesh rotation={[0, 0, Math.PI / 2]}>
          <cylinderGeometry args={[0.1, 0.1, 0.14, 6]} />
          <Clay color={NATURE.concrete} />
        </mesh>
      </group>
    ))}
    {/* Bodi belakang + jok */}
    <mesh castShadow position={[0, 0.34, -0.22]} scale={[1, 1, 1.5]}>
      <icosahedronGeometry args={[0.24, 1]} />
      <Clay color={color} />
    </mesh>
    <mesh castShadow position={[0, 0.5, -0.12]}>
      <boxGeometry args={[0.3, 0.09, 0.62]} />
      <Clay color={NATURE.woodDark} />
    </mesh>
    {/* Pijakan + tameng depan */}
    <mesh castShadow position={[0, 0.2, 0.3]}>
      <boxGeometry args={[0.34, 0.07, 0.5]} />
      <Clay color={color} />
    </mesh>
    <mesh castShadow position={[0, 0.5, 0.58]} rotation={[-0.28, 0, 0]}>
      <boxGeometry args={[0.38, 0.7, 0.1]} />
      <Clay color={color} />
    </mesh>
    <mesh castShadow position={[0, 0.36, 0.76]} rotation={[0.5, 0, 0]} scale={[0.6, 1, 1]}>
      <cylinderGeometry args={[0.24, 0.24, 0.16, 10, 1, false, 0, Math.PI]} />
      <Clay color={color} side={DoubleSide} />
    </mesh>
    {/* Setang + lampu */}
    <mesh castShadow position={[0, 0.92, 0.5]} rotation={[-0.28, 0, 0]}>
      <cylinderGeometry args={[0.035, 0.035, 0.34, 6]} />
      <Clay color="#2b2a2e" />
    </mesh>
    <mesh castShadow position={[0, 1.07, 0.46]} rotation={[0, 0, Math.PI / 2]}>
      <cylinderGeometry args={[0.03, 0.03, 0.66, 6]} />
      <Clay color="#2b2a2e" />
    </mesh>
    <mesh position={[0, 0.86, 0.63]} scale={[1, 1, 0.5]}>
      <icosahedronGeometry args={[0.09, 1]} />
      <meshStandardMaterial color="#fff7d6" emissive="#ffe9a8" emissiveIntensity={0.6} roughness={0.6} />
    </mesh>
    {children}
  </group>
);

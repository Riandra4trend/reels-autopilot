import type { ReactNode } from "react";
import { useCurrentFrame } from "remotion";
import {
  anticipate,
  Arrow,
  Burst,
  Callout,
  Character,
  Chip,
  Clay,
  Cloud,
  drop,
  EASE,
  expressionAt,
  FACES,
  Fence,
  ForceArrow,
  Grass,
  Ground,
  hop,
  House,
  Instances,
  lerp,
  mixColor,
  mixFace,
  mixPose,
  NATURE,
  pop,
  poseAt,
  POSES,
  Puffs,
  pulse,
  Rain,
  ramp,
  Rock,
  Scooter,
  settle,
  sfxFrame,
  shake,
  squash,
  Stage3D,
  Strip,
  travel,
  Tree,
  walkPhase,
  walkPose,
  wordFrame,
  type Face,
  type Pose,
  type Shot,
  type Vec3,
  type VisualProps,
} from "../kit";

/*
 * Contoh engine agent gaya "bikin dari nol": SATU dunia (rumah — jalan — warung) yang berubah di tempat dari jalan
 * tanah → lapis pondasi → aspal → punggung jalan + selokan, dengan maskot yang memerankan tiap kalimat.
 * Semua momen diikat ke `wordFrame`/`sfxFrame`, jadi tetap sinkron berapa pun durasi narasinya.
 *
 * Susunan file (untuk video 10 babak, pecah per bagian ke file sendiri):
 *   1. dunia & timeline   2. properti kecil   3. pemandangan diam   4. jalan yang berevolusi
 *   5. maskot per babak   6. kamera           7. overlay per babak  8. Visual
 */

/* ---------- 1. Dunia & timeline ---------- */

/** Setengah lebar jalan; jalan membentang sepanjang sumbu Z dari FAR_Z (rumah) ke CUT_Z. */
const HALF = 1.3;
/** Arah hadap maskot saat bekerja: serong ke kamera supaya alat di depannya tidak menutupi wajah. */
const HERO_TURN = 0.75;
/** Muka potongan tanah: dunia berakhir di z ini dan memperlihatkan lapisannya ke kamera. */
const CUT_Z = 3;
const FAR_Z = -70;
/** Permukaan lapis pondasi; aspal duduk di atasnya. */
const BASE_TOP = 0.06;
const BASE_DEPTH = 0.42;
const ASPHALT = 0.14;
const ASPHALT_LOOSE = 0.22;
const ROAD_TOP = BASE_TOP + ASPHALT;
/** Kemiringan tiap sisi punggung jalan (dilebihkan supaya terbaca). */
const CROWN_ANGLE = 0.11;
const CROWN_RISE = HALF * Math.sin(CROWN_ANGLE);
/** Jarak antar hantaman alat tumbuk (frame). */
const POUND = 11;
const PARKING: Vec3 = [2.75, 0, -1.2];

const timeline = ({ beats, followCardFrom, durationInFrames }: VisualProps) => {
  const word = (beat: number, needle: string) => wordFrame(beats, beat, needle);
  return {
    // Babak 0 — jalan tanah
    thud: sfxFrame(beats, 0, "thud"),
    tanah: word(0, "tanah"),
    punya: word(0, "kamu udah"),
    jalan: sfxFrame(beats, 0, "pop"),
    // Babak 1 — becek → lapis pondasi
    b1: beats[1].from,
    hujan: word(1, "hujan"),
    lumpur: word(1, "lumpur"),
    motor: word(1, "Motormu"),
    selip: word(1, "selip"),
    nyungsep: sfxFrame(beats, 1, "splash"),
    // "jadi" juga muncul di "tanahnya jadi lumpur" → pakai frasa supaya kena kata yang benar.
    jadi1: word(1, "Jadi tanahnya"),
    batu: sfxFrame(beats, 1, "click"),
    padat: word(1, "dipadatkan"),
    namanya1: word(1, "Ini namanya"),
    pondasi: sfxFrame(beats, 1, "ding"),
    // Babak 2 — berdebu → lapis aspal
    b2: beats[2].from,
    goyang: sfxFrame(beats, 2, "fail"),
    debu: word(2, "debunya"),
    jadi2: word(2, "Jadi"),
    tuang: word(2, "tuang"),
    panas: word(2, "panas"),
    gilas: sfxFrame(beats, 2, "whoosh"),
    rata: word(2, "rata"),
    namanya2: word(2, "Ini namanya"),
    aspal: sfxFrame(beats, 2, "ding"),
    // Babak 3 — menggenang → punggung jalan + selokan
    b3: beats[3].from,
    genang: word(3, "menggenang"),
    bolong: sfxFrame(beats, 3, "crack"),
    jadi3: word(3, "Jadi"),
    tengah: word(3, "tengah"),
    tinggi: word(3, "tinggi"),
    air: word(3, "biar air"),
    selokan: sfxFrame(beats, 3, "pop"),
    // Babak 4 — selamat
    b4: beats[4].from,
    selamat: sfxFrame(beats, 4, "success"),
    raya: word(4, "jalan raya"),
    follow: followCardFrom,
    end: durationInFrames,
  };
};
type Timeline = ReturnType<typeof timeline>;

/** Hantaman alat tumbuk berulang: hantaman ke-k mendarat di `first + k·POUND`. `lift` 0 = menyentuh tanah. */
const pound = (frame: number, first: number, count: number) => {
  const since = frame - first;
  const done = since >= (count - 1) * POUND;
  const index = done ? count - 1 : Math.floor(since / POUND);
  const phase = done ? 0 : (since - index * POUND) / POUND;
  // Naik pelan (60% siklus), lalu dihantam cepat.
  const lift = phase < 0.6 ? EASE.out(phase / 0.6) : 1 - EASE.in((phase - 0.6) / 0.4);
  return { index, phase, lift, lastHit: first + (count - 1) * POUND, hit: first + index * POUND };
};

/** Babak 0: 8 hantaman; yang ke-3 jatuh tepat di SFX "thud". Maskot maju selangkah tiap hantaman. */
const firstPound = (t: Timeline) => t.thud - 2 * POUND;
const heroZ0 = (frame: number, t: Timeline) => {
  const { index, phase } = pound(frame, firstPound(t), 8);
  return -0.75 + (index + 1 + EASE.inOut(Math.min(1, phase / 0.55))) * 0.28;
};

const rollerZ = (frame: number, t: Timeline) =>
  lerp(lerp(-15, 2, ramp(frame, t.gilas - 14, t.rata + 8, EASE.out)), -22, ramp(frame, t.namanya2 - 8, t.aspal + 16));

/** Keadaan jalan pada `frame` — satu sumber kebenaran untuk geometri, maskot, dan overlay. */
const roadAt = (frame: number, t: Timeline) => {
  const crown = anticipate(frame, t.tengah, t.tinggi + 4, 0.22);
  return {
    /** Ujung depan jalur tanah yang sudah diratakan. */
    pathFront: lerp(heroZ0(frame, t) + 0.85, CUT_Z, ramp(frame, t.punya, t.punya + 14)),
    mud: ramp(frame, t.lumpur - 6, t.lumpur + 14),
    /** 0..1 lapis pondasi: naik sepertiga tiap hantaman. */
    base: [0, 1, 2].reduce((sum, k) => sum + settle(frame, t.padat + k * POUND, 0, 1 / 3, 0.5), 0),
    /** 0..1 aspal dituang dari dekat kamera ke kejauhan. */
    pour: ramp(frame, t.tuang + 2, t.tuang + 30, EASE.out),
    /** Aspal di belakang z ini sudah digilas. */
    rolledTo: frame < t.gilas - 14 ? FAR_Z : lerp(-15, 2, ramp(frame, t.gilas - 14, t.rata + 8, EASE.out)) + 1.15,
    crown,
    /** Tinggi permukaan jalan di garis tengah. */
    ridge: ROAD_TOP + crown * CROWN_RISE,
  };
};

/** Tinggi permukaan jalan di posisi x (ikut naik saat punggung jalan terbentuk). */
const surfaceY = (x: number, crown: number) => ROAD_TOP + crown * Math.sin(CROWN_ANGLE) * Math.max(0, HALF - Math.abs(x));

/* ---------- 2. Properti kecil ---------- */

/** Alat tumbuk. `tip` 0 = berdiri, 1 = rebah ke samping (dilepas setelah kerja selesai supaya tidak menutupi wajah). */
const Tamper = ({ position, tip = 0 }: { position: Vec3; tip?: number }) => (
  <group position={[position[0] + tip * 0.45, position[1] + tip * 0.17, position[2]]} rotation={[0, 0, -tip * 1.45]}>
    <mesh castShadow position={[0, 0.09, 0]}>
      <boxGeometry args={[0.38, 0.18, 0.38]} />
      <Clay color={NATURE.woodDark} />
    </mesh>
    <mesh castShadow position={[0, 0.5, 0]}>
      <cylinderGeometry args={[0.035, 0.035, 0.68, 6]} />
      <Clay color={NATURE.wood} />
    </mesh>
    <mesh castShadow position={[0, 0.82, 0]} rotation={[0, 0, Math.PI / 2]}>
      <cylinderGeometry args={[0.032, 0.032, 0.62, 6]} />
      <Clay color={NATURE.wood} />
    </mesh>
  </group>
);

type RollerProps = { position: Vec3; spin: number; scale?: Vec3; children?: ReactNode };

/** Mesin gilas mini: drum depan selebar jalan; pengendara (children) duduk di jok. */
const Roller = ({ position, spin, scale = [1, 1, 1], children }: RollerProps) => (
  <group position={[position[0], position[1], position[2]]} scale={[scale[0], scale[1], scale[2]]}>
    <group position={[0, 0.5, 0.75]} rotation={[spin, 0, 0]}>
      <mesh castShadow rotation={[0, 0, Math.PI / 2]}>
        <cylinderGeometry args={[0.5, 0.5, 2.3, 16]} />
        <Clay color={NATURE.steel} />
      </mesh>
      {/* Palang di sisi drum supaya putarannya terlihat. */}
      {[1.16, -1.16].map((x) => (
        <mesh key={x} position={[x, 0, 0]}>
          <boxGeometry args={[0.04, 0.82, 0.16]} />
          <Clay color={NATURE.ink} />
        </mesh>
      ))}
    </group>
    <mesh castShadow position={[0, 0.82, -0.45]}>
      <boxGeometry args={[1.5, 0.6, 1.25]} />
      <Clay color="#f08c2e" />
    </mesh>
    <mesh castShadow position={[0, 0.72, 0.3]}>
      <boxGeometry args={[2.5, 0.12, 0.5]} />
      <Clay color="#d9731c" />
    </mesh>
    <mesh castShadow position={[0, 1.17, -0.55]}>
      <boxGeometry args={[0.62, 0.12, 0.5]} />
      <Clay color={NATURE.woodDark} />
    </mesh>
    {[0.86, -0.86].map((x) => (
      <mesh key={x} castShadow position={[x, 0.38, -0.7]} rotation={[spin * 1.3, 0, Math.PI / 2]}>
        <cylinderGeometry args={[0.38, 0.38, 0.26, 10]} />
        <Clay color="#2b2a2e" />
      </mesh>
    ))}
    <mesh castShadow position={[0, 1.45, 0.02]} rotation={[-0.2, 0, 0]}>
      <cylinderGeometry args={[0.04, 0.04, 0.72, 6]} />
      <Clay color="#2b2a2e" />
    </mesh>
    <mesh castShadow position={[0, 1.8, -0.04]} rotation={[0, 0, Math.PI / 2]}>
      <cylinderGeometry args={[0.035, 0.035, 0.66, 6]} />
      <Clay color="#2b2a2e" />
    </mesh>
    <group position={[0, 0.9, -0.55]}>{children}</group>
  </group>
);

/* ---------- 3. Pemandangan diam ---------- */

const Scenery = () => (
  <>
    <Ground position={[0, 0, CUT_Z - 200]} size={[400, 400]} cutaway pebbles={110} pebbleSpan={14} />
    <Rock position={[-46, -5, -120]} scale={[80, 30, 40]} color={NATURE.grassDark} seed={2} />
    <Rock position={[52, -6, -140]} scale={[90, 36, 40]} color={NATURE.leaf} seed={5} />

    <House position={[-3.7, 0, -12]} rotationY={0.5} />
    <Fence from={[-5.9, -9.4]} to={[-2.1, -10.6]} color={NATURE.roadLine} />
    <House position={[3.7, 0, -4.4]} kind="warung" rotationY={-0.55} />

    <Grass position={[-7.2, 0, -5]} area={[9, 15]} count={520} keep={(x, z) => Math.hypot(x + 7.2 + 3.7, z - 5 + 12) > 2.3} seed="kiri" />
    <Grass position={[7.6, 0, -11]} area={[9, 14]} count={420} keep={(x, z) => Math.hypot(x + 7.6 - 3.7, z - 11 + 4.4) > 2.4} seed="kanan" />

    <Tree position={[-2.7, 0, -18]} scale={1.25} seed={1} />
    <Tree position={[-8.2, 0, -14]} kind="pine" scale={1.4} seed={2} />
    <Tree position={[2.9, 0, -15]} scale={1.05} seed={3} />
    <Tree position={[6.4, 0, -21]} kind="pine" scale={1.5} seed={4} />
    <Tree position={[-5.2, 0, -1.6]} scale={0.95} seed={5} />
    <Tree position={[7.2, 0, -1.5]} kind="pine" scale={1.1} seed={6} />
    <Tree position={[-12, 0, -30]} scale={1.6} seed={7} />
    <Tree position={[10, 0, -34]} scale={1.7} seed={8} />
    <Rock position={[-2.4, 0, 1.9]} scale={0.42} seed={3} />
    <Rock position={[-2.9, 0, 2.3]} scale={0.26} seed={6} />
    <Rock position={[4.6, 0, 0.9]} scale={0.5} seed={9} />

    <Cloud position={[-9, 12, -46]} scale={2.6} seed={1} />
    <Cloud position={[7, 15, -60]} scale={3.2} seed={2} speed={0.003} />
    <Cloud position={[-2, 18, -80]} scale={4} seed={3} speed={0.002} />
  </>
);

/* ---------- 4. Jalan yang berevolusi ---------- */

const STONES = 44;

/** Batu ke-i: tempat mendarat + frame mendarat (batu pertama tepat di SFX "click"). */
const stoneAt = (i: number, t: Timeline) => {
  const r = (k: number) => (Math.sin(i * 12.9898 + k * 78.233) * 43758.5453) % 1;
  const u = Math.abs(r(1));
  const v = Math.abs(r(2));
  return {
    x: i === 0 ? 0.35 : (u - 0.5) * 2.2,
    z: i === 0 ? 1.7 : lerp(-7.5, 2.7, v),
    size: 0.17 + Math.abs(r(3)) * 0.12,
    land: t.batu + Math.round(i * 1.3),
    turn: Math.abs(r(4)) * 6,
  };
};

type HalfProps = { side: 1 | -1; t: Timeline };

/** Satu sisi badan jalan (pondasi + aspal + genangan), berengsel di tepi luar supaya bisa miring jadi punggung jalan. */
const RoadHalf = ({ side, t }: HalfProps) => {
  const frame = useCurrentFrame();
  const road = roadAt(frame, t);
  const near = CUT_Z + 0.03;
  const pourFront = lerp(near, FAR_Z, road.pour);
  const rolled = Math.min(near, road.rolledTo);
  const slab = (from: number, to: number, thickness: number, color: string) =>
    to - from > 0.01 ? (
      <mesh receiveShadow castShadow position={[-side * (HALF / 2), thickness / 2, (from + to) / 2]}>
        <boxGeometry args={[HALF + 0.012, thickness, to - from]} />
        <Clay color={color} />
      </mesh>
    ) : null;

  // Genangan: muncul saat "menggenang", meluncur ke tepi saat air diarahkan ke selokan.
  const drain = ramp(frame, t.air, t.selokan + 10);
  const puddles = (side === 1 ? [[0.75, 0.9, 0.42], [0.5, -1.6, 0.34]] : [[0.85, -0.4, 0.4], [0.6, 1.9, 0.3], [0.7, -3.1, 0.36]]).map(
    ([fromEdge, z, radius], i) => {
      const grow = pop(frame, t.genang + i * 5 + (side === 1 ? 0 : 3), 0.5) * (1 - drain);
      return grow > 0.01 ? (
        <mesh key={i} position={[-side * lerp(fromEdge, 0.05, drain), ASPHALT + 0.006, z]} rotation={[-Math.PI / 2, 0, 0]} scale={[radius * grow * (1 + Math.sin(frame / 9 + i) * 0.04), radius * grow * 0.8, 1]}>
          <circleGeometry args={[1, 16]} />
          <meshStandardMaterial color={NATURE.water} roughness={0.25} transparent opacity={0.88} />
        </mesh>
      ) : null;
    },
  );

  // Lubang (sisi kanan): meletup tepat di SFX "crack", ditambal saat solusi dimulai.
  const hole = pop(frame, t.bolong, 1) * (1 - ramp(frame, t.jadi3 + 2, t.jadi3 + 10));
  const patch = pop(frame, t.jadi3 + 6, 0.7);

  return (
    <group position={[side * HALF, BASE_TOP, 0]} rotation={[0, 0, -side * road.crown * CROWN_ANGLE]}>
      {road.base > 0.01 ? (
        <>
          <mesh receiveShadow position={[-side * (HALF / 2), (-BASE_DEPTH * road.base) / 2, (near + FAR_Z) / 2]}>
            <boxGeometry args={[HALF + 0.012, BASE_DEPTH * road.base, near - FAR_Z]} />
            <Clay color={NATURE.gravel} />
          </mesh>
          {/* Butir kerikil di muka potongan. */}
          <Instances
            count={16}
            animated
            place={(i) => {
              const depth = 0.05 + ((i * 0.37) % 1) * (BASE_DEPTH - 0.1);
              return depth > BASE_DEPTH * road.base - 0.03
                ? null
                : { position: [-side * (0.08 + ((i * 0.618) % 1) * (HALF - 0.16)), -depth, near + 0.004], scale: [0.028 + (i % 3) * 0.01, 0.02, 0.01], rotation: [0, 0, i], color: i % 2 ? "#8e877b" : "#d8d0c2" };
            }}
          >
            <icosahedronGeometry args={[1, 0]} />
            <meshBasicMaterial color="#ffffff" />
          </Instances>
        </>
      ) : null}
      {slab(pourFront, rolled, ASPHALT, NATURE.asphalt)}
      {slab(Math.max(pourFront, rolled), near, ASPHALT_LOOSE, NATURE.asphaltFresh)}
      {puddles}
      {side === 1 && (hole > 0.01 || patch > 0.01) ? (
        <group position={[-0.95, ASPHALT + 0.008, 1.0]} rotation={[-Math.PI / 2, 0, 0]}>
          {hole > 0.01 ? (
            <group scale={hole}>
              <mesh rotation={[0, 0, 0.4]}>
                <circleGeometry args={[0.36, 7]} />
                <meshBasicMaterial color="#1b191a" />
              </mesh>
              <mesh position={[0.02, -0.02, 0.002]} rotation={[0, 0, 1.1]}>
                <circleGeometry args={[0.22, 6]} />
                <meshBasicMaterial color={NATURE.gravel} />
              </mesh>
              {[0.3, 2.2, 4.1, 5.3].map((angle) => (
                <mesh key={angle} position={[Math.cos(angle) * 0.5, Math.sin(angle) * 0.5, 0.001]} rotation={[0, 0, angle]}>
                  <planeGeometry args={[0.36, 0.03]} />
                  <meshBasicMaterial color="#1b191a" />
                </mesh>
              ))}
            </group>
          ) : null}
          {patch > 0.01 ? (
            <mesh position={[0, 0, 0.003]} rotation={[0, 0, 0.2]} scale={patch}>
              <planeGeometry args={[0.95, 0.85]} />
              <meshBasicMaterial color={NATURE.asphaltFresh} />
            </mesh>
          ) : null}
        </group>
      ) : null}
    </group>
  );
};

const DITCH_X = HALF + 0.34;

const Ditch = ({ side, t }: HalfProps) => {
  const frame = useCurrentFrame();
  const land = t.selokan + (side === 1 ? 0 : 5);
  if (frame < land - 9) return null;
  const length = CUT_Z + 0.06 - FAR_Z;
  const z = (CUT_Z + 0.06 + FAR_Z) / 2;
  const [sx, sy] = squash(frame, land, 0.35, 14);
  return (
    <group position={[side * DITCH_X, drop(frame, land, 3, 9), 0]} scale={[sx, sy, 1]}>
      {[0.24, -0.24].map((x) => (
        <mesh key={x} castShadow receiveShadow position={[x, -0.19, z]}>
          <boxGeometry args={[0.09, 0.54, length]} />
          <Clay color={NATURE.concrete} />
        </mesh>
      ))}
      <mesh position={[0, -0.42, z]}>
        <boxGeometry args={[0.5, 0.09, length]} />
        <Clay color={NATURE.concrete} />
      </mesh>
      <mesh position={[0, -0.17, z]} scale={[1, ramp(frame, land + 4, land + 22), 1]}>
        <boxGeometry args={[0.4, 0.42, length - 0.02]} />
        <meshStandardMaterial color={NATURE.water} roughness={0.3} />
      </mesh>
      {/* Buih yang hanyut ke arah kamera: tanda airnya mengalir. */}
      <Instances
        count={9}
        animated
        place={(i) => (frame < land + 16 ? null : { position: [((i % 3) - 1) * 0.1, 0.045, (((i / 9 + frame * 0.011) % 1) - 0.86) * 16], scale: [0.07, 0.01, 0.2] })}
      >
        <boxGeometry />
        <meshBasicMaterial color={NATURE.foam} />
      </Instances>
    </group>
  );
};

const Road = ({ t }: { t: Timeline }) => {
  const frame = useCurrentFrame();
  const road = roadAt(frame, t);
  const stonesGone = frame > t.tuang + 30;
  const dashes = 30;
  return (
    <>
      <Strip from={[0, FAR_Z]} to={[0, CUT_Z]} width={HALF * 2} y={0.022} thickness={0.02} color={mixColor(NATURE.path, NATURE.mud, road.mud)} reveal={(road.pathFront - FAR_Z) / (CUT_Z - FAR_Z)} />
      {/* Kubangan lumpur */}
      {road.mud > 0.01 && road.base < 0.9
        ? ([[-0.45, 0.4, 0.5], [0.5, -1.3, 0.42], [-0.15, -3.4, 0.55]] as const).map(([x, z, radius], i) => (
            <mesh key={i} position={[x, 0.03, z]} rotation={[-Math.PI / 2, 0, 0]} scale={[radius * pop(frame, t.lumpur - 4 + i * 4, 0.4), radius * 0.7 * pop(frame, t.lumpur - 4 + i * 4, 0.4), 1]}>
              <circleGeometry args={[1, 14]} />
              <meshStandardMaterial color="#573b2a" roughness={0.25} />
            </mesh>
          ))
        : null}
      {/* Batu berjatuhan, lalu gepeng ditumbuk jadi lapis pondasi. */}
      {frame >= t.batu - 12 && !stonesGone ? (
        <Instances
          count={STONES}
          animated
          castShadow
          receiveShadow
          place={(i) => {
            const stone = stoneAt(i, t);
            if (frame < stone.land - 10) return null;
            const flat = 1 - 0.78 * road.base;
            const rattle = Math.abs(shake(frame, t.goyang - 10 + (i % 6) * 3, 0.07, 34, i));
            const [sx, sy] = squash(frame, stone.land, 0.35, 10);
            return {
              position: [stone.x, stone.size * 0.4 * flat + drop(frame, stone.land, 4.5, 10) + rattle, stone.z],
              scale: [stone.size * sx, stone.size * 0.8 * sy * flat, stone.size * sx],
              rotation: [0, stone.turn, 0],
              color: i % 3 === 0 ? NATURE.rock : i % 3 === 1 ? NATURE.gravel : NATURE.stone,
            };
          }}
        >
          <icosahedronGeometry args={[1, 0]} />
          <Clay color="#ffffff" />
        </Instances>
      ) : null}
      <RoadHalf side={1} t={t} />
      <RoadHalf side={-1} t={t} />
      <Ditch side={1} t={t} />
      <Ditch side={-1} t={t} />
      {/* Air lari dari punggung jalan ke tepi. */}
      {[2.55, 0.7, -1.2].flatMap((z, i) =>
        ([1, -1] as const).map((side) => (
          <ForceArrow
            key={`${z}-${side}`}
            kind="fix"
            from={[side * 0.16, road.ridge + 0.34, z]}
            to={[side * (HALF + 0.22), ROAD_TOP + 0.2, z]}
            grow={pop(frame, t.air + i * 3 + (side === 1 ? 0 : 2), 0.6) * (1 - ramp(frame, t.b4 + 14, t.b4 + 24))}
            thickness={0.05}
          />
        )),
      )}
      {/* Marka jalan muncul berurutan di babak terakhir. */}
      {frame >= t.raya - 14 ? (
        <Instances
          count={dashes}
          animated
          place={(i) => {
            const grow = pop(frame, t.raya - 12 + i * 1.5, 0.7);
            return grow <= 0 ? null : { position: [0, road.ridge + 0.012, 2.3 - i * 1.7], scale: [0.12, 0.012, 0.85 * grow] };
          }}
        >
          <boxGeometry />
          <Clay color={NATURE.roadLine} />
        </Instances>
      ) : null}
    </>
  );
};

/* ---------- 5. Maskot per babak ---------- */

const poundPose = (lift: number): Pose => ({
  ...POSES.stand,
  lean: lerp(0.5, 0.1, lift),
  head: [lerp(-0.12, -0.3, lift), 0, 0],
  armL: [lerp(0.72, 1.15, lift), 0.02, lerp(0.4, 0.9, lift), 0],
  armR: [lerp(0.72, 1.15, lift), 0.02, lerp(0.4, 0.9, lift), 0],
  legL: [0.3, 0.1, lerp(0.6, 0.15, lift)],
  legR: [-0.25, 0.1, lerp(0.4, 0.05, lift)],
});

type PounderProps = { first: number; count: number; position: Vec3; rotationY: number; after: Pose; face: Face; jump?: number };

/** Maskot + alat tumbuk yang dihantamkan `count` kali mulai `first`; setelah selesai berdiri di samping alatnya. */
const Pounder = ({ first, count, position, rotationY, after, face, jump = 0 }: PounderProps) => {
  const frame = useCurrentFrame();
  const { lift, lastHit, hit } = pound(frame, first, count);
  const working = poundPose(lift);
  return (
    <group position={[position[0], position[1], position[2]]} rotation={[0, rotationY, 0]}>
      <Character position={[0, jump, 0]} pose={poseAt(frame, [[lastHit + 2, working], [lastHit + 4, after, 9]])} expression={face} squash={squash(frame, hit, 0.1, 9)} />
      <Tamper position={[0, frame > lastHit ? 0 : lift * 0.3, 0.62]} tip={settle(frame, lastHit + 5, 0, 1, 0.6)} />
      {Array.from({ length: count }, (_, k) => (
        <Puffs key={k} at={[0, 0.06, 0.6]} from={first + k * POUND} count={6} spread={0.7} rise={0.3} size={0.12} frames={16} color="#e3cfae" seed={`tumbuk-${k}`} />
      ))}
    </group>
  );
};

const Hero = ({ t }: { t: Timeline }) => {
  const frame = useCurrentFrame();
  const road = roadAt(frame, t);

  /* Babak 0: meratakan tanah, lalu bersorak saat "jalan". */
  if (frame < t.b1) {
    const celebrate: Pose = frame >= t.jalan ? POSES.cheer : POSES.stand;
    return (
      <Pounder
        first={firstPound(t)}
        count={8}
        position={[0.3, 0, heroZ0(frame, t)]}
        rotationY={HERO_TURN}
        after={celebrate}
        face={expressionAt(frame, [[0, mixFace(FACES.smile, FACES.strain, 1 - pound(frame, firstPound(t), 8).lift)], [t.punya - 6, "smile"], [t.jalan, "happy", 3]])}
        jump={hop(frame, t.jalan, 0.4, 13)}
      />
    );
  }

  /* Babak 1a: kehujanan, kaki terbenam lumpur. */
  const spot: Vec3 = [0.3, 0, heroZ0(t.b1, t)];
  if (frame < t.motor) {
    const stuck = ramp(frame, t.lumpur - 4, t.lumpur + 8);
    return (
      <>
        <Character
          position={[spot[0], -0.07 * stuck, spot[2]]}
          rotationY={HERO_TURN + Math.sin(frame / 5) * 0.12 * stuck}
          pose={poseAt(frame, [[t.b1, "cheer"], [t.b1 + 4, "stand"], [t.hujan - 4, "shrug"], [t.lumpur, mixPose(POSES.stand, POSES.crouch, 0.35)]])}
          expression={expressionAt(frame, [[t.b1, "happy"], [t.b1 + 8, "smile"], [t.hujan - 8, "worried"], [t.lumpur + 2, "sad"]])}
          look={frame < t.lumpur - 4 ? [1.5, 9, 6] : [0.6, 0.7, spot[2] + 4]}
        />
        <group position={[spot[0], 0, spot[2]]} rotation={[0, HERO_TURN, 0]}>
          <Tamper position={[0, 0, 0.62]} tip={1} />
        </group>
        <Puffs at={[spot[0], 0.05, spot[2]]} from={t.lumpur} color={NATURE.mud} gravity={1} rise={0.5} spread={0.7} size={0.12} count={8} seed="becek" />
      </>
    );
  }

  /* Babak 1b: naik skuter, selip, nyungsep tepat di SFX "splash". */
  const launch = t.nyungsep - 8;
  if (frame < t.jadi1 + 10) {
    const ride = travel(frame, [[t.motor, [0, 0.03, -13]], [launch, [0.15, 0.03, -0.4]]], EASE.out);
    const wobble = ramp(frame, t.selip - 4, t.selip + 8);
    const tip = settle(frame, launch, 0, 1, 0.5);
    const righted = ramp(frame, t.jadi1 + 2, t.jadi1 + 16, EASE.inOutBack);
    const flight = ramp(frame, launch, t.nyungsep, EASE.linear);
    const landing: Vec3 = [-0.45, 0, 1.15];
    const rider = (
      <Character
        pose="ride"
        blob={false}
        expression={expressionAt(frame, [[t.motor, "happy"], [t.selip - 3, "worried", 3], [t.selip + 9, "shock", 3]])}
        headTurn={Math.sin(frame * 0.9) * 0.25 * wobble}
      />
    );
    return (
      <>
        <Scooter
          position={[lerp(ride.position[0] + Math.sin(frame * 0.8 - 1) * 0.3 * wobble + tip * 0.85, PARKING[0], righted), 0.03, lerp(ride.position[2] + tip * 0.9, PARKING[2], righted)]}
          rotation={[0, lerp(Math.sin(frame * 0.8) * 0.3 * wobble + tip * 0.9, -0.5, righted), (Math.sin(frame * 0.8 + 1) * 0.2 * wobble - tip * 1.4) * (1 - righted)]}
          wheelSpin={ride.distance / 0.21}
        >
          {frame < launch ? rider : null}
        </Scooter>
        {frame >= launch ? (
          <Character
            position={[lerp(0.15, landing[0], flight), lerp(0.45, 0, flight) + 0.7 * 4 * flight * (1 - flight), lerp(-0.4, landing[2], flight)]}
            rotationY={0.55}
            pose={poseAt(frame, [
              [launch, "fall", 3],
              [t.nyungsep - 3, "faceplant", 3],
              // Kaki menendang-nendang setelah nyungsep, lalu bangun.
              [t.nyungsep + 2, mixPose(POSES.faceplant, { ...POSES.faceplant, legL: POSES.faceplant.legR, legR: POSES.faceplant.legL }, 0.5 + 0.5 * Math.sin(frame / 2.4)), 2],
              [t.jadi1 - 2, "crouch", 8],
            ])}
            expression={expressionAt(frame, [[launch, "shock"], [t.nyungsep + 12, "sad"], [t.jadi1, "worried"]])}
            squash={squash(frame, t.nyungsep, 0.4, 14)}
            blob={flight >= 1}
          />
        ) : null}
        <Puffs at={landing} from={t.nyungsep} color="#a47c58" gravity={1} rise={1.5} spread={1.5} size={0.2} count={16} frames={22} seed="ceprot" />
        <Puffs at={[landing[0], 0, landing[2] + 0.7]} from={t.nyungsep + 1} color="#8a6a4f" gravity={1} rise={1.0} spread={1.0} size={0.13} count={10} frames={18} seed="ceprot2" />
      </>
    );
  }

  const parked = <Scooter position={PARKING} rotationY={-0.5} />;

  /* Babak 1c: menepi, batu berjatuhan, ditumbuk, lalu jongkok menunjuk lapisannya. */
  if (frame < t.b2 + 6) {
    const walk = travel(frame, [[t.jadi1 + 10, [-0.45, 0, 1.15]], [t.jadi1 + 26, [-1.75, 0, 1.3]], [t.padat - 14, [-1.75, 0, 1.3]], [t.padat - 3, [-0.5, BASE_TOP, 1.25]]]);
    const pounding = frame >= t.padat - 3;
    return (
      <>
        {parked}
        {pounding ? (
          <Pounder
            first={t.padat}
            count={3}
            position={walk.position}
            rotationY={0.45}
            after={frame >= t.pondasi ? { ...POSES.crouch, armL: POSES.cheer.armL, head: [-0.35, 0.2, 0] } : frame >= t.namanya1 ? POSES.crouch : POSES.stand}
            face={expressionAt(frame, [[t.padat - 3, "strain"], [t.padat + 2 * POUND + 4, "smile"], [t.pondasi, "happy", 3]])}
          />
        ) : (
          <Character
            position={[walk.position[0], walk.position[1] + hop(frame, t.jadi1 + 10, 0.55, 16) + hop(frame, t.batu, 0.3, 10), walk.position[2]]}
            rotationY={frame < t.padat - 14 ? 0.7 : walk.heading}
            pose={poseAt(frame, [[t.jadi1 + 9, "crouch"], [t.jadi1 + 10, mixPose(POSES.cheer, POSES.fall, 0.5), 5], [t.jadi1 + 24, "stand", 6], [t.batu - 7, "cheer", 7], [t.padat - 14, "walk", 4]])}
            expression={expressionAt(frame, [[t.jadi1 + 10, "worried"], [t.jadi1 + 20, "smile"], [t.batu - 4, "happy"], [t.padat - 14, "smile"]])}
            look={walk.moving ? undefined : [0.3, 2.5, 0]}
          />
        )}
        <Puffs at={[0.35, 0.1, 1.7]} from={t.batu} count={7} spread={0.8} rise={0.4} size={0.16} frames={16} color="#d9cdb8" seed="batu" />
      </>
    );
  }

  /* Babak 2a: skuter di atas batu — bergetar, lalu berdebu. */
  if (frame < t.jadi2) {
    const ride = travel(frame, [[t.b2 + 6, [0.25, BASE_TOP, -11]], [t.debu, [0.25, BASE_TOP, 0.9]]], EASE.out);
    const bumpy = ramp(frame, t.b2 + 8, t.b2 + 14) * (1 - ramp(frame, t.debu - 4, t.debu + 4));
    const cough = pulse(frame, t.debu + 8 + Math.floor(Math.max(0, frame - t.debu - 8) / 13) * 13, 9);
    const coughing = { ...POSES.ride, armR: POSES.think.armR, head: [0.1 + cough * 0.3, 0, 0] } satisfies Pose;
    return (
      <>
        <Scooter
          position={[ride.position[0] + Math.sin(frame * 1.3) * 0.04 * bumpy, BASE_TOP + Math.abs(Math.sin(frame * 1.7)) * 0.08 * bumpy + hop(frame, t.goyang, 0.32, 9), ride.position[2]]}
          rotation={[Math.sin(frame * 2.1) * 0.07 * bumpy - hop(frame, t.goyang, 0.25, 9), 0.08, Math.sin(frame * 1.3) * 0.06 * bumpy]}
          wheelSpin={ride.distance / 0.21}
        >
          <Character
            pose={poseAt(frame, [[t.b2, "ride"], [t.debu + 4, coughing, 6]])}
            blob={false}
            expression={expressionAt(frame, [[t.b2, "smile"], [t.b2 + 12, "strain", 3], [t.debu, "worried"]])}
            squash={squash(frame, t.debu, 0.14, 10)}
          />
        </Scooter>
        {[0, 1, 2, 3, 4].map((k) => {
          const at = t.b2 + 14 + k * 6;
          return <Puffs key={k} at={[0.25, 0.15, travel(at, [[t.b2 + 6, [0, 0, -11]], [t.debu, [0, 0, 0.9]]], EASE.out).position[2] - 0.6]} from={at} color="#dccfb6" spread={0.8} rise={0.6} size={0.2} count={6} seed={`debu-${k}`} />;
        })}
        {[0, 1, 2, 3].map((k) => (
          <Puffs key={`awan-${k}`} at={[0.25 + (k % 2 ? 0.75 : -0.7), 0.15, 0.2 - k * 0.3]} from={t.debu + k * 8} color="#dccfb6" spread={1.1} rise={1.5} size={0.27} count={8} frames={34} seed={`awan-${k}`} />
        ))}
      </>
    );
  }

  /* Babak 2b: menuang aspal panas dari ember. */
  if (frame < t.gilas - 14) {
    const walk = travel(frame, [[t.jadi2, [-2.7, 0, 1.9]], [t.tuang - 12, [-1.5, 0, 1.9]], [t.panas + 8, [-1.5, 0, 1.9]], [t.gilas - 15, [-3.9, 0, 1.9]]]);
    const tip = anticipate(frame, t.tuang - 8, t.tuang + 4, 0.25) * (1 - ramp(frame, t.panas, t.panas + 8));
    const carrying: Pose = { ...(walk.moving ? walkPose(walkPhase(frame)) : POSES.carry), armL: POSES.carry.armL, armR: POSES.carry.armR };
    const pouring: Pose = { ...POSES.carry, lean: 0.12 + tip * 0.22, head: [-0.15, 0, 0], armL: [0.95, 0.14, 0.9 - tip * 0.5, 0], armR: [0.95, 0.14, 0.9 - tip * 0.5, 0] };
    const fleeing = frame >= t.panas + 8;
    return (
      <>
        {parked}
        <group position={[walk.position[0], walk.position[1] + hop(frame, t.panas, 0.3, 9), walk.position[2]]} rotation={[0, fleeing ? walk.heading : Math.PI / 2, 0]}>
          <Character
            pose={poseAt(frame, [[t.jadi2, carrying], [t.tuang - 8, pouring, 3], [t.panas, "fall", 4], [t.panas + 8, "walk", 4]])}
            expression={expressionAt(frame, [[t.jadi2, "smile"], [t.tuang - 8, "strain"], [t.tuang + 8, "happy"], [t.panas - 2, "shock", 3]])}
          />
          {!fleeing ? (
            <group position={[0, 1.02 - tip * 0.1, 0.46 + tip * 0.1]} rotation={[tip * 1.35, 0, 0]}>
              <mesh castShadow position={[0, 0, 0]}>
                <cylinderGeometry args={[0.2, 0.15, 0.3, 9]} />
                <Clay color={NATURE.steel} />
              </mesh>
              <mesh position={[0, 0.152, 0]} rotation={[-Math.PI / 2, 0, 0]}>
                <circleGeometry args={[0.185, 9]} />
                <meshBasicMaterial color={NATURE.asphaltFresh} />
              </mesh>
            </group>
          ) : null}
        </group>
        {/* Aliran aspal dari bibir ember ke jalan. */}
        {frame >= t.tuang && frame < t.panas + 4 ? (
          <mesh position={[-0.82, 0.55, 1.9]} rotation={[0, 0, -0.35]} scale={[1, ramp(frame, t.tuang, t.tuang + 5), 1]}>
            <cylinderGeometry args={[0.07, 0.1, 0.95, 7]} />
            <Clay color={NATURE.asphaltFresh} smooth />
          </mesh>
        ) : null}
        {[0, 1, 2, 3].map((k) => (
          <Puffs key={k} at={[(k % 2 ? 0.5 : -0.4), ASPHALT_LOOSE + BASE_TOP, 1.6 - k * 1.1]} from={t.tuang + 8 + k * 6} color="#f6f1e6" spread={0.5} rise={1.3} size={0.2} count={6} frames={30} seed={`uap-${k}`} />
        ))}
      </>
    );
  }

  /* Babak 2c: menggilas aspal sampai rata, lalu mundur memberi ruang untuk potongan tanah. */
  if (frame < t.b3) {
    const z = rollerZ(frame, t);
    const riding: Pose = { ...POSES.ride, armL: [1.35, 0.14, 0.25, 0], armR: [1.35, 0.14, 0.25, 0] };
    return (
      <>
        {parked}
        <Roller position={[0, BASE_TOP + ASPHALT, z]} spin={(z + 15) / 0.5} scale={squash(frame, t.rata + 8, 0.12, 12)}>
          <Character
            pose={poseAt(frame, [[t.gilas - 14, riding], [t.rata + 6, { ...riding, armL: POSES.cheer.armL, armR: POSES.cheer.armR }, 7], [t.namanya2 - 8, { ...riding, armL: POSES.wave.armL, wave: 1 }, 8]])}
            blob={false}
            expression={expressionAt(frame, [[t.gilas - 14, "strain"], [t.rata + 4, "happy"]])}
            headTurn={Math.sin(frame / 8) * 0.15}
          />
        </Roller>
        {[0, 1, 2, 3, 4].map((k) => {
          const at = t.gilas - 8 + k * 7;
          return <Puffs key={k} at={[k % 2 ? 0.7 : -0.6, ROAD_TOP, rollerZ(at, t) + 1.25]} from={at} color="#f6f1e6" spread={0.6} rise={0.9} size={0.2} count={6} frames={24} seed={`gilas-${k}`} />;
        })}
      </>
    );
  }

  /* Babak 3: genangan → lubang → mengangkat tengah jalan → menunjuk selokan. */
  if (frame < t.b4) {
    const walk = travel(frame, [
      [t.genang + 2, [-1.95, 0, 0.9]],
      [t.genang + 18, [-0.8, ROAD_TOP, 1.25]],
      [t.bolong, [-0.8, ROAD_TOP, 1.25]],
      [t.bolong + 8, [-1.05, ROAD_TOP, 1.45]],
      [t.jadi3, [-1.05, ROAD_TOP, 1.45]],
      [t.jadi3 + 10, [-0.6, ROAD_TOP, 1.9]],
    ]);
    const x = walk.position[0];
    const onRoad = frame >= t.genang + 18;
    const lifting: Pose = { ...POSES.cheer, lean: 0.05, legL: [0.25, 0.2, 0.5], legR: [0.25, 0.2, 0.5] };
    return (
      <>
        {parked}
        <Character
          position={[x, (onRoad ? surfaceY(x, road.crown) : walk.position[1]) + hop(frame, t.bolong, 0.2, 10) + hop(frame, t.selokan, 0.3, 10), walk.position[2]]}
          rotationY={walk.moving ? walk.heading : frame < t.jadi3 ? 0.85 : 0.1}
          pose={poseAt(frame, [
            [t.b3, "stand"],
            [t.b3 + 16, "shrug"],
            [t.genang + 2, "walk", 4],
            [t.genang + 18, "think", 8],
            [t.bolong - 1, mixPose(POSES.stand, POSES.fall, 0.7), 4],
            [t.bolong + 16, "shrug", 8],
            [t.jadi3, "walk", 4],
            [t.jadi3 + 10, "crouch", 7],
            [t.tengah + 8, lifting, 26],
            [t.air - 6, "stand", 8],
            [t.selokan - 2, "point", 6],
          ])}
          expression={expressionAt(frame, [[t.b3, "smile"], [t.b3 + 10, "worried"], [t.bolong - 1, "shock", 2], [t.bolong + 18, "sad"], [t.jadi3 + 4, "strain"], [t.tinggi + 2, "smile"], [t.selokan, "happy", 3]])}
          look={frame < t.genang ? [0, 9, 5] : undefined}
          headTurn={frame >= t.genang + 18 && frame < t.jadi3 ? -0.35 : 0}
        />
        <Puffs at={[0.35, ROAD_TOP, 1.0]} from={t.bolong} color={NATURE.asphalt} gravity={1} rise={0.9} spread={0.8} size={0.1} count={10} frames={16} seed="bolong" />
        <ForceArrow from={[0.35, 1.45, 1.0]} to={[0.35, ROAD_TOP + 0.12, 1.0]} kind="load" grow={pop(frame, t.bolong + 8, 0.6) * (1 - ramp(frame, t.jadi3 - 2, t.jadi3 + 5))} thickness={0.06} />
        {/* Biru = solusi: tengah jalan diangkat. */}
        <ForceArrow from={[0.45, road.ridge + 0.12, 2.7]} to={[0.45, road.ridge + 1.0, 2.7]} kind="fix" grow={pop(frame, t.tengah + 10, 0.6) * (1 - ramp(frame, t.air - 10, t.air - 2))} />
        {([1, -1] as const).map((side) => (
          <Puffs key={side} at={[side * DITCH_X, 0.1, 2.4]} from={t.selokan + (side === 1 ? 0 : 5)} color="#d9cdb8" spread={0.6} rise={0.4} size={0.15} count={6} frames={16} seed={`selokan-${side}`} />
        ))}
      </>
    );
  }

  /* Babak 4: bersorak, tetangga lewat dengan mulus, lalu melambai di belakang kartu follow. */
  const neighbour = travel(frame, [[t.b4 + 20, [0.62, 0, -44]], [t.follow + 4, [0.62, 0, 0.2]]], EASE.out);
  const later = travel(frame, [[t.follow + 10, [-0.62, 0, -60]], [t.end - 24, [-0.62, 0, -2.4]]], EASE.out);
  const cheer = hop(frame, t.selamat, 0.55, 14) + hop(frame, t.selamat + 19, 0.4, 13) + hop(frame, t.follow + 30, 0.25, 12) + hop(frame, t.follow + 74, 0.25, 12);
  return (
    <>
      {parked}
      <Character
        position={[-0.6, road.ridge - CROWN_RISE * (0.6 / HALF) + cheer, 1.9]}
        rotationY={0.15}
        pose={poseAt(frame, [[t.b4, "crouch", 5], [t.selamat - 1, "cheer", 5], [t.raya + 6, "wave", 8]])}
        expression={expressionAt(frame, [[t.b4, "smile"], [t.selamat - 1, "happy", 3]])}
        squash={squash(frame, t.selamat + 14, 0.14, 10)}
        look={frame > t.raya + 6 ? [neighbour.position[0], 1.2, neighbour.position[2]] : undefined}
      />
      {[-1, 1].map((side) => (
        <Puffs key={side} at={[-0.6 + side * 0.9, 1.4, 1.9]} from={t.selamat} color={side < 0 ? NATURE.warn : NATURE.fix} gravity={0.9} rise={2.2} spread={1.3} size={0.09} count={14} frames={34} seed={`konfeti-${side}`} />
      ))}
      <Puffs at={[-0.6, 1.2, 1.9]} from={t.selamat + 2} color={NATURE.load} gravity={0.9} rise={2.6} spread={1.6} size={0.09} count={14} frames={36} seed="konfeti" />
      <Scooter position={[neighbour.position[0], road.ridge - 0.07, neighbour.position[2]]} wheelSpin={neighbour.distance / 0.21} color="#e8590c">
        <Character pose={frame > t.follow + 6 ? "wave" : "ride"} blob={false} expression="happy" hat="helm" colors={{ top: "#e5484d", pants: "#3d3b54", hair: "#2a2220" }} seed={3} />
      </Scooter>
      {frame >= t.follow + 10 ? (
        <Scooter position={[later.position[0], road.ridge - 0.07, later.position[2]]} wheelSpin={later.distance / 0.21} color="#7c6fd6">
          <Character pose="ride" blob={false} hat="helm" colors={{ top: "#4f9d69", pants: "#3d3b54", hat: "#f8f9fa" }} seed={5} />
        </Scooter>
      ) : null}
    </>
  );
};

/* ---------- 6. Kamera ---------- */

const shotsFor = (t: Timeline): Shot[] => [
  // Babak 0: rendah & mendekat, lalu naik memperlihatkan rumah — jalan — warung.
  { at: 0, position: [1.4, 0.8, 10.4], lookAt: [0.3, 0.55, -0.4], fov: 30 },
  { at: t.thud + 2 * POUND, position: [1.1, 1.0, 9.6], lookAt: [0.3, 0.62, 1.0] },
  { at: t.jalan + 6, position: [1.3, 6.2, 16.5], lookAt: [0, 0.4, -5], fov: 38 },
  // Babak 1: hujan → lumpur (mendekat ke kaki) → potong ke skuter datang → nyungsep → batu → potongan tanah.
  { at: t.hujan, position: [2.6, 2.4, 11], lookAt: [0.3, 0.8, 1.3], fov: 32 },
  { at: t.lumpur + 8, position: [2.2, 1.5, 10], lookAt: [0.3, 0.6, 1.5] },
  { at: t.motor - 1, position: [2.1, 1.45, 9.9], lookAt: [0.3, 0.6, 1.5] },
  { at: t.motor, cut: true, position: [3.6, 1.5, 9.4], lookAt: [0.1, 0.75, -1.2], fov: 34 },
  { at: t.nyungsep - 8, position: [3.3, 1.4, 9.4], lookAt: [0, 0.65, 0.4], ease: EASE.linear },
  { at: t.nyungsep + 5, position: [2.9, 1.5, 8.8], lookAt: [-0.2, 0.5, 1.2], ease: EASE.out },
  // Close-up wajah yang belepotan — emosi dulu, baru solusi.
  { at: t.jadi1 - 2, position: [1.7, 1.0, 5.8], lookAt: [0.05, 0.45, 1.9] },
  { at: t.batu - 4, position: [3.6, 3.4, 11.8], lookAt: [-0.9, 0.6, 0.2], fov: 32, ease: EASE.out },
  { at: t.padat + 2 * POUND, position: [2.8, 2.2, 10.6], lookAt: [-0.6, 0.6, 1.2] },
  { at: t.namanya1 + 12, position: [2.3, 0.85, 10.7], lookAt: [0, 0.27, CUT_Z], fov: 30 },
  { at: t.b2 + 5, position: [1.9, 0.9, 10.4], lookAt: [0, 0.29, CUT_Z] },
  // Babak 2: skuter di atas batu → debu → menuang aspal → mesin gilas → potongan tanah dari sisi kiri.
  { at: t.b2 + 6, cut: true, position: [3.9, 1.6, 9.8], lookAt: [0.15, 0.8, -1], fov: 34 },
  { at: t.debu, position: [3.4, 1.7, 10.2], lookAt: [0.25, 0.85, 0.7], ease: EASE.out },
  { at: t.jadi2 - 1, position: [3.1, 1.9, 10.6], lookAt: [0.25, 0.9, 0.7] },
  { at: t.jadi2, cut: true, position: [2.6, 2.0, 11.4], lookAt: [-1.2, 0.8, 1.6], fov: 30 },
  { at: t.panas + 6, position: [2.4, 2.5, 11], lookAt: [-0.9, 0.55, 1.2] },
  { at: t.gilas - 12, position: [3.4, 1.7, 12.6], lookAt: [0, 1.0, -2], fov: 34, ease: EASE.out },
  { at: t.rata + 8, position: [3.6, 2.0, 13.8], lookAt: [0, 1.2, 1.6] },
  { at: t.namanya2 + 14, position: [-0.9, 0.85, 10.9], lookAt: [0.1, 0.25, CUT_Z], fov: 30 },
  { at: t.b3 - 1, position: [-0.5, 0.95, 10.6], lookAt: [0.05, 0.27, CUT_Z] },
  // Babak 3: dari atas (genangan) → dekat ke lubang → potongan melintang dari depan.
  { at: t.b3, cut: true, position: [2.4, 3.6, 10.6], lookAt: [-0.9, 0.55, 0.7], fov: 32 },
  { at: t.genang + 14, position: [2.2, 3.0, 10], lookAt: [-0.5, 0.5, 1.0] },
  { at: t.bolong + 3, position: [2.1, 2.3, 10.2], lookAt: [-0.35, 0.6, 1.15], ease: EASE.snap },
  { at: t.jadi3, position: [1.9, 2.1, 10], lookAt: [-0.35, 0.6, 1.15] },
  { at: t.tengah + 12, position: [0.8, 1.15, 15.6], lookAt: [0, 0.55, CUT_Z], fov: 34 },
  { at: t.air, position: [0.2, 1.25, 15.3], lookAt: [0, 0.55, CUT_Z] },
  { at: t.b4 - 1, position: [-0.6, 1.3, 15], lookAt: [0, 0.55, CUT_Z] },
  // Babak 4: dekat saat bersorak, lalu mundur lebar dan tetap melayang pelan di belakang kartu follow.
  { at: t.selamat + 3, position: [1.2, 1.8, 12.6], lookAt: [-0.5, 1.2, 1.9], fov: 30, ease: EASE.snap },
  { at: t.raya - 8, position: [1.7, 2.1, 13.2], lookAt: [-0.4, 1.15, 1.6] },
  { at: t.follow, position: [6.6, 6.8, 17], lookAt: [0, 0.6, -4.5], fov: 34 },
  { at: t.end, position: [3.2, 8.4, 20], lookAt: [0, 0.4, -6.5] },
];

/* ---------- 7. Overlay per babak ---------- */

const Notes = ({ t }: { t: Timeline }) => {
  const frame = useCurrentFrame();
  const road = roadAt(frame, t);
  const hero0: Vec3 = [0.3, 0, heroZ0(frame, t)];
  return (
    <>
      {/* Babak 0 */}
      <Callout at={[-0.6, 0.03, hero0[2] - 1.3]} text="tanah diratakan" from={t.tanah} to={t.punya} dx={-150} dy={-190} />
      <Chip at={[hero0[0], 2.45, hero0[2]]} kind="ok" text="udah bisa lewat" from={t.jalan} to={t.b1 + 6} dy={-30} />

      {/* Babak 1 */}
      <Callout at={[-0.45, 0.04, 0.4]} text="lumpur" from={t.lumpur} to={t.motor} dx={-170} dy={-150} />
      <Burst at={[-0.45, 1.5, 1.4]} text="CEPROT!" from={t.nyungsep} to={t.jadi1 - 4} />
      <Chip at={[PARKING[0] - 1.8, 0.9, 0.6]} kind="bad" text="selip" from={t.nyungsep + 10} to={t.jadi1 + 4} />
      <Callout at={[0.72, BASE_TOP - BASE_DEPTH / 2, CUT_Z + 0.04]} text="lapis pondasi" from={t.namanya1 + 14} to={t.b2 + 5} dx={150} dy={-210} />
      <Chip at={[1.1, 1.2, 2.2]} kind="ok" text="nggak becek lagi" from={t.pondasi} to={t.b2 + 5} dy={-40} />

      {/* Babak 2 */}
      <Chip at={[0.25, 2.3, 0.9]} kind="warn" text="batunya goyang" from={t.goyang} to={t.debu} dy={-20} />
      <Chip at={[0.25, 2.3, 0.9]} kind="bad" text="berdebu" from={t.debu + 4} to={t.jadi2 - 2} dy={-20} />
      <Callout at={[-0.2, BASE_TOP + 0.2, 1.3]} text="aspal panas" from={t.panas - 6} to={t.gilas - 12} dx={170} dy={-230} />
      <Callout at={[-0.75, BASE_TOP - BASE_DEPTH / 2, CUT_Z + 0.04]} text="lapis pondasi" from={t.namanya2 + 10} to={t.b3 - 1} dx={-120} dy={-150} />
      <Callout at={[0.7, BASE_TOP + ASPHALT / 2, CUT_Z + 0.04]} text="lapis aspal" from={t.aspal - 8} to={t.b3 - 1} dx={150} dy={-260} />
      <Chip at={[0, 2.2, rollerZ(frame, t)]} kind="ok" text="mulus" from={t.aspal} to={t.b3 - 1} dx={230} dy={0} />

      {/* Babak 3 */}
      <Callout at={[-0.45, ROAD_TOP, -0.4]} text="genangan" from={t.genang + 6} to={t.bolong - 4} dx={-120} dy={-210} />
      <Burst at={[0.35, 1.0, 1.0]} text="KRAK!" from={t.bolong} to={t.bolong + 26} fontSize={104} tilt={7} dx={150} dy={-60} color={NATURE.load} />
      <Chip at={[0.35, 0.3, 1.0]} kind="bad" text="bolong" from={t.bolong + 12} to={t.jadi3} dx={170} dy={90} />
      {/* Babak berikutnya dibuka dengan kamera menyambar → catatan babak ini pamit sebelum itu. */}
      <Callout at={[0, road.ridge, CUT_Z + 0.04]} text="punggung jalan" from={t.tinggi - 6} to={t.b4 - 8} dx={250} dy={-330} />
      {([1, -1] as const).map((side) => (
        <Arrow key={side} start={[side * 0.85, road.ridge + 0.5, CUT_Z]} end={[side * DITCH_X, 0.16, CUT_Z]} kind="fix" bend={side * -0.35} width={12} from={t.selokan + 8 + (side === 1 ? 0 : 5)} to={t.b4 - 8} />
      ))}
      <Callout at={[DITCH_X, -0.15, CUT_Z + 0.07]} text="selokan" from={t.selokan + 3} to={t.b4 - 8} dx={-10} dy={-250} />
      <Chip at={[-DITCH_X, 0.9, CUT_Z]} kind="ok" text="air ngalir" from={t.selokan + 18} to={t.b4 - 8} dx={40} dy={-90} />

      {/* Babak 4 */}
      <Burst at={[-0.6, 0.95, 1.9]} text="SELAMAT!" from={t.selamat} to={t.raya + 14} dx={60} dy={40} />
    </>
  );
};

/* ---------- 8. Visual ---------- */

export const JalanRaya = (props: VisualProps) => {
  const frame = useCurrentFrame();
  const t = timeline(props);
  const rain = Math.max(
    ramp(frame, t.b1 + 6, t.hujan + 4) * (1 - ramp(frame, t.jadi1 - 6, t.jadi1 + 14)),
    ramp(frame, t.b3 + 2, t.b3 + 20) * (1 - ramp(frame, t.tinggi, t.air)),
  );
  return (
    <Stage3D
      shots={shotsFor(t)}
      overcast={rain * 0.9}
      jolt={shake(frame, t.nyungsep, 0.14, 14) + shake(frame, t.bolong, 0.07, 10) + shake(frame, t.selokan, 0.05, 10)}
      overlay={<Notes t={t} />}
    >
      <Scenery />
      <Road t={t} />
      <Hero t={t} />
      <Rain position={[0, 0, 1]} area={[16, 20]} strength={rain} />
    </Stage3D>
  );
};

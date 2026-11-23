import { useCurrentFrame } from "remotion";
import {
  Arrow,
  BlobShadow,
  Burst,
  Callout,
  Character,
  Chip,
  Cloud,
  FACES,
  Fence,
  FONT_STACK,
  ForceArrow,
  Grass,
  Ground,
  House,
  NATURE,
  POSES,
  Puffs,
  Rock,
  Scooter,
  Stage3D,
  StatCard,
  Strip,
  Tree,
  useStage,
  Water,
  type ExpressionName,
  type PoseName,
  type Shot,
  type Vec3,
} from "../kit";

/*
 * Katalog kit untuk QA (bukan contoh video): komposisi "KitSheet".
 *   frame 0 = semua pose (3/4)     frame 1 = semua ekspresi      frame 2 = potongan dunia + kosakata overlay
 *   frame 3 = semua pose (profil)  frame 10–15 = close-up tiap ekspresi
 * npx remotion still src/remotion/agent/examples/entry.tsx KitSheet out.png --public-dir=public --gl=angle --frame=0
 */

/** Nama di bawah titik 3D — contoh overlay custom lewat `useStage().project`. */
const Label = ({ at, text }: { at: Vec3; text: string }) => {
  const { x, y } = useStage().project(at);
  return (
    <div style={{ position: "absolute", left: x, top: y + 16, transform: "translateX(-50%)", fontFamily: FONT_STACK, fontWeight: 800, fontSize: 28, letterSpacing: "0.1em", color: NATURE.ink }}>
      {text.toLocaleUpperCase()}
    </div>
  );
};

const POSE_NAMES: PoseName[] = [...(Object.keys(POSES) as (keyof typeof POSES)[]), "walk"];
const FACE_NAMES = Object.keys(FACES) as ExpressionName[];

const poseSlot = (i: number): Vec3 => [((i % 4) - 1.5) * 1.75, (3 - Math.floor(i / 4)) * 2.75, 0];
const faceSlot = (i: number): Vec3 => [((i % 2) - 0.5) * 1.9, (2 - Math.floor(i / 2)) * 2.3, 0];

export const KIT_SHEET_FRAMES = 16;

export const KitSheet = () => {
  const frame = useCurrentFrame();
  const closeUp = frame >= 10 ? FACE_NAMES[(frame - 10) % FACE_NAMES.length] : null;
  const page = closeUp ? "closeup" : frame === 0 || frame === 3 ? "poses" : frame === 1 ? "faces" : "world";

  const shots: Record<typeof page, Shot> = {
    poses: { at: 0, position: [0, 5.2, 23], lookAt: [0, 5.2, 0], fov: 30 },
    faces: { at: 0, position: [0, 3.3, 14.5], lookAt: [0, 3.3, 0], fov: 30 },
    closeup: { at: 0, position: [0.5, 1.5, 2.6], lookAt: [0, 1.42, 0], fov: 30 },
    world: { at: 0, position: [7, 6.5, 15], lookAt: [0, 0.6, -1], fov: 34 },
  };

  return (
    <Stage3D
      shots={[shots[page]]}
      drift={0}
      overlay={
        page === "poses" ? (
          POSE_NAMES.map((name, i) => <Label key={name} at={poseSlot(i)} text={name} />)
        ) : page === "faces" ? (
          FACE_NAMES.map((name, i) => <Label key={name} at={faceSlot(i)} text={name} />)
        ) : page === "world" ? (
          <>
            <Callout at={[-3.6, 2.2, -6.5]} text="rumah" from={-30} dx={-60} dy={-130} />
            <Callout at={[0, 0.02, -6]} text="strip + marka" from={-30} dx={150} dy={-170} />
            <Chip at={{ x: 250, y: 470 }} kind="ok" text="udah bisa jalan" from={-30} dy={0} />
            <Chip at={{ x: 250, y: 550 }} kind="warn" text="pilar ambles" from={-30} dy={0} />
            <Chip at={{ x: 250, y: 630 }} kind="bad" text="roboh" from={-30} dy={0} />
            <Chip at={{ x: 250, y: 710 }} kind="info" text="tarikan seimbang" from={-30} dy={0} />
            <StatCard at={{ x: 790, y: 520 }} label="Burj Khalifa" value={828} unit="m" from={-40} />
            <Burst at={[0.4, 1.9, 0.6]} text="KREK!" from={-30} dy={-150} />
            <Arrow start={{ x: 760, y: 1010 }} end={{ x: 560, y: 1150 }} kind="load" bend={0.3} from={-30} />
            <Arrow start={{ x: 330, y: 1160 }} end={{ x: 140, y: 1040 }} kind="fix" bend={0.3} from={-30} />
          </>
        ) : null
      }
    >
      {page === "poses"
        ? POSE_NAMES.map((name, i) => {
            const [x, y, z] = poseSlot(i);
            return (
              <group key={name} position={[x, y, z]}>
                <mesh receiveShadow position={[0, -0.06, 0]}>
                  <boxGeometry args={[1.5, 0.12, 1.5]} />
                  <meshStandardMaterial color={NATURE.grass} roughness={0.9} />
                </mesh>
                <Character rotationY={frame === 3 ? 1.4 : 0.55} pose={name} hat={i % 5 === 4 ? "helm" : "none"} idle={0} />
              </group>
            );
          })
        : null}
      {page === "faces"
        ? FACE_NAMES.map((name, i) => <Character key={name} position={faceSlot(i)} rotationY={0.25} expression={name} idle={0} blob={false} />)
        : null}
      {closeUp ? <Character rotationY={0.2} expression={closeUp} idle={0} /> : null}
      {page === "world" ? (
        <>
          <Ground position={[0, 0, -8]} size={[60, 22]} cutaway />
          <Water position={[0, -0.5, 6.5]} size={[60, 7]} ripples={[{ x: 1, z: 0, from: -12 }]} />
          <Grass position={[-3.4, 0, -1]} area={[3, 5]} count={420} />
          <Strip from={[0, 3]} to={[0, -18]} width={2.2} color={NATURE.asphalt} dashes={{ length: 0.7, gap: 0.7 }} />
          <House position={[-3.6, 0, -6.5]} />
          <House position={[3.4, 0, -4]} kind="warung" rotationY={-0.5} />
          <Tree position={[-5.6, 0, -3]} />
          <Tree position={[4.8, 0, -8]} kind="pine" scale={1.2} seed={2} />
          <Rock position={[2.2, 0, 1.6]} scale={0.7} seed={1} />
          <Rock position={[2.9, 0, 1.9]} scale={0.4} seed={4} />
          <Fence from={[1.4, 2.6]} to={[5.5, 2.6]} />
          <Cloud position={[-4, 7, -16]} scale={1.6} />
          <Scooter position={[0.4, 0.02, 0.6]} rotationY={0.4}>
            <Character pose="ride" blob={false} idle={0} />
          </Scooter>
          <ForceArrow from={[-1.6, 2.6, 1.5]} to={[-1.6, 0.3, 1.5]} kind="load" />
          <ForceArrow from={[-2.4, 0.4, 2]} to={[-2.4, 2.2, 2]} kind="fix" />
          <Puffs at={[2.4, 0.2, 0.2]} from={-8} seed="sheet" />
          <BlobShadow position={[-1.6, 0, 1.5]} radius={0.45} />
        </>
      ) : null}
    </Stage3D>
  );
};

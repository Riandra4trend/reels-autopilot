import { AbsoluteFill, interpolate, useCurrentFrame } from "remotion";
import { useReel } from "../context";
import { clamp } from "../lib/anim";
import { alpha } from "../theme";

const BLOBS = [
  { x: 220, y: 420, size: 1100, dx: 140, dy: 90, speed: 0.011, phase: 0 },
  { x: 900, y: 1050, size: 1250, dx: 120, dy: 160, speed: 0.008, phase: 2.1 },
  { x: 380, y: 1650, size: 1000, dx: 170, dy: 80, speed: 0.013, phase: 4.2 },
];

/** Background kontinu: gradien vertikal, blob radial yang melayang, dot grid, vignette, dan "punch" tiap awal scene. */
export const Background = ({ sceneStarts }: { sceneStarts: number[] }) => {
  const frame = useCurrentFrame();
  const { theme } = useReel();
  const currentStart = sceneStarts.reduce((acc, s) => (s <= frame ? s : acc), 0);
  const punch = interpolate(frame - currentStart, [0, 8], [1.04, 1], clamp);
  const blobAlpha = theme.light ? 0.45 : 0.55;
  return (
    <AbsoluteFill style={{ background: `linear-gradient(180deg, ${theme.bgTop} 0%, ${theme.bgBottom} 100%)`, overflow: "hidden" }}>
      <AbsoluteFill style={{ transform: `scale(${punch})` }}>
        {BLOBS.map((b, i) => {
          const t = frame * b.speed + b.phase;
          const x = b.x + Math.sin(t) * b.dx;
          const y = b.y + Math.cos(t * 0.8) * b.dy;
          return (
            <div
              key={i}
              style={{
                position: "absolute",
                left: x - b.size / 2,
                top: y - b.size / 2,
                width: b.size,
                height: b.size,
                borderRadius: "50%",
                background: `radial-gradient(circle at center, ${alpha(theme.blobs[i], blobAlpha)} 0%, ${alpha(theme.blobs[i], blobAlpha * 0.4)} 35%, ${alpha(theme.blobs[i], 0)} 68%)`,
              }}
            />
          );
        })}
        <AbsoluteFill
          style={{
            backgroundImage: `radial-gradient(${alpha(theme.text, 0.06)} 2.2px, transparent 2.8px)`,
            backgroundSize: "44px 44px",
            backgroundPosition: `${(frame * 0.25) % 44}px ${(frame * 0.4) % 44}px`,
          }}
        />
      </AbsoluteFill>
      <AbsoluteFill
        style={{
          background: `radial-gradient(ellipse 85% 70% at 50% 50%, transparent 55%, ${theme.light ? "rgba(60,40,10,0.14)" : "rgba(0,0,0,0.5)"} 100%)`,
        }}
      />
    </AbsoluteFill>
  );
};

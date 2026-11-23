import { Img, interpolate, random, staticFile, useCurrentFrame } from "remotion";
import { pop } from "../agent/kit/motion";
import { enterStyle, Pill, RichText } from "../components";
import { useReel } from "../context";
import { clamp } from "../lib/anim";
import { fitFontSize } from "../lib/text";
import { alpha } from "../theme";
import { beatCues, cameraStyle, EmojiActor, SceneFx } from "./fx";
import type { SceneProps } from "./types";

const TILE_W = 640;
const TILE_H = 220;
const TILE_CY = 575;
const ACTOR = { cx: 540, cy: 905, size: 130 } as const;
const SPARKLES = 9;

/**
 * Babak brand: tile identitas (logo asli bila ada, selain itu wordmark warna brand) yang berkilau, emoji-aktor
 * kecil di bawahnya, lalu manfaat produk. Label disclosure tampil di atas tile.
 */
export const BrandScene = ({ scene, beat, durationInFrames }: SceneProps<"brand">) => {
  const frame = useCurrentFrame();
  const { theme, brand, english } = useReel();
  const cues = beatCues(beat, english);
  // theme.accent/accent2 sudah memakai warna brand bila props.brand.primary diisi.
  const primary = theme.accent;
  const secondary = theme.accent2;
  const logo = brand?.logo ?? null;
  const disclosure = brand?.disclosure ?? null;

  const wordmarkSize = fitFontSize(scene.brandName, { width: TILE_W - 100, maxLines: 2, max: 92, min: 36 });
  const benefitSize = fitFontSize(scene.benefit, { width: 840, maxLines: 4, max: 50, min: 40 });
  const taglineSize = scene.tagline ? fitFontSize(scene.tagline, { width: 800, maxLines: 1, max: 38, min: 28 }) : 0;

  const tileIn = pop(frame, 2, 0.8);
  const secondShine = Math.round(durationInFrames * 0.6);
  const shineX = interpolate(frame, [14, 40], [-0.6, 1.6], clamp);
  const shine = shineX < 1.6 ? shineX : interpolate(frame, [secondShine, secondShine + 26], [-0.6, 1.6], clamp);
  const benefitTop = scene.emoji ? ACTOR.cy + ACTOR.size * 0.72 : TILE_CY + TILE_H / 2 + 110;

  return (
    <>
      <div style={cameraStyle(frame, beat, cues)}>
        {disclosure ? (
          <div
            style={{
              position: "absolute",
              left: 0,
              right: 0,
              top: TILE_CY - TILE_H / 2 - 62,
              display: "flex",
              justifyContent: "center",
              opacity: interpolate(frame, [0, 10], [0, 1], clamp),
            }}
          >
            <Pill bg={alpha(theme.text, 0.1)} color={theme.textMuted} fontSize={24} style={{ letterSpacing: "0.02em", fontWeight: 600 }}>
              {disclosure}
            </Pill>
          </div>
        ) : null}
        {Array.from({ length: SPARKLES }, (_, i) => {
          const angle = (i / SPARKLES) * Math.PI * 2 + 0.4;
          const twinkle = Math.max(0, Math.sin(frame / 7 + i * 2.3));
          const size = 18 + random(`brand-sparkle-${i}`) * 22;
          return (
            <div
              key={i}
              style={{
                position: "absolute",
                left: 540 + Math.cos(angle) * (TILE_W / 2 + 50) - size / 2,
                top: TILE_CY + Math.sin(angle) * (TILE_H / 2 + 46) - size / 2,
                width: size,
                height: size,
                background: i % 2 === 0 ? primary : secondary,
                clipPath: "polygon(50% 0, 62% 38%, 100% 50%, 62% 62%, 50% 100%, 38% 62%, 0 50%, 38% 38%)",
                opacity: Math.min(1, frame / 14),
                transform: `scale(${twinkle}) rotate(${frame * 2 + i * 30}deg)`,
              }}
            />
          );
        })}
        <div
          style={{
            position: "absolute",
            left: 540 - TILE_W / 2,
            top: TILE_CY - TILE_H / 2,
            width: TILE_W,
            height: TILE_H,
            borderRadius: 48,
            overflow: "hidden",
            background: logo ? "#ffffff" : `radial-gradient(circle at 100% 100%, ${alpha(secondary, 0.85)} 0%, ${alpha(secondary, 0)} 45%), ${primary}`,
            border: "5px solid #ffffff",
            boxSizing: "border-box",
            boxShadow: `0 24px 60px ${alpha(primary, 0.35)}`,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            transform: `scale(${0.6 + 0.4 * tileIn}) rotate(${-2 + (1 - tileIn) * -6 + Math.sin(frame / 24) * 1.2}deg)`,
            opacity: Math.min(1, tileIn * 2.5),
          }}
        >
          {logo ? (
            <Img src={staticFile(logo)} style={{ maxWidth: TILE_W - 80, maxHeight: TILE_H - 60, objectFit: "contain" }} />
          ) : (
            <div
              style={{
                maxWidth: TILE_W - 100,
                fontSize: wordmarkSize,
                fontWeight: 800,
                lineHeight: 1.05,
                color: theme.onAccent,
                letterSpacing: "-0.02em",
                textAlign: "center",
                textWrap: "balance",
                overflowWrap: "anywhere",
              }}
            >
              {scene.brandName}
            </div>
          )}
          <div
            style={{
              position: "absolute",
              top: -40,
              bottom: -40,
              width: 160,
              left: `${shine * 100}%`,
              background: "linear-gradient(90deg, rgba(255,255,255,0) 0%, rgba(255,255,255,0.55) 50%, rgba(255,255,255,0) 100%)",
              transform: "rotate(18deg)",
            }}
          />
        </div>
        {scene.tagline ? (
          <div style={{ position: "absolute", left: 0, right: 0, top: TILE_CY + TILE_H / 2 + 22, ...enterStyle(pop(frame, 10, 0.3), 30) }}>
            <RichText text={scene.tagline} fontSize={taglineSize} anim="none" weight={600} color={theme.textMuted} />
          </div>
        ) : null}
        {scene.emoji ? <EmojiActor emoji={scene.emoji} {...ACTOR} cues={cues} /> : null}
        <div
          style={{
            position: "absolute",
            left: 120,
            width: 840,
            top: benefitTop,
            height: 1230 - benefitTop,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <RichText text={scene.benefit} highlight={[scene.brandName]} fontSize={benefitSize} anim="rise" start={16} stagger={2} />
        </div>
      </div>
      {/* Anotasi menempel ke aktor kecil, bukan ke tile, supaya nama brand tidak pernah tertutup. */}
      {scene.emoji ? <SceneFx beat={beat} cues={cues} {...ACTOR} statusAt={{ x: ACTOR.cx, y: ACTOR.cy - ACTOR.size }} calloutSlots={0} /> : null}
    </>
  );
};

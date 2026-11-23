import { Img, interpolate, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import type { BrandStyle, SceneOf } from "../../shared/script-schema";
import { FONT_STACK } from "../fonts";
import { clamp, enter } from "../lib/anim";
import { fitFontSize } from "../lib/text";
import { alpha, type Theme } from "../theme";

type BrandBadgeProps = {
  scene: SceneOf<"brand">;
  brand: BrandStyle | null;
  theme: Theme;
};

const BADGE_W = 600;
const BADGE_H = 190;

/**
 * Badge identitas brand ringkas (y≈380-620, tengah) untuk engine agent: logo asli bila ada, selain itu wordmark
 * dengan warna brand, plus label disclosure. Frame relatif terhadap awal beat brand.
 */
export const BrandBadge = ({ scene, brand, theme }: BrandBadgeProps) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const s = enter(frame, fps, 2, { damping: 12 });
  const shine = interpolate(frame, [12, 40], [-0.5, 1.5], clamp);
  const logo = brand?.logo ?? null;
  const wordmarkSize = fitFontSize(scene.brandName, { width: BADGE_W - 80, maxLines: 2, max: 76, min: 32 });
  return (
    <div
      style={{
        position: "absolute",
        top: 380,
        left: 0,
        right: 0,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        gap: 14,
        fontFamily: FONT_STACK,
        opacity: interpolate(s, [0, 0.4], [0, 1], clamp),
        transform: `translateY(${(1 - s) * -40}px) scale(${interpolate(s, [0, 1], [0.85, 1])})`,
      }}
    >
      {brand?.disclosure ? (
        <div
          style={{
            padding: "6px 18px",
            borderRadius: 999,
            background: "rgba(15,18,30,0.72)",
            color: "#ffffff",
            fontSize: 22,
            fontWeight: 600,
            letterSpacing: "0.02em",
          }}
        >
          {brand.disclosure}
        </div>
      ) : null}
      <div
        style={{
          position: "relative",
          width: BADGE_W,
          height: BADGE_H,
          borderRadius: 40,
          overflow: "hidden",
          background: logo ? "#ffffff" : `radial-gradient(circle at 100% 100%, ${alpha(theme.accent2, 0.85)} 0%, ${alpha(theme.accent2, 0)} 45%), ${theme.accent}`,
          boxShadow: "0 20px 50px rgba(0,0,0,0.3)",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        {logo ? (
          <Img src={staticFile(logo)} style={{ maxWidth: BADGE_W - 80, maxHeight: BADGE_H - 50, objectFit: "contain" }} />
        ) : (
          <div
            style={{
              maxWidth: BADGE_W - 80,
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
            width: 140,
            left: `${shine * 100}%`,
            background: "linear-gradient(90deg, rgba(255,255,255,0) 0%, rgba(255,255,255,0.5) 50%, rgba(255,255,255,0) 100%)",
            transform: "rotate(18deg)",
          }}
        />
      </div>
    </div>
  );
};

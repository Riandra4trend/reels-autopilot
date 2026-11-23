import { interpolate, random, Sequence, useCurrentFrame } from "remotion";
import { pop } from "../agent/kit/motion";
import { Burst } from "../agent/kit/overlays";
import { Emoji, STAGE } from "../components";
import { useReel } from "../context";
import { CtaCard } from "../layers/CtaCard";
import { TermTitle } from "../layers/TermTitle";
import { clamp, EXIT_FRAMES } from "../lib/anim";
import { fitFontSize, splitTerm } from "../lib/text";
import { alpha } from "../theme";
import { beatCues, cameraStyle } from "./fx";
import type { SceneProps } from "./types";

const BURST_PIECES = 36;
const RAIN_PIECES = 30;
const BURST_Y = 590;

type CtaSceneProps = SceneProps<"cta"> & {
  /** Frame (relatif awal scene) saat kartu follow muncul; ≤0 = kartu sejak awal scene. */
  followAt: number;
};

/** Momen "selamat": kata komik, konfeti, dan judul babak besar dengan istilah di kotak aksen. */
const Celebration = ({ scene, beat, until }: Pick<CtaSceneProps, "scene" | "beat"> & { until: number }) => {
  const frame = useCurrentFrame();
  const { theme, english } = useReel();
  const term = beat.term ?? "";
  const title = beat.title.trim() || scene.text;
  const parts = splitTerm(title, term);
  const titleSize = fitFontSize(parts.before + parts.term + parts.after, { width: 760, maxLines: 3, max: 104, min: 60 });
  const colors = [theme.accent, theme.accent2, theme.good, theme.bad];

  const out = interpolate(frame, [until - EXIT_FRAMES, until], [0, 1], clamp);
  const titleIn = pop(frame, 7, 0.6);
  const cx = STAGE.left + STAGE.width / 2;
  const cy = STAGE.top + STAGE.height / 2;

  return (
    <>
      <div style={{ ...cameraStyle(frame, beat, beatCues(beat, english)), opacity: 1 - out }}>
        <div
          style={{
            position: "absolute",
            left: cx - 480,
            top: cy - 480,
            width: 960,
            height: 960,
            borderRadius: "50%",
            background: `repeating-conic-gradient(from ${frame * 0.5}deg, ${alpha(theme.accent, 0.14)} 0deg 10deg, transparent 10deg 24deg)`,
            maskImage: "radial-gradient(circle closest-side, black 0%, black 35%, transparent 86%)",
            WebkitMaskImage: "radial-gradient(circle closest-side, black 0%, black 35%, transparent 86%)",
            opacity: interpolate(frame, [0, 12], [0, 1], clamp),
          }}
        />
        {Array.from({ length: RAIN_PIECES }, (_, i) => {
          const fall = (frame * (5 + random(`rain-speed-${i}`) * 5) + random(`rain-offset-${i}`) * 860) % 860;
          const w = 14 + random(`rain-w-${i}`) * 12;
          return (
            <div
              key={`rain-${i}`}
              style={{
                position: "absolute",
                left: STAGE.left + random(`rain-x-${i}`) * STAGE.width + Math.sin(frame / 11 + i) * 26,
                top: STAGE.top - 30 + fall,
                width: w,
                height: w * (i % 2 === 0 ? 0.5 : 1),
                borderRadius: i % 3 === 0 ? "50%" : 3,
                background: colors[i % colors.length],
                opacity: interpolate(fall, [0, 60, 700, 860], [0, 1, 1, 0]) * interpolate(frame, [0, 10], [0, 1], clamp),
                transform: `rotate(${frame * (6 + (i % 5)) + i * 47}deg) scaleY(${Math.cos(frame / 5 + i)})`,
              }}
            />
          );
        })}
        {Array.from({ length: BURST_PIECES }, (_, i) => {
          // Dua "meriam" konfeti di kiri-kanan bawah stage, menembak ke atas lalu jatuh.
          const fromLeft = i % 2 === 0;
          const t = Math.max(0, frame - 2 - Math.floor(random(`pop-delay-${i}`) * 6));
          const angle = (fromLeft ? -1 : 1) * (0.25 + random(`pop-angle-${i}`) * 0.9);
          const speed = 26 + random(`pop-speed-${i}`) * 22;
          const size = 14 + random(`pop-size-${i}`) * 14;
          return (
            <div
              key={`pop-${i}`}
              style={{
                position: "absolute",
                left: (fromLeft ? STAGE.left + 40 : STAGE.left + STAGE.width - 40) + Math.sin(-angle) * speed * t * 0.55,
                top: cy + 330 - Math.cos(angle) * speed * t + 0.62 * t * t,
                width: size,
                height: size * (i % 3 === 0 ? 1 : 0.5),
                borderRadius: i % 3 === 0 ? "50%" : 3,
                background: colors[(i + 1) % colors.length],
                opacity: interpolate(t, [0, 2, 48, 62], [0, 1, 1, 0], clamp),
                transform: `rotate(${t * 14 + i * 31}deg)`,
              }}
            />
          );
        })}
        <Emoji
          size={150}
          style={{
            position: "absolute",
            left: 760,
            top: BURST_Y - 175,
            transform: `scale(${pop(frame, 5, 1)}) rotate(${12 + Math.sin(frame / 7) * 8}deg)`,
          }}
        >
          🎉
        </Emoji>
        <div
          style={{
            position: "absolute",
            left: 140,
            width: 800,
            top: 720,
            height: 480,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <div
            style={{
              fontSize: titleSize,
              fontWeight: 800,
              lineHeight: 1.26,
              letterSpacing: "-0.02em",
              textAlign: "center",
              textWrap: "balance",
              color: theme.text,
              opacity: Math.min(1, titleIn * 2),
              transform: `translateY(${(1 - titleIn) * 50}px) scale(${0.8 + 0.2 * titleIn})`,
            }}
          >
            <TermTitle title={title} term={term} fontSize={titleSize} theme={theme} chipIn={pop(frame, 15, 0.9)} />
          </div>
        </div>
      </div>
      <Burst at={{ x: 540, y: BURST_Y }} text={english ? "CONGRATS!" : "SELAMAT!"} color={theme.accent2} fontSize={150} from={0} to={until - EXIT_FRAMES} />
    </>
  );
};

/** Scene penutup: momen "Selamat, kamu udah bikin …" sampai `followAt`, lalu kartu follow. */
export const CtaScene = ({ scene, beat, durationInFrames, followAt }: CtaSceneProps) => {
  const { theme, handle, locale } = useReel();
  const cardFrom = Math.max(0, followAt);
  return (
    <>
      {cardFrom > 0 ? <Celebration scene={scene} beat={beat} until={cardFrom} /> : null}
      <Sequence from={cardFrom} name="Kartu follow">
        <CtaCard scene={scene} handle={handle} theme={theme} locale={locale} durationInFrames={durationInFrames - cardFrom} />
      </Sequence>
    </>
  );
};

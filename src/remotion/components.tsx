import type { CSSProperties, ReactNode } from "react";
import { interpolate, useCurrentFrame, useVideoConfig } from "remotion";
import { useReel } from "./context";
import { EMOJI_STACK } from "./fonts";
import { clamp, enter, progress } from "./lib/anim";
import { splitWords } from "./lib/text";
import { alpha } from "./theme";

/** Area konten utama scene: y 410-1240, x 90-950 (di bawah header, aman dari UI Instagram). */
export const STAGE = { top: 410, left: 90, width: 860, height: 830 } as const;

export const Stage = ({ children, style }: { children: ReactNode; style?: CSSProperties }) => (
  <div
    style={{
      position: "absolute",
      ...STAGE,
      display: "flex",
      flexDirection: "column",
      alignItems: "center",
      justifyContent: "center",
      ...style,
    }}
  >
    {children}
  </div>
);

export const Emoji = ({ children, size, style }: { children: string; size: number; style?: CSSProperties }) => (
  <span
    style={{
      fontFamily: EMOJI_STACK,
      fontSize: size,
      lineHeight: 1,
      display: "inline-block",
      fontWeight: 400,
      ...style,
    }}
  >
    {children}
  </span>
);

type RichTextProps = {
  text: string;
  highlight?: readonly string[];
  fontSize: number;
  /** Frame mulai kata pertama muncul. */
  start?: number;
  /** Jeda antar kata (frame). */
  stagger?: number;
  anim?: "pop" | "rise" | "none";
  color?: string;
  weight?: 600 | 800;
};

/** Teks dengan animasi per kata + highlight warna aksen dan blok marker yang menyapu masuk. */
export const RichText = ({ text, highlight = [], fontSize, start = 0, stagger = 2, anim = "rise", color, weight = 800 }: RichTextProps) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const { theme } = useReel();
  const words = splitWords(text, highlight);
  return (
    <div
      style={{
        fontSize,
        fontWeight: weight,
        lineHeight: 1.14,
        color: color ?? theme.text,
        textAlign: "center",
        textWrap: "balance",
        overflowWrap: "anywhere",
        letterSpacing: "-0.01em",
      }}
    >
      {words.map((segments, i) => {
        const delay = start + i * stagger;
        const s = anim === "none" ? 1 : enter(frame, fps, delay, anim === "pop" ? { damping: 11 } : {});
        const wordStyle: CSSProperties =
          anim === "pop"
            ? { opacity: Math.min(1, s * 1.6), transform: `scale(${interpolate(s, [0, 1], [0.3, 1])})` }
            : anim === "rise"
              ? { opacity: Math.min(1, s * 1.4), transform: `translateY(${interpolate(s, [0, 1], [0.45, 0])}em)` }
              : {};
        const wipe = progress(frame, delay + 6, delay + 16);
        return (
          <span key={i}>
            {i > 0 ? " " : null}
            <span style={{ display: "inline-block", ...wordStyle }}>
              {segments.map((seg, j) =>
                seg.highlighted ? (
                  <span key={j} style={{ position: "relative", display: "inline-block", isolation: "isolate", color: theme.accentText }}>
                    <span
                      style={{
                        position: "absolute",
                        left: "-0.08em",
                        right: "-0.08em",
                        bottom: "0.06em",
                        height: "0.42em",
                        borderRadius: "0.12em",
                        background: alpha(theme.accent, theme.light ? 0.22 : 0.3),
                        transform: `scaleX(${wipe})`,
                        transformOrigin: "left center",
                        zIndex: -1,
                      }}
                    />
                    {seg.text}
                  </span>
                ) : (
                  <span key={j}>{seg.text}</span>
                ),
              )}
            </span>
          </span>
        );
      })}
    </div>
  );
};

/** Pill kecil (kicker/label). */
export const Pill = ({
  children,
  bg,
  color,
  fontSize = 34,
  style,
}: {
  children: ReactNode;
  bg: string;
  color: string;
  fontSize?: number;
  style?: CSSProperties;
}) => (
  <div
    style={{
      display: "inline-flex",
      alignItems: "center",
      gap: fontSize * 0.35,
      padding: `${fontSize * 0.32}px ${fontSize * 0.7}px`,
      borderRadius: 999,
      background: bg,
      color,
      fontSize,
      fontWeight: 800,
      lineHeight: 1.1,
      letterSpacing: "0.04em",
      whiteSpace: "nowrap",
      ...style,
    }}
  >
    {children}
  </div>
);

/** Gaya masuk standar: fade + naik/scale dari spring `s` (0→1). */
export const enterStyle = (s: number, distance = 60, fromScale = 0.92): CSSProperties => ({
  opacity: interpolate(s, [0, 0.6], [0, 1], clamp),
  transform: `translateY(${(1 - s) * distance}px) scale(${interpolate(s, [0, 1], [fromScale, 1])})`,
});

import type { CSSProperties } from "react";
import { interpolate, useCurrentFrame, useVideoConfig } from "remotion";
import type { ReelProps, Scene } from "../../shared/script-schema";
import { FONT_STACK } from "../fonts";
import { clamp, enter, EXIT_FRAMES } from "../lib/anim";
import { splitTerm, textWidthEm } from "../lib/text";
import { sceneDurations, sceneIndexAt, sceneStarts } from "../lib/timeline";
import { alpha, getTheme } from "../theme";
import { TermTitle } from "./TermTitle";

const LEFT = 64;
const TOP = 232;
const MAX_WIDTH = 950;
/** Judul masuk sedikit setelah kicker; kotak istilah pop beberapa frame kemudian. */
const TITLE_DELAY = 2;
const CHIP_DELAY = 7;

type Header = { kicker: string; title: string; term: string };

/** Props lama tanpa kicker/title → string kosong (barisnya dilewati). */
const headerOf = (scene: Scene | undefined): Header => ({
  kicker: (scene?.kicker ?? "").trim(),
  title: (scene?.title ?? "").trim(),
  term: (scene?.term ?? "").trim(),
});

/** 50px bila muat satu baris (turun sampai 44px), selain itu dua baris yang mengecil sampai ~40px. */
const titleFontSize = ({ title, term }: Header): number => {
  const parts = splitTerm(title, term);
  const em = textWidthEm(parts.before + parts.term + parts.after);
  const chip = parts.term ? 40 : 0;
  for (let size = 50; size >= 44; size -= 2) if (em * size + chip <= MAX_WIDTH) return size;
  // Dua baris: sisakan ruang untuk kata yang turun utuh; di bawah 40px hanya untuk judul di luar batas skema.
  for (let size = 46; size > 32; size -= 2) if (em * size + chip <= MAX_WIDTH * 1.8) return size;
  return 32;
};

/** Masuk: spring naik dari bawah. Keluar: fade + geser ke atas di ~6 frame terakhir scene. */
const lineMotion = (enterIn: number, exitOut: number): CSSProperties => ({
  opacity: interpolate(enterIn, [0, 0.5], [0, 1], clamp) * (1 - exitOut),
  transform: `translateY(${(1 - enterIn) * 26 - exitOut * 16}px)`,
});

/**
 * Header babak gaya referensi (kiri atas, y≈232–400): kicker kecil kapital dengan titik aksen, lalu judul tebal
 * dengan istilah kunci di kotak aksen. Berganti tiap scene: yang lama fade/geser keluar, yang baru spring masuk.
 * Baris yang isinya sama dengan scene sebelah tidak dianimasikan ulang.
 */
export const HeaderBar = (props: ReelProps) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const theme = getTheme(props);
  const durations = sceneDurations(props);
  const starts = sceneStarts(props.timings).slice(0, durations.length);
  const index = sceneIndexAt(starts, frame);
  if (index < 0) return null;

  const scenes = props.script.scenes;
  const header = headerOf(scenes[index]);
  const previous = index > 0 ? headerOf(scenes[index - 1]) : null;
  const next = index + 1 < durations.length ? headerOf(scenes[index + 1]) : null;
  const local = frame - starts[index];
  const duration = durations[index];

  const sameTitle = (other: Header | null) => other !== null && other.title === header.title && other.term === header.term;
  const exit = duration > EXIT_FRAMES * 2 ? interpolate(local, [duration - EXIT_FRAMES, duration - 1], [0, 1], clamp) : 0;
  // Scene pertama langsung tampil (frame 0 = cover), sesudahnya hanya baris yang berubah yang dianimasikan.
  const kickerEnters = previous !== null && previous.kicker !== header.kicker;
  const titleEnters = previous !== null && !sameTitle(previous);
  const kickerExit = next !== null && next.kicker !== header.kicker ? exit : 0;
  const titleExit = next !== null && !sameTitle(next) ? exit : 0;
  const spring = { damping: 13, stiffness: 180 };
  const kickerIn = kickerEnters ? enter(local, fps, 0, spring) : 1;
  const titleIn = titleEnters ? enter(local, fps, TITLE_DELAY, spring) : 1;
  const chipIn = titleEnters ? enter(local, fps, CHIP_DELAY, { damping: 9, stiffness: 220 }) : 1;
  const fontSize = titleFontSize(header);

  return (
    <div
      style={{
        position: "absolute",
        left: LEFT,
        top: TOP,
        width: MAX_WIDTH,
        display: "flex",
        flexDirection: "column",
        alignItems: "flex-start",
        gap: 8,
        fontFamily: FONT_STACK,
        color: theme.text,
        // Halo sewarna background: tetap terbaca di atas visual 3D yang ramai.
        textShadow: `0 0 14px ${alpha(theme.bgTop, 0.85)}`,
      }}
    >
      {header.kicker ? (
        <div style={{ display: "flex", alignItems: "center", gap: 12, height: 30, ...lineMotion(kickerIn, kickerExit) }}>
          <span style={{ flex: "0 0 10px", height: 10, borderRadius: "50%", background: theme.accent }} />
          <span
            style={{
              fontSize: 24,
              fontWeight: 800,
              lineHeight: "30px",
              letterSpacing: "0.14em",
              textTransform: "uppercase",
              whiteSpace: "nowrap",
              opacity: 0.7,
            }}
          >
            {header.kicker}
          </span>
        </div>
      ) : null}
      {header.title || header.term ? (
        <div
          style={{
            fontSize,
            fontWeight: 800,
            lineHeight: 1.3,
            letterSpacing: "-0.02em",
            textWrap: "balance",
            ...lineMotion(titleIn, titleExit),
          }}
        >
          <TermTitle title={header.title} term={header.term} fontSize={fontSize} theme={theme} chipIn={chipIn} />
        </div>
      ) : null}
    </div>
  );
};

import { Easing, interpolate, useCurrentFrame } from "remotion";
import { findWordFrame } from "../../shared/beats";
import { pop, pulse } from "../agent/kit/motion";
import { safeLocale, useReel } from "../context";
import { clamp } from "../lib/anim";
import { fitFontSize, formatNumber, textWidthEm } from "../lib/text";
import { alpha } from "../theme";
import { beatCues, cameraStyle, EmojiActor, SceneFx } from "./fx";
import type { SceneProps } from "./types";

const ACTOR = { cx: 540, cy: 590, size: 210 } as const;
const CARD_TOP = 770;
const CARD_HEIGHT = 450;
const CARD_WIDTH = 820;
const COUNT_FRAMES = 24;

/**
 * Babak satu angka sebagai "kartu statistik" gaya referensi: emoji-aktor di atas, kartu terang miring berisi angka
 * besar yang menghitung naik tepat saat angkanya diucapkan (efek suara pertama / kata kunci pertama), lalu keterangannya.
 */
export const NumberScene = ({ scene, beat, durationInFrames }: SceneProps<"number">) => {
  const frame = useCurrentFrame();
  const { theme, locale, english } = useReel();
  const cues = beatCues(beat, english);
  const decimals = scene.decimals ?? 0;
  const loc = safeLocale(locale);
  const prefix = scene.prefix ?? "";
  const suffix = scene.suffix ?? "";

  const firstKeyword = beat.keywords.length > 0 ? findWordFrame(beat, beat.keywords[0]) : null;
  const spokenAt = cues.length > 0 ? cues[0].at : firstKeyword === null ? 10 : firstKeyword - beat.from;
  const countAt = Math.min(Math.max(4, spokenAt), Math.max(4, durationInFrames - COUNT_FRAMES - 20));
  const t = interpolate(frame, [countAt, countAt + COUNT_FRAMES], [0, 1], { ...clamp, easing: Easing.out(Easing.cubic) });
  const shown = formatNumber(scene.value * t, loc, decimals);
  const final = formatNumber(scene.value, loc, decimals);

  // Lebar total = angka + prefix/suffix (55% ukuran), dibatasi lebar kartu dan 210px.
  const widthEm = textWidthEm(final) + (textWidthEm(prefix) + textWidthEm(suffix)) * 0.55;
  const numberSize = Math.max(72, Math.min(210, Math.floor((CARD_WIDTH - 110) / Math.max(widthEm, 0.1))));
  const labelSize = fitFontSize(scene.label, { width: CARD_WIDTH - 110, maxLines: 3, max: 46, min: 34 });
  const cardIn = pop(frame, countAt - 5, 0.7);
  const landed = 1 + 0.09 * pulse(frame, countAt + COUNT_FRAMES, 10);

  return (
    <>
      <div style={cameraStyle(frame, beat, cues)}>
        <EmojiActor emoji={scene.emoji ?? "📊"} {...ACTOR} cues={cues} cheerAt={countAt + COUNT_FRAMES} />
        <div
          style={{
            position: "absolute",
            left: (1080 - CARD_WIDTH) / 2,
            width: CARD_WIDTH,
            top: CARD_TOP,
            height: CARD_HEIGHT,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <div
            style={{
              maxWidth: CARD_WIDTH,
              boxSizing: "border-box",
              padding: "30px 52px 38px",
              borderRadius: 48,
              background: theme.light ? "rgba(255,255,255,0.94)" : alpha(theme.bgTop, 0.82),
              border: `3px solid ${theme.border}`,
              boxShadow: "0 22px 54px rgba(30,20,10,0.26)",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              gap: 10,
              opacity: Math.min(1, cardIn * 2),
              transform: `scale(${0.6 + 0.4 * cardIn}) rotate(${-2 - (1 - cardIn) * 8}deg)`,
            }}
          >
            <div
              style={{
                fontSize: numberSize,
                fontWeight: 800,
                lineHeight: 1.05,
                color: theme.text,
                whiteSpace: "nowrap",
                fontVariantNumeric: "tabular-nums",
                letterSpacing: "-0.03em",
                transform: `scale(${landed})`,
              }}
            >
              {prefix ? <span style={{ fontSize: "0.55em", color: theme.accentText }}>{prefix}</span> : null}
              {shown}
              {suffix ? <span style={{ fontSize: "0.55em", color: theme.accentText }}>{suffix}</span> : null}
            </div>
            <div style={{ width: 120, height: 8, borderRadius: 4, background: theme.accent, transform: `scaleX(${t})` }} />
            <div
              style={{
                fontSize: labelSize,
                fontWeight: 600,
                lineHeight: 1.22,
                color: theme.textMuted,
                textAlign: "center",
                textWrap: "balance",
              }}
            >
              {scene.label}
            </div>
          </div>
        </div>
      </div>
      {/* Label hanya di sisi atas aktor supaya tidak menimpa kartu angka. */}
      <SceneFx beat={beat} cues={cues} {...ACTOR} statusAt={{ x: ACTOR.cx, y: 446 }} calloutSlots={2} />
    </>
  );
};

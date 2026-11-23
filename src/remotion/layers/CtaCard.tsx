import { useContext, useMemo } from "react";
import { interpolate, useCurrentFrame, useVideoConfig } from "remotion";
import type { SceneOf } from "../../shared/script-schema";
import { Emoji, enterStyle, RichText, Stage } from "../components";
import { ReelContext } from "../context";
import { FONT_STACK, loadEmojiFor } from "../fonts";
import { clamp, enter } from "../lib/anim";
import { fitFontSize, textWidthEm } from "../lib/text";
import { alpha, type Theme } from "../theme";

type CtaCardProps = {
  scene: SceneOf<"cta">;
  /** Handle akun, mis. "@faktakecil"; kosong = tombol hanya "Follow". */
  handle: string;
  theme: Theme;
  durationInFrames: number;
  /** Locale untuk label tombol aksi (default id-ID). */
  locale?: string;
};

const ACTIONS_ID = [
  { emoji: "🔖", label: "Simpan" },
  { emoji: "📤", label: "Bagikan" },
  { emoji: "💬", label: "Komentar" },
];
const ACTIONS_EN = [
  { emoji: "🔖", label: "Save" },
  { emoji: "📤", label: "Share" },
  { emoji: "💬", label: "Comment" },
];

const FOLLOW_AT = 18;

/** Kartu follow standar untuk scene CTA (selalu scene terakhir). Frame relatif terhadap awal scene. */
export const CtaCard = ({ scene, handle, theme, durationInFrames, locale = "id-ID" }: CtaCardProps) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const parent = useContext(ReelContext);
  const english = locale.toLowerCase().startsWith("en");
  const actions = english ? ACTIONS_EN : ACTIONS_ID;
  const cleanHandle = handle.trim();
  // Emoji kartu ini selalu dimuat, juga saat dipakai engine lain tanpa Reel.tsx.
  const emojiText = scene.text + (scene.subtext ?? "");
  useMemo(() => loadEmojiFor(emojiText), [emojiText]);

  const textSize = fitFontSize(scene.text, { width: 780, maxLines: 3, max: 96, min: 62 });
  const subSize = scene.subtext ? fitFontSize(scene.subtext, { width: 740, maxLines: 2, max: 42, min: 32 }) : 0;
  const followLabel = cleanHandle ? `Follow ${cleanHandle}` : "Follow";
  const followSize = Math.min(48, Math.floor(640 / (textWidthEm(followLabel) * 1.02)));

  const followIn = enter(frame, fps, FOLLOW_AT, { damping: 9 });
  const pulse = 1 + Math.max(0, Math.sin((frame - FOLLOW_AT) / 6)) * 0.06;
  const ring = (Math.max(0, frame - FOLLOW_AT) % 30) / 30;
  const cardIn = enter(frame, fps, 0, { damping: 14 });
  const exitHint = interpolate(frame, [durationInFrames - 20, durationInFrames], [0, 1], clamp);

  return (
    <ReelContext.Provider value={{ ...parent, theme, locale, english, handle: cleanHandle }}>
      <Stage style={{ fontFamily: FONT_STACK }}>
        <div
          style={{
            width: 860,
            boxSizing: "border-box",
            padding: "48px 30px",
            borderRadius: 52,
            background: alpha(theme.bgTop, theme.light ? 0.8 : 0.72),
            border: `3px solid ${theme.border}`,
            boxShadow: "0 30px 80px rgba(0,0,0,0.25)",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: 40,
            ...enterStyle(cardIn, 60, 0.92),
          }}
        >
        <RichText text={scene.text} fontSize={textSize} anim="pop" start={4} stagger={3} color={theme.text} />
        <div style={{ position: "relative", transform: `scale(${followIn * pulse})` }}>
          {frame >= FOLLOW_AT ? (
            <div
              style={{
                position: "absolute",
                inset: 0,
                borderRadius: 999,
                border: `4px solid ${theme.accent}`,
                transform: `scale(${1 + ring * 0.25})`,
                opacity: (1 - ring) * (1 - exitHint),
              }}
            />
          ) : null}
          <div
            style={{
              padding: "28px 56px",
              borderRadius: 999,
              background: theme.accent,
              color: theme.onAccent,
              fontSize: followSize,
              fontWeight: 800,
              whiteSpace: "nowrap",
              boxShadow: `0 16px 40px ${alpha(theme.accent, 0.4)}`,
            }}
          >
            {followLabel}
          </div>
        </div>
        <div style={{ display: "flex", gap: 16, alignItems: "center" }}>
          {actions.map((a, i) => {
            const s = enter(frame, fps, FOLLOW_AT + 8 + i * 4, { damping: 10, stiffness: 200 });
            return (
              <div
                key={a.label}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 10,
                  padding: "14px 22px",
                  borderRadius: 999,
                  background: theme.surface,
                  border: `3px solid ${theme.border}`,
                  fontSize: 30,
                  fontWeight: 800,
                  color: theme.text,
                  whiteSpace: "nowrap",
                  transform: `scale(${s})`,
                  opacity: interpolate(s, [0, 0.3], [0, 1], clamp),
                }}
              >
                <Emoji size={40}>{a.emoji}</Emoji>
                {a.label}
              </div>
            );
          })}
        </div>
        {scene.subtext ? (
          <div style={{ maxWidth: 760, ...enterStyle(enter(frame, fps, FOLLOW_AT + 14), 30) }}>
            <RichText text={scene.subtext} fontSize={subSize} anim="none" weight={600} color={theme.textMuted} />
          </div>
        ) : null}
        </div>
      </Stage>
    </ReelContext.Provider>
  );
};

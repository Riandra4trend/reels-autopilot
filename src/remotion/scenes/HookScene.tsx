import { useCurrentFrame } from "remotion";
import { pop } from "../agent/kit/motion";
import { RichText } from "../components";
import { useReel } from "../context";
import { fitFontSize } from "../lib/text";
import { alpha } from "../theme";
import { beatCues, cameraStyle, EmojiActor, SceneFx } from "./fx";
import type { SceneProps } from "./types";

const ACTOR = { cx: 540, cy: 610, size: 240 } as const;
const TEXT_TOP = 790;
const TEXT_HEIGHT = 430;

/**
 * Pembuka: emoji-aktor di atas, hook ringkas besar di bawahnya (kata muncul satu-satu), ditambah anotasi yang
 * mengikuti narasi. Hook berupa pertanyaan mendapat badge "?" yang berdenyut.
 */
export const HookScene = ({ scene, beat }: SceneProps<"hook">) => {
  const frame = useCurrentFrame();
  const { theme, english } = useReel();
  const cues = beatCues(beat, english);
  const hasEmoji = Boolean(scene.emoji);
  const isQuestion = scene.text.trim().endsWith("?");
  const top = hasEmoji ? TEXT_TOP : 430;
  const height = hasEmoji ? TEXT_HEIGHT : 790;
  const fontSize = fitFontSize(scene.text, { width: 860, maxLines: hasEmoji ? 4 : 6, max: hasEmoji ? 100 : 116, min: 64 });
  const badgeIn = pop(frame, 10, 0.9);
  const pulse = 1 + Math.sin(frame / 5) * 0.07;

  return (
    <>
      <div style={cameraStyle(frame, beat, cues)}>
        {scene.emoji ? <EmojiActor emoji={scene.emoji} {...ACTOR} cues={cues} /> : null}
        {isQuestion ? (
          <div
            style={{
              position: "absolute",
              left: hasEmoji ? ACTOR.cx + ACTOR.size * 0.32 : 880,
              top: hasEmoji ? ACTOR.cy - ACTOR.size * 0.62 : 430,
              width: 92,
              height: 92,
              borderRadius: "50%",
              background: theme.accent,
              color: theme.onAccent,
              border: "4px solid #ffffff",
              boxSizing: "border-box",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              fontSize: 60,
              fontWeight: 800,
              boxShadow: `0 0 0 ${10 * pulse}px ${alpha(theme.accent, 0.25)}`,
              transform: `scale(${badgeIn * pulse}) rotate(12deg)`,
            }}
          >
            ?
          </div>
        ) : null}
        <div
          style={{
            position: "absolute",
            left: 110,
            width: 860,
            top,
            height,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <RichText text={scene.text} highlight={scene.highlight} fontSize={fontSize} anim="pop" start={hasEmoji ? 6 : 2} stagger={3} />
        </div>
      </div>
      {/* Anotasi menempel ke aktor; label hanya di sisi atasnya supaya tidak menimpa teks hook. */}
      {hasEmoji ? <SceneFx beat={beat} cues={cues} {...ACTOR} statusAt={{ x: ACTOR.cx, y: 446 }} calloutSlots={2} /> : null}
    </>
  );
};

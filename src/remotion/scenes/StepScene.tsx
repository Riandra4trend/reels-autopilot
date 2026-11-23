import { useCurrentFrame } from "remotion";
import { findWordFrame } from "../../shared/beats";
import { pop } from "../agent/kit/motion";
import { useReel } from "../context";
import { TermTitle } from "../layers/TermTitle";
import { textWidthEm } from "../lib/text";
import { beatCues, cameraStyle, EmojiActor, SceneFx } from "./fx";
import type { SceneProps } from "./types";

const ACTOR = { cx: 540, cy: 690, size: 300 } as const;

/**
 * Babak cerita "bikin dari nol": emoji jadi aktor yang kena masalah lalu pulih saat solusi datang, dikelilingi
 * label kata kunci, kata komik, dan panah; istilah kunci muncul sebagai kata besar tepat saat diucapkan.
 * Kicker/judul ada di header.
 */
export const StepScene = ({ scene, beat, durationInFrames }: SceneProps<"step">) => {
  const frame = useCurrentFrame();
  const { theme, english } = useReel();
  const cues = beatCues(beat, english);
  const term = beat.term ?? "";
  // Istilah muncul saat diucapkan; bila tidak ada di narasi, di sepertiga awal scene.
  const spoken = term ? findWordFrame(beat, term) : null;
  const termAt = spoken === null ? Math.round(durationInFrames * 0.35) : spoken - beat.from;
  const termSize = term ? Math.min(104, Math.floor(700 / (textWidthEm(term) * 1.05))) : 0;

  return (
    <>
      <div style={cameraStyle(frame, beat, cues)}>
        <EmojiActor emoji={scene.emoji} {...ACTOR} cues={cues} cheerAt={term ? termAt : undefined} />
        {term ? (
          <div
            style={{
              position: "absolute",
              left: 0,
              right: 0,
              top: 980,
              height: 170,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              fontSize: termSize,
              fontWeight: 800,
              letterSpacing: "-0.02em",
              transform: "rotate(-2deg)",
            }}
          >
            <TermTitle title="" term={term} fontSize={termSize} theme={theme} chipIn={pop(frame, termAt, 0.9)} />
          </div>
        ) : null}
      </div>
      <SceneFx beat={beat} cues={cues} {...ACTOR} statusAt={{ x: ACTOR.cx, y: 918 }} />
    </>
  );
};

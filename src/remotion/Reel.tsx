import { useMemo, type ReactNode } from "react";
import { AbsoluteFill, interpolate, Sequence, useCurrentFrame } from "remotion";
import type { ReelProps } from "../shared/script-schema";
import { KitProvider } from "./agent/kit/overlays";
import { ReelContext, type ReelContextValue } from "./context";
import { FONT_STACK, loadEmojiFor } from "./fonts";
import { Captions, followCardFrame, getTheme, HeaderBar, ReelAudio, sceneDurations, sceneStarts } from "./layers";
import { Background } from "./layers/Background";
import { clamp, EXIT_FRAMES } from "./lib/anim";
import { reelBeats } from "./lib/timeline";
import { SceneView } from "./scenes";

/** Scene tidak pernah menggambar di pita header: tepi atasnya memudar di y≈350–410. */
const HEADER_MASK = "linear-gradient(to bottom, transparent 350px, black 410px)";

/** Wrapper scene: keluar dengan fade + naik sedikit di ~6 frame terakhir. */
const SceneExit = ({ durationInFrames, children }: { durationInFrames: number; children: ReactNode }) => {
  const frame = useCurrentFrame();
  const exitStart = Math.max(0, durationInFrames - EXIT_FRAMES);
  const t = durationInFrames > EXIT_FRAMES * 2 ? interpolate(frame, [exitStart, durationInFrames - 1], [0, 1], clamp) : 0;
  return (
    <AbsoluteFill style={{ maskImage: HEADER_MASK, WebkitMaskImage: HEADER_MASK }}>
      <AbsoluteFill style={{ opacity: 1 - t, transform: `translateY(${-40 * t}px)` }}>{children}</AbsoluteFill>
    </AbsoluteFill>
  );
};

/**
 * Engine template: background + scene per tipe ("teater emoji"), ditimpa overlay & audio bersama (layers).
 * Anotasi scene (kata komik, label, panah) memakai kit overlay engine agent supaya bahasa desainnya satu.
 */
export const Reel = (props: ReelProps) => {
  const { script, timings, handle, locale, brand } = props;
  const durations = sceneDurations(props);
  const starts = sceneStarts(timings);
  const scenes = script.scenes.slice(0, durations.length);
  const beats = useMemo(() => reelBeats({ script, timings }), [script, timings]);
  const followCard = followCardFrame(props);

  const scriptKey = JSON.stringify(script);
  useMemo(() => loadEmojiFor(scriptKey), [scriptKey]);

  const ctx = useMemo<ReelContextValue>(
    () => ({
      theme: getTheme({ script, brand }),
      locale,
      english: locale.toLowerCase().startsWith("en"),
      handle: handle.trim(),
      brand,
    }),
    [script, brand, locale, handle],
  );

  return (
    <ReelContext.Provider value={ctx}>
      <AbsoluteFill style={{ fontFamily: FONT_STACK, color: ctx.theme.text }}>
        <Background sceneStarts={starts.slice(0, durations.length)} />
        {/* Frame di dalam scene relatif terhadap Sequence-nya; batas kartu follow diatur scene cta sendiri. */}
        <KitProvider palette={ctx.theme} followCardFrom={Infinity}>
          {scenes.map((scene, i) => {
            const end = starts[i] + durations[i];
            return (
              <Sequence key={i} from={starts[i]} durationInFrames={durations[i]} name={`${i + 1}. ${scene.type}`}>
                <SceneExit durationInFrames={durations[i]}>
                  <SceneView
                    scene={scene}
                    durationInFrames={durations[i]}
                    beat={beats[i]}
                    followAt={followCard >= starts[i] && followCard < end ? followCard - starts[i] : 0}
                  />
                </SceneExit>
              </Sequence>
            );
          })}
        </KitProvider>
        <HeaderBar {...props} />
        <Captions {...props} />
        <ReelAudio {...props} />
      </AbsoluteFill>
    </ReelContext.Provider>
  );
};

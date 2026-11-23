import { useMemo, type ComponentType } from "react";
import { AbsoluteFill, Composition, Sequence, type CalculateMetadataFunction } from "remotion";
import { buildBeats } from "../../shared/beats";
import { REEL_COMPOSITION_ID, REEL_FPS, REEL_HEIGHT, REEL_WIDTH } from "../../shared/constants";
import type { ReelProps } from "../../shared/script-schema";
import { FONT_STACK, loadEmojiFor } from "../fonts";
import { BrandBadge, Captions, CtaCard, followCardFrame, getTheme, HeaderBar, ReelAudio } from "../layers";
import { totalFrames } from "../lib/timeline";
import { alpha } from "../theme";
import { jalanRayaProps } from "./examples/sample-agent-props";
import { KitProvider, type VisualProps } from "./kit";

const calculateMetadata: CalculateMetadataFunction<ReelProps> = ({ props }) => ({
  durationInFrames: totalFrames(props),
});

type AgentRootOptions = {
  /** Props untuk Studio/QA (default: contoh "jalan raya"); pipeline selalu mengirim inputProps sendiri. */
  defaultProps?: ReelProps;
  /** Default "Reel" (yang dipakai pipeline). */
  id?: string;
};

/**
 * Root engine agent: `Visual` buatan Claude (layar penuh, memiliki dunia & langit sendiri) ditimpa overlay bersama —
 * scrim atas, header babak, badge brand (beat brand), kartu follow (mulai `followCardFrom`), caption — dan audio.
 */
export const makeAgentRoot = (
  Visual: ComponentType<VisualProps>,
  { defaultProps = jalanRayaProps, id = REEL_COMPOSITION_ID }: AgentRootOptions = {},
) => {
  const AgentReel = (props: ReelProps) => {
    const { script, timings, locale, brand, handle } = props;
    const beats = useMemo(() => buildBeats(script, timings), [script, timings]);
    const palette = useMemo(() => getTheme({ script, brand }), [script, brand]);
    const durationInFrames = totalFrames(props);
    const followCardFrom = followCardFrame(props);
    const scriptKey = JSON.stringify(script);
    useMemo(() => loadEmojiFor(scriptKey), [scriptKey]);
    const cta = script.scenes.findLast((scene) => scene.type === "cta");

    return (
      <AbsoluteFill style={{ fontFamily: FONT_STACK, background: palette.bgBottom }}>
        <KitProvider palette={palette} followCardFrom={followCardFrom}>
          <Visual
            script={script}
            beats={beats}
            durationInFrames={durationInFrames}
            followCardFrom={followCardFrom}
            locale={locale}
            palette={palette}
            brand={brand}
          />
        </KitProvider>
        {/* Visual bebas menggambar apa pun di atas; scrim sewarna tema menjaga header tetap terbaca. */}
        <AbsoluteFill
          style={{
            background: `linear-gradient(to bottom, ${alpha(palette.bgTop, 0.94)} 0px, ${alpha(palette.bgTop, 0.82)} 220px, ${alpha(palette.bgTop, 0.42)} 330px, ${alpha(palette.bgTop, 0)} 450px)`,
          }}
        />
        <HeaderBar {...props} />
        {beats.map((beat) => {
          const scene = script.scenes[beat.index];
          return scene.type === "brand" ? (
            <Sequence key={beat.index} from={beat.from} durationInFrames={beat.durationInFrames} name="Brand badge">
              <BrandBadge scene={scene} brand={brand} theme={palette} />
            </Sequence>
          ) : null;
        })}
        {cta && cta.type === "cta" && followCardFrom < durationInFrames ? (
          <Sequence from={followCardFrom} durationInFrames={durationInFrames - followCardFrom} name="Follow card">
            <CtaCard scene={cta} handle={handle} theme={palette} locale={locale} durationInFrames={durationInFrames - followCardFrom} />
          </Sequence>
        ) : null}
        <Captions {...props} />
        <ReelAudio {...props} />
      </AbsoluteFill>
    );
  };

  const AgentRoot = () => (
    <Composition
      id={id}
      component={AgentReel}
      width={REEL_WIDTH}
      height={REEL_HEIGHT}
      fps={REEL_FPS}
      durationInFrames={totalFrames(defaultProps)}
      defaultProps={defaultProps}
      calculateMetadata={calculateMetadata}
    />
  );
  return AgentRoot;
};

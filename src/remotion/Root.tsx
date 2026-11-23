import { Composition, type CalculateMetadataFunction } from "remotion";
import { REEL_COMPOSITION_ID, REEL_FPS, REEL_HEIGHT, REEL_WIDTH } from "../shared/constants";
import type { ReelProps } from "../shared/script-schema";
import { totalFrames } from "./lib/timeline";
import { Reel } from "./Reel";
import { sampleProps } from "./sample-props";

const calculateMetadata: CalculateMetadataFunction<ReelProps> = ({ props }) => ({
  durationInFrames: totalFrames(props),
});

export const Root = () => (
  <Composition
    id={REEL_COMPOSITION_ID}
    component={Reel}
    width={REEL_WIDTH}
    height={REEL_HEIGHT}
    fps={REEL_FPS}
    durationInFrames={totalFrames(sampleProps)}
    defaultProps={sampleProps}
    calculateMetadata={calculateMetadata}
  />
);

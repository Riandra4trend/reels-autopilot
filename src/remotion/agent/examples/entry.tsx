// Entry Studio/QA engine agent:
//   npm run studio:agent        (= remotion studio src/remotion/agent/examples/entry.tsx --public-dir=public)
// Komposisi "Reel"     = contoh video utuh gaya "bikin dari nol" (JalanRaya.tsx, props: sample-agent-props.ts).
// Komposisi "KitSheet" = katalog pose/ekspresi maskot + potongan dunia (frame 0–3, 10–15).
import { Composition, registerRoot } from "remotion";
import { REEL_FPS, REEL_HEIGHT, REEL_WIDTH } from "../../../shared/constants";
import { makeAgentRoot } from "../AgentRoot";
import { JalanRaya } from "./JalanRaya";
import { KIT_SHEET_FRAMES, KitSheet } from "./KitSheet";
import { jalanRayaProps } from "./sample-agent-props";

const JalanRayaRoot = makeAgentRoot(JalanRaya, { defaultProps: jalanRayaProps });

registerRoot(() => (
  <>
    <JalanRayaRoot />
    <Composition id="KitSheet" component={KitSheet} width={REEL_WIDTH} height={REEL_HEIGHT} fps={REEL_FPS} durationInFrames={KIT_SHEET_FRAMES} />
  </>
));

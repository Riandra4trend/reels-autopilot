import type { Beat } from "../../shared/beats";
import type { Scene } from "../../shared/script-schema";
import { BrandScene } from "./BrandScene";
import { CtaScene } from "./CtaScene";
import { HookScene } from "./HookScene";
import { NumberScene } from "./NumberScene";
import { StepScene } from "./StepScene";

type SceneViewProps = {
  scene: Scene;
  durationInFrames: number;
  /** Beat scene ini (frame absolut) untuk menyinkronkan animasi dengan kata yang diucapkan. */
  beat: Beat;
  /** Frame (relatif awal scene) saat kartu follow muncul; hanya dipakai scene cta. */
  followAt: number;
};

export const SceneView = ({ scene, durationInFrames, beat, followAt }: SceneViewProps) => {
  switch (scene.type) {
    case "hook":
      return <HookScene scene={scene} durationInFrames={durationInFrames} beat={beat} />;
    case "step":
      return <StepScene scene={scene} durationInFrames={durationInFrames} beat={beat} />;
    case "number":
      return <NumberScene scene={scene} durationInFrames={durationInFrames} beat={beat} />;
    case "brand":
      return <BrandScene scene={scene} durationInFrames={durationInFrames} beat={beat} />;
    case "cta":
      return <CtaScene scene={scene} durationInFrames={durationInFrames} beat={beat} followAt={followAt} />;
    default: {
      const unhandled: never = scene;
      throw new Error(`Scene type tidak dikenal: ${JSON.stringify(unhandled)}`);
    }
  }
};

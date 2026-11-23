/*
 * Visual kit engine agent — satu-satunya pintu import untuk `Visual.tsx` buatan Claude:
 *   import { Stage3D, Character, poseAt, wordFrame, … } from "../../../src/remotion/agent/kit";
 * Panduan lengkap + aturan gaya: KIT.md. Contoh utuh: examples/JalanRaya.tsx.
 */
export { EMOJI_STACK, FONT_STACK } from "../fonts";
export * from "./kit/core";
export * from "./kit/motion";
export * from "./kit/palette";
export * from "./kit/camera";
export { Stage3D } from "./kit/Stage3D";
export { useStage, type Stage } from "./kit/stage-context";
export * from "./kit/Character";
export * from "./kit/world";
export { Arrow, Burst, Callout, Chip, KitProvider, StatCard, ZONES, type Anchor, type ChipKind } from "./kit/overlays";

/**
 * Overlay & audio global yang dipakai bersama oleh engine template (Reel.tsx) dan engine visual agent.
 * HeaderBar/Captions/ReelAudio menerima `ReelProps` langsung; CtaCard & BrandBadge menerima scene + theme. Tanpa context.
 */
export { BrandBadge } from "./BrandBadge";
export { Captions } from "./Captions";
export { CtaCard } from "./CtaCard";
export { HeaderBar } from "./HeaderBar";
export { ReelAudio } from "./ReelAudio";
export { TermTitle } from "./TermTitle";
export { getTheme, type Theme } from "../theme";
export { followCardFrame, sceneDurations, sceneStarts } from "../lib/timeline";
export { EMOJI_STACK, FONT_STACK, loadEmojiFor } from "../fonts";

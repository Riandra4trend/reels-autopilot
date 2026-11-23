import type { CSSProperties, ReactElement } from "react";
import { interpolate, interpolateColors, random, useCurrentFrame } from "remotion";
import { findWordFrame, normalizeWord, type Beat } from "../../shared/beats";
import type { SfxId } from "../../shared/constants";
import { hop, pop, pulse, shake, squash } from "../agent/kit/motion";
import { Arrow, Burst, Callout, Chip } from "../agent/kit/overlays";
import { Emoji } from "../components";
import { useReel } from "../context";
import { clamp, EXIT_FRAMES } from "../lib/anim";
import { alpha } from "../theme";

/*
 * "Teater emoji" engine template: emoji besar jadi aktor yang bereaksi pada efek suara naskah (kena masalah →
 * lesu & berkeringat, solusi → melompat), ditimpa anotasi gaya referensi dari kit overlay engine agent:
 * kata komik, panah beban/solusi, label berpenunjuk untuk kata kunci, dan pil status.
 */

type Mood = "bad" | "good" | "neutral";

/** Arti tiap efek suara bagi animasi: suasana, hentakan (layar & aktor bergetar), dan kata komiknya. */
const SFX_FX: Record<SfxId, { mood: Mood; impact: boolean; id: string | null; en: string | null }> = {
  crack: { mood: "bad", impact: true, id: "KREK!", en: "CRACK!" },
  fall: { mood: "bad", impact: true, id: "WADUH!", en: "WHOA!" },
  fail: { mood: "bad", impact: false, id: "YAH…", en: "UH-OH!" },
  thud: { mood: "neutral", impact: true, id: "BRUKK!", en: "THUD!" },
  splash: { mood: "neutral", impact: true, id: "BYUR!", en: "SPLASH!" },
  whoosh: { mood: "neutral", impact: false, id: "WUSS!", en: "WHOOSH!" },
  pop: { mood: "neutral", impact: false, id: null, en: null },
  click: { mood: "good", impact: false, id: "KLIK!", en: "CLICK!" },
  success: { mood: "good", impact: false, id: "MANTAP!", en: "NICE!" },
  rise: { mood: "good", impact: false, id: null, en: null },
  ding: { mood: "good", impact: false, id: null, en: null },
};

export type Cue = {
  sound: SfxId;
  /** Frame relatif awal scene. */
  at: number;
  mood: Mood;
  impact: boolean;
  /** Kata komik (null = tanpa kata). */
  word: string | null;
};

/** Efek suara scene ini sebagai cue animasi, urut waktu. */
export const beatCues = (beat: Beat, english: boolean): Cue[] =>
  beat.sfx
    .map(({ sound, frame }) => {
      const fx = SFX_FX[sound];
      return { sound, at: frame - beat.from, mood: fx.mood, impact: fx.impact, word: english ? fx.en : fx.id };
    })
    .sort((a, b) => a.at - b.at);

/**
 * Seberapa "kena masalah" aktor di frame ini (0–1): naik di cue buruk, pulih di cue baik atau di `recoverAt`
 * (mis. saat istilah solusi disebut).
 */
const troubleLevel = (frame: number, cues: readonly Cue[], recoverAt: number | null): number => {
  const turns = cues.filter((cue) => cue.mood !== "neutral").map((cue) => ({ at: cue.at, bad: cue.mood === "bad" }));
  if (recoverAt !== null) turns.push({ at: recoverAt, bad: false });
  turns.sort((a, b) => a.at - b.at);
  let level = 0;
  for (const turn of turns) {
    if (turn.at > frame) break;
    level = interpolate(frame, [turn.at, turn.at + 7], [level, turn.bad ? 1 : 0], clamp);
  }
  return level;
};

/**
 * "Kamera" scene: push-in pelan (scene genap) atau pull-back (scene ganjil), hentakan zoom kecil di tiap efek
 * suara, dan getar di cue hentakan. Dipasang ke pembungkus isi scene.
 */
export const cameraStyle = (frame: number, beat: Beat, cues: readonly Cue[]): CSSProperties => {
  const travel = interpolate(frame, [0, beat.durationInFrames], beat.index % 2 === 0 ? [1, 1.07] : [1.07, 1], clamp);
  let punch = 0;
  let x = Math.sin(frame / 70 + beat.index) * 8;
  let y = 0;
  for (const cue of cues) {
    punch += pulse(frame, cue.at, 10) * 0.035;
    if (cue.impact) {
      x += shake(frame, cue.at, 14, 14, 0);
      y += shake(frame, cue.at, 10, 14, 1);
    }
  }
  return { position: "absolute", inset: 0, transformOrigin: "50% 40%", transform: `translate(${x}px, ${y}px) scale(${travel + punch})` };
};

const HOP_FRAMES = 48;
const RING_FRAMES = 54;
const RINGS = 3;
const PARTICLES = 12;
const SPARKS = 10;
const SPARK_FRAMES = 16;

type EmojiActorProps = {
  emoji: string;
  /** Pusat aktor di layar (piksel). */
  cx: number;
  cy: number;
  size: number;
  cues: readonly Cue[];
  /** Frame aktor bersorak (istilah kunci disebut): pulih dari masalah, lompat, dan memercik. */
  cheerAt?: number;
};

/**
 * Emoji besar yang "hidup": masuk meletup, melompat-lompat kecil saat santai, bergetar & gepeng di hentakan,
 * miring-lesu-berkeringat selama ada masalah, lalu melompat dengan percikan saat solusi datang.
 */
export const EmojiActor = ({ emoji, cx, cy, size, cues, cheerAt }: EmojiActorProps) => {
  const frame = useCurrentFrame();
  const { theme } = useReel();
  const trouble = troubleLevel(frame, cues, cheerAt ?? null);
  const calm = 1 - trouble;
  // Mulai 3 frame sebelum scene: di frame pertama aktor sudah terlihat (penting untuk cover di frame 0).
  const enterIn = pop(frame, -3, 0.9);

  const hopT = (frame % HOP_FRAMES) / HOP_FRAMES;
  const idleHop = calm * (hopT < 0.4 ? Math.sin((hopT / 0.4) * Math.PI) : 0);
  const idleLand = calm * (hopT >= 0.4 && hopT < 0.56 ? Math.sin(((hopT - 0.4) / 0.16) * Math.PI) * 0.09 : 0);
  const cheers = [...cues.filter((cue) => cue.mood === "good").map((cue) => cue.at), ...(cheerAt === undefined ? [] : [cheerAt])];
  let jump = 0;
  let jolt = 0;
  let squashX = 1;
  let squashY = 1;
  for (const at of cheers) jump += hop(frame, at, size * 0.24, 15);
  for (const cue of cues) {
    if (!cue.impact && cue.mood !== "bad") continue;
    jolt += shake(frame, cue.at, size * 0.07, 16, 2);
    const [wide, tall] = squash(frame, cue.at, 0.2, 14);
    squashX *= wide;
    squashY *= tall;
  }
  const lift = idleHop * size * 0.17 + jump + Math.sin(frame / 14) * 5 - trouble * size * 0.06;
  const tilt = Math.sin(frame / 18) * 6 * calm - trouble * 13;
  const glow = interpolateColors(trouble, [0, 1], [theme.accent, theme.bad]);
  const air = (idleHop * size * 0.17 + jump) / (size * 0.3);

  return (
    <>
      <div
        style={{
          position: "absolute",
          left: cx - size,
          top: cy - size,
          width: size * 2,
          height: size * 2,
          borderRadius: "50%",
          background: `radial-gradient(circle, ${alpha(glow, 0.36)} 0%, ${alpha(glow, 0.13)} 45%, ${alpha(glow, 0)} 70%)`,
          transform: `scale(${0.4 + 0.6 * Math.min(1, enterIn)})`,
        }}
      />
      {Array.from({ length: RINGS }, (_, i) => {
        const p = ((frame + (i * RING_FRAMES) / RINGS) % RING_FRAMES) / RING_FRAMES;
        const ring = size * interpolate(p, [0, 1], [0.9, 2.1]);
        return (
          <div
            key={`ring-${i}`}
            style={{
              position: "absolute",
              left: cx - ring / 2,
              top: cy - ring / 2,
              width: ring,
              height: ring,
              boxSizing: "border-box",
              borderRadius: "50%",
              border: `6px solid ${i % 2 === 0 ? theme.accent : theme.accent2}`,
              opacity: Math.sin(p * Math.PI) * 0.5 * calm * Math.min(1, frame / 12),
            }}
          />
        );
      })}
      {Array.from({ length: PARTICLES }, (_, i) => {
        const radius = size * (0.82 + random(`actor-radius-${i}`) * 0.3);
        const direction = i % 2 === 0 ? 1 : -1;
        const angle = (i / PARTICLES) * Math.PI * 2 + direction * frame * (0.012 + random(`actor-speed-${i}`) * 0.012);
        const dot = 12 + random(`actor-size-${i}`) * 16;
        const twinkle = 0.75 + 0.25 * Math.sin(frame / 6 + i * 1.7);
        return (
          <div
            key={`dot-${i}`}
            style={{
              position: "absolute",
              left: cx + Math.cos(angle) * radius - dot / 2,
              top: cy + Math.sin(angle) * radius * 0.82 - dot / 2,
              width: dot,
              height: dot,
              borderRadius: i % 3 === 0 ? "50%" : 5,
              background: i % 3 === 1 ? theme.accent2 : i % 3 === 2 ? alpha(theme.text, 0.22) : theme.accent,
              transform: `scale(${pop(frame, 4 + i * 2, 0.7) * twinkle}) rotate(${frame * 3 * direction + i * 40}deg)`,
            }}
          />
        );
      })}
      {cheers.flatMap((at) => {
        const t = (frame - at) / SPARK_FRAMES;
        if (t <= 0 || t >= 1) return [];
        return Array.from({ length: SPARKS }, (_, i) => {
          const angle = (i / SPARKS) * Math.PI * 2 + 0.3;
          const distance = size * interpolate(t, [0, 1], [0.55, 1.05]);
          const length = size * 0.2 * Math.sin(t * Math.PI);
          return (
            <div
              key={`spark-${at}-${i}`}
              style={{
                position: "absolute",
                left: cx + Math.cos(angle) * distance - length / 2,
                top: cy + Math.sin(angle) * distance - 5,
                width: length,
                height: 10,
                borderRadius: 5,
                background: theme.accent,
                transform: `rotate(${(angle * 180) / Math.PI}deg)`,
              }}
            />
          );
        });
      })}
      <div
        style={{
          position: "absolute",
          left: cx - size * 0.45,
          top: cy + size * 0.5,
          width: size * 0.9,
          height: size * 0.14,
          borderRadius: "50%",
          background: alpha(theme.text, theme.light ? 0.16 : 0.3),
          filter: "blur(8px)",
          transform: `scale(${Math.min(1, enterIn) * (1 - Math.min(1, air) * 0.35)})`,
        }}
      />
      <div
        style={{
          position: "absolute",
          left: cx - size / 2 + jolt,
          top: cy - size / 2 - lift,
          width: size,
          height: size,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          transformOrigin: "50% 90%",
          filter: trouble > 0.01 ? `saturate(${1 - trouble * 0.45})` : undefined,
          transform: `rotate(${tilt}deg) scale(${enterIn * squashX * (1 + idleLand - idleHop * 0.04)}, ${enterIn * squashY * (1 - idleLand + idleHop * 0.06)})`,
        }}
      >
        <Emoji size={size}>{emoji}</Emoji>
      </div>
      {[-1, 1].map((side) => {
        // Tetes keringat bergantian di kiri-kanan selama ada masalah.
        const t = ((frame + (side > 0 ? 11 : 0)) % 22) / 22;
        return (
          <div
            key={`sweat-${side}`}
            style={{
              position: "absolute",
              left: cx + side * size * 0.52 - 11,
              top: cy - size * 0.42 + t * size * 0.32,
              width: 22,
              height: 22,
              borderRadius: "50% 50% 50% 0",
              background: "#5cc8f5",
              border: "3px solid #ffffff",
              boxSizing: "border-box",
              opacity: trouble * Math.sin(t * Math.PI),
              transform: `rotate(${-45 + side * 14}deg) scale(${0.7 + 0.5 * t})`,
            }}
          />
        );
      })}
    </>
  );
};

/** Posisi label kata kunci di sekitar aktor: kiri-atas, kanan-atas, lalu kiri & kanan tengah. */
const CALLOUT_SLOTS = [
  { x: -1, upper: true },
  { x: 1, upper: true },
  { x: -1, upper: false },
  { x: 1, upper: false },
] as const;

type SceneFxProps = {
  beat: Beat;
  cues: readonly Cue[];
  /** Pusat & ukuran aktor yang dianotasi. */
  cx: number;
  cy: number;
  size: number;
  /** Pusat pil status ✗/✓ (piksel layar): di ruang kosong dekat aktor. */
  statusAt: { x: number; y: number };
  /** Jumlah posisi label kata kunci yang boleh dipakai (4 = keliling aktor, 2 = hanya sisi atas, 0 = tanpa label). */
  calloutSlots?: 0 | 2 | 4;
};

/**
 * Anotasi di atas scene, sinkron dengan narasi: kata komik + panah di tiap efek suara, label berpenunjuk saat
 * kata kunci diucapkan (pil status ✗/✓ bila berbarengan dengan efek buruk/berhasil). Istilah header dilewati.
 */
export const SceneFx = ({ beat, cues, cx, cy, size, statusAt, calloutSlots = 4 }: SceneFxProps) => {
  const { theme } = useReel();
  const end = beat.durationInFrames - EXIT_FRAMES;
  const term = normalizeWord(beat.term ?? "");
  const mentions = beat.keywords
    .filter((keyword) => normalizeWord(keyword) !== term)
    .flatMap((keyword) => {
      const spoken = findWordFrame(beat, keyword);
      return spoken === null ? [] : [{ keyword, at: spoken - beat.from }];
    })
    .sort((a, b) => a.at - b.at)
    .map((mention) => {
      const cue = cues.find((c) => c.at >= mention.at - 4 && c.at <= mention.at + 10 && (c.mood === "bad" || c.sound === "success"));
      return { ...mention, status: cue ? (cue.mood === "bad" ? ("bad" as const) : ("ok" as const)) : null };
    });
  const labels = mentions.filter((mention) => mention.status === null);

  return (
    <>
      {cues.flatMap((cue, i) => {
        // Kata komik menimpa bagian atas aktor, bergantian kanan-kiri (label pertama ada di kiri-atas).
        const side = i % 2 === 0 ? 1 : -1;
        const parts: ReactElement[] = [];
        if (cue.mood === "bad") {
          parts.push(
            ...[-1, 1].map((s) => (
              <Arrow
                key={`load-${i}-${s}`}
                kind="load"
                color={theme.bad}
                start={{ x: cx + s * size * 0.62, y: cy - size * 1.02 }}
                end={{ x: cx + s * size * 0.28, y: cy - size * 0.5 }}
                bend={s * 0.16}
                from={cue.at + (s > 0 ? 3 : 0)}
                to={cue.at + 34}
              />
            )),
          );
        }
        if (cue.sound === "rise") {
          parts.push(
            ...[-1, 1].map((s) => (
              <Arrow
                key={`fix-${i}-${s}`}
                kind="fix"
                color={theme.accent2}
                start={{ x: cx + s * size * 0.86, y: cy + size * 0.38 }}
                end={{ x: cx + s * size * 0.86, y: cy - size * 0.42 }}
                from={cue.at + (s > 0 ? 3 : 0)}
                to={cue.at + 34}
              />
            )),
          );
        }
        if (cue.word) {
          parts.push(
            <Burst
              key={`burst-${i}`}
              at={{ x: cx + side * size * 0.3, y: cy - size * 0.38 }}
              text={cue.word}
              color={cue.mood === "bad" ? theme.bad : cue.mood === "good" ? theme.good : theme.accent2}
              fontSize={Math.round(Math.min(96, Math.max(56, size * 0.32)))}
              tilt={side * 9}
              from={cue.at}
              to={Math.min(end, cue.at + 24)}
            />,
          );
        }
        return parts;
      })}
      {(calloutSlots === 0 ? [] : labels).map((label, i) => {
        const slot = CALLOUT_SLOTS[i % calloutSlots];
        const replacedAt = labels[i + calloutSlots]?.at ?? end;
        return (
          <Callout
            key={`label-${i}`}
            at={{ x: cx + slot.x * size * (slot.upper ? 0.3 : 0.44), y: cy + size * (slot.upper ? -0.24 : 0.1) }}
            text={label.keyword}
            dx={slot.x * (size * (slot.upper ? 0.52 : 0.38) + 70)}
            dy={slot.upper ? -size * 0.52 : -size * 0.08}
            fontSize={30}
            from={label.at}
            to={Math.min(end, replacedAt)}
          />
        );
      })}
      {mentions.map((mention, i) =>
        mention.status ? (
          <Chip
            key={`status-${i}`}
            at={statusAt}
            kind={mention.status}
            text={mention.keyword}
            dy={0}
            fontSize={34}
            from={mention.at}
            to={Math.min(end, mention.at + 60, cues.find((cue) => cue.mood === "good" && cue.at > mention.at)?.at ?? end)}
          />
        ) : null,
      )}
    </>
  );
};

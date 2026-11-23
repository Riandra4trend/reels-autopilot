import { useMemo } from "react";
import { interpolate, interpolateColors, useCurrentFrame, useVideoConfig } from "remotion";
import { normalizeWord } from "../../shared/beats";
import type { ReelProps, WordTiming } from "../../shared/script-schema";
import { FONT_STACK } from "../fonts";
import { clamp, enter } from "../lib/anim";
import { textWidthEm } from "../lib/text";
import { followCardFrame, sceneDurations, sceneIndexAt, sceneStarts } from "../lib/timeline";
import { getTheme } from "../theme";

const MAX_WORDS = 4;
const MAX_CHARS = 24;
/** Frasa terakhir sebelum jeda tetap tampil sebentar setelah kata terakhirnya selesai, lalu memudar. */
const LINGER_FRAMES = 10;
const FADE_FRAMES = 4;

const FONT_SIZE = 60;
/** Blok sempit seperti referensi: frasa di atas ±19 karakter turun jadi dua baris seimbang. */
const MAX_WIDTH = 720;
/** Blok caption dipusatkan di y≈1320: dua baris menempati ≈1235–1405. */
const CENTER_Y = 1320;
const HEIGHT = 280;

const OUTLINE = "#17130f";
const OUTLINE_WIDTH = 10;
const NEWEST = "#ffffff";
/** Kata yang sudah lewat: ±80% putih di atas outline gelap. */
const EARLIER = "#d3d0cb";

type CaptionWord = {
  text: string;
  /** Frame relatif awal scene. */
  frame: number;
  endFrame: number;
  /** Kata kunci → kotak aksen. */
  chip: boolean;
};

type Phrase = {
  words: CaptionWord[];
  from: number;
  /** Frame (eksklusif) saat frasa hilang: frasa berikutnya mulai, atau jeda setelah kata terakhir. */
  until: number;
  /** true bila hilangnya karena jeda (memudar), bukan digantikan frasa berikutnya. */
  fades: boolean;
};

const CLAUSE_END = /[,.?!:;…]["'”’)]*$/;

const charCount = (words: readonly CaptionWord[]): number =>
  words.reduce((n, word) => n + word.text.length, 0) + Math.max(0, words.length - 1);

/** Pecah satu klausa jadi frasa ≤4 kata / ≤24 karakter yang seimbang (tidak menyisakan satu kata yatim). */
const splitClause = (clause: CaptionWord[]): CaptionWord[][] => {
  if (clause.length === 0) return [];
  const total = charCount(clause);
  const count = Math.max(Math.ceil(clause.length / MAX_WORDS), Math.ceil(total / MAX_CHARS));
  if (count <= 1 || clause.length === 1) return [clause];
  const target = total / count;
  let take = 1;
  while (
    take < Math.min(MAX_WORDS, clause.length - 1) &&
    charCount(clause.slice(0, take + 1)) <= Math.min(MAX_CHARS, target + clause[take].text.length / 2)
  ) {
    take++;
  }
  return [clause.slice(0, take), ...splitClause(clause.slice(take))];
};

/** Frasa caption satu scene: frasa baru setelah tanda baca (, . ? ! :) atau ±4 kata / ±24 karakter. */
const buildPhrases = (voiceWords: readonly WordTiming[], keywords: readonly string[], fps: number): Phrase[] => {
  const keys = new Set(keywords.flatMap((keyword) => keyword.split(/\s+/).map(normalizeWord)).filter(Boolean));
  const toFrame = (ms: number) => Math.round((ms / 1000) * fps);
  const groups: CaptionWord[][] = [];
  let clause: CaptionWord[] = [];
  for (const word of voiceWords) {
    const text = word.text.trim();
    if (!text) continue;
    clause.push({ text, frame: toFrame(word.startMs), endFrame: toFrame(word.endMs), chip: keys.has(normalizeWord(text)) });
    if (CLAUSE_END.test(text)) {
      groups.push(...splitClause(clause));
      clause = [];
    }
  }
  groups.push(...splitClause(clause));
  return groups.map((words, i) => {
    const lingerEnd = words[words.length - 1].endFrame + LINGER_FRAMES;
    const next = i + 1 < groups.length ? groups[i + 1][0].frame : Infinity;
    return { words, from: words[0].frame, until: Math.min(next, lingerEnd), fades: lingerEnd <= next };
  });
};

/** Kata berkotak yang bersebelahan digabung jadi satu kotak; kata biasa berdiri sendiri. */
const groupRuns = (words: readonly CaptionWord[]): CaptionWord[][] => {
  const runs: CaptionWord[][] = [];
  for (const word of words) {
    const last = runs[runs.length - 1];
    if (word.chip && last?.[0].chip) last.push(word);
    else runs.push([word]);
  }
  return runs;
};

/**
 * Caption gaya referensi (tengah, y≈1320): frasa demi frasa, tiap kata pop tepat saat diucapkan. Tata letak
 * frasa dihitung untuk SEMUA katanya (kata yang belum diucapkan tak terlihat) supaya tidak bergeser. Kata
 * terbaru putih penuh, kata sebelumnya sedikit redup; teks ekstra-tebal ber-outline gelap tanpa kotak latar.
 * Kata kunci scene (`keywords`) memakai kotak aksen berbingkai putih. Disembunyikan bila `captions=false`,
 * scene tanpa voice, dan sejak kartu follow muncul.
 */
export const Captions = (props: ReelProps) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const { script, timings, captions } = props;
  const phrasesByScene = useMemo(
    () => timings.map((timing, i) => buildPhrases(timing.voice?.words ?? [], script.scenes[i]?.keywords ?? [], fps)),
    [timings, script, fps],
  );
  if (!captions || frame >= followCardFrame(props)) return null;
  const starts = sceneStarts(timings).slice(0, sceneDurations(props).length);
  const index = sceneIndexAt(starts, frame);
  if (index < 0) return null;
  const local = frame - starts[index];
  const phrase = phrasesByScene[index].find((p) => local >= p.from && local < p.until);
  if (!phrase) return null;

  const theme = getTheme(props);
  const widest = Math.max(...phrase.words.map((word) => textWidthEm(word.text)));
  const fontSize = Math.min(FONT_SIZE, Math.floor((MAX_WIDTH - 48) / widest));
  // Kata muncul 1 frame setelah spring mulai, jadi sudah terlihat tepat di frame ucapannya.
  const pop = (word: CaptionWord) => enter(local, fps, word.frame - 1, { damping: 12, stiffness: 260, mass: 0.5 });

  return (
    <div
      style={{
        position: "absolute",
        left: (1080 - MAX_WIDTH) / 2,
        width: MAX_WIDTH,
        top: CENTER_Y - HEIGHT / 2,
        height: HEIGHT,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        fontFamily: FONT_STACK,
      }}
    >
      <div
        style={{
          fontSize,
          fontWeight: 800,
          lineHeight: 1.42,
          letterSpacing: "-0.01em",
          // Outline tebal memakan jarak antarkata.
          wordSpacing: "0.16em",
          textAlign: "center",
          textWrap: "balance",
          opacity: phrase.fades ? interpolate(local, [phrase.until - FADE_FRAMES, phrase.until], [1, 0], clamp) : 1,
        }}
      >
        {groupRuns(phrase.words).map((run, r) => {
          const first = run[0];
          const visible = first.frame <= local;
          const s = pop(first);
          if (first.chip) {
            return (
              <span key={r}>
                {r > 0 ? " " : null}
                <span
                  style={{
                    display: "inline-block",
                    whiteSpace: "nowrap",
                    padding: "0 16px",
                    margin: "0 4px",
                    borderRadius: 14,
                    border: "4px solid #ffffff",
                    background: theme.accent,
                    color: theme.onAccent,
                    boxShadow: "0 8px 20px rgba(0,0,0,0.3)",
                    lineHeight: 1.18,
                    opacity: visible ? Math.min(1, s * 3) : 0,
                    transform: `scale(${0.6 + 0.4 * s}) rotate(${-1.5 - (1 - s) * 5}deg)`,
                  }}
                >
                  {run.map((word, k) => {
                    // Di kotak gabungan, kata berikutnya tampil samar sampai diucapkan.
                    const said = word.frame <= local;
                    return (
                      <span key={k}>
                        {k > 0 ? " " : null}
                        <span
                          style={{
                            display: "inline-block",
                            opacity: said ? 1 : 0.35,
                            transform: k > 0 && said ? `scale(${0.85 + 0.15 * pop(word)})` : undefined,
                          }}
                        >
                          {word.text}
                        </span>
                      </span>
                    );
                  })}
                </span>
              </span>
            );
          }
          // Meredup begitu kata berikutnya mulai diucapkan.
          const after = phrase.words[phrase.words.indexOf(first) + 1];
          const dim = after ? interpolate(local, [after.frame, after.frame + FADE_FRAMES], [0, 1], clamp) : 0;
          return (
            <span key={r}>
              {r > 0 ? " " : null}
              <span
                style={{
                  display: "inline-block",
                  color: interpolateColors(dim, [0, 1], [NEWEST, EARLIER]),
                  WebkitTextStroke: `${OUTLINE_WIDTH}px ${OUTLINE}`,
                  paintOrder: "stroke fill",
                  strokeLinejoin: "round",
                  // Pendar gelap melunakkan tepi outline; bayangan bawah mengangkat teks dari visual.
                  textShadow: "0 0 10px rgba(23,19,15,0.55), 0 6px 16px rgba(0,0,0,0.3)",
                  opacity: visible ? Math.min(1, s * 3) : 0,
                  transform: `translateY(${(1 - s) * 14}px) scale(${0.8 + 0.2 * s})`,
                }}
              >
                {first.text}
              </span>
            </span>
          );
        })}
      </div>
    </div>
  );
};

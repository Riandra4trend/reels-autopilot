import { describe, expect, it } from "vitest";
import { buildTimeline, coverFrame } from "../src/pipeline/timeline";
import type { Scene, SceneTiming } from "../src/shared/script-schema";

type Voice = NonNullable<SceneTiming["voice"]>;

const scene = (type: Scene["type"], voiceover: string) => ({ type, voiceover }) as unknown as Scene;

/** Segmen narasi [startMs, endMs] dengan kata berjarak rata. */
function voice(startMs: number, endMs: number, texts: string[]): Voice {
  const slot = (endMs - startMs - 300) / texts.length;
  return {
    src: "voice/audio.mp3",
    startMs,
    endMs,
    words: texts.map((text, index) => ({
      text,
      startMs: Math.round(150 + slot * index),
      endMs: Math.round(150 + slot * (index + 1)),
    })),
  };
}

describe("timeline from narration segments", () => {
  const scenes = [
    scene("hook", "Kalau kamu gali lubang, kamu udah punya sumur."),
    scene("step", "Tapi dindingnya longsor. Jadi kamu pasang buis beton."),
    scene("cta", "Selamat, kamu udah bikin sumur! Ingin tahu lainnya? Ayo follow akunkamu!"),
  ];
  const voices = [
    voice(0, 4000, scenes[0].voiceover.split(" ")),
    voice(4000, 9000, scenes[1].voiceover.split(" ")),
    voice(9000, 15000, scenes[2].voiceover.split(" ")),
  ];
  // "Selamat, kamu udah bikin sumur!" = 5 kata → ajakan follow mulai di kata ke-5.
  const { timings, followCardFrom } = buildTimeline(scenes, voices, 5);

  it("gives every chapter its narration plus a short breath, and holds the last scene after the final word", () => {
    expect(timings[0].durationInFrames).toBe(128); // 4000 + 250 ms
    expect(timings[1].durationInFrames).toBe(158); // 5000 + 250 ms
    expect(timings[2].durationInFrames).toBe(191); // kata terakhir selesai di 5850 ms + tahan 500 ms
  });

  it("shows the follow card exactly when the follow invitation starts", () => {
    const ctaStart = timings[0].durationInFrames + timings[1].durationInFrames;
    const followWord = voices[2].words[5];
    expect(followWord.text).toBe("Ingin");
    expect(followCardFrom).toBe(ctaStart + Math.round((followWord.startMs * 30) / 1000));
  });

  it("extends the last scene so the follow card stays on screen long enough", () => {
    const short = [voices[0], voices[1], voice(9000, 11000, scenes[2].voiceover.split(" "))];
    const result = buildTimeline(scenes, short, 5);
    const ctaStart = result.timings[0].durationInFrames + result.timings[1].durationInFrames;
    const cardFrames = ctaStart + result.timings[2].durationInFrames - result.followCardFrom;
    expect(cardFrames).toBeGreaterThanOrEqual(84); // ≥ 2,8 detik
  });

  it("puts the cover right after the last hook word appears, never past the hook", () => {
    const lastWord = voices[0].words.at(-1);
    expect(coverFrame(timings)).toBe(Math.round(((lastWord?.startMs ?? 0) * 30) / 1000) + 8);
    // Kata terakhir mulai di 1800 ms (frame 54) pada hook 60 frame: cover ditahan 6 frame sebelum hook berakhir.
    const lateWord: SceneTiming[] = [
      { durationInFrames: 60, voice: { src: "voice/audio.mp3", startMs: 0, endMs: 2000, words: [{ text: "sumur.", startMs: 1800, endMs: 1950 }] } },
    ];
    expect(coverFrame(lateWord)).toBe(54);
  });
});

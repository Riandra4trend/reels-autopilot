import { describe, expect, it } from "vitest";
import { pauseCuts } from "../src/pipeline/voice/align";

const RATE = 1000;

/** "Ucapan" bertenaga konstan dengan jeda hening di detik-detik tertentu. */
function speech(seconds: number, pauses: Array<[start: number, length: number]>): Float32Array {
  const samples = new Float32Array(seconds * RATE).map((_, i) => (i % 2 === 0 ? 0.5 : -0.5));
  for (const [start, length] of pauses) samples.fill(0, start * RATE, (start + length) * RATE);
  return samples;
}

describe("cutting narration for Whisper", () => {
  it("cuts in the middle of the longest pause, keeping every part within Whisper's window", () => {
    const short = [5, 10, 15, 25, 30, 35, 40, 45, 50, 55, 60, 65].map((start): [number, number] => [start, 0.3]);
    const samples = speech(70, [...short, [20, 0.8]]);
    const cuts = pauseCuts(samples, RATE);
    // Jeda 0,8 detik di detik 20 menang dari jeda pendek; setelahnya jeda sama panjang → yang paling akhir.
    expect(cuts).toEqual([20_400, 40_150, 60_150]);
    const bounds = [0, ...cuts, samples.length];
    for (let i = 1; i < bounds.length; i++) expect(bounds[i] - bounds[i - 1]).toBeLessThanOrEqual(24 * RATE);
  });

  it("never cuts on the short gaps between words", () => {
    const wordGaps = Array.from({ length: 50 }, (_, i): [number, number] => [i + 0.5, 0.06]);
    expect(pauseCuts(speech(50, wordGaps), RATE)).toEqual([24_000, 48_000]);
  });

  it("leaves narration shorter than the window in one piece", () => {
    expect(pauseCuts(speech(20, [[10, 0.5]]), RATE)).toEqual([]);
  });
});

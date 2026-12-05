import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AppConfig } from "../src/core/config";
import { ANALYSIS_RATE, decodeMono16k, pauseKeepRanges, speechBoundsFromSamples } from "../src/pipeline/voice/audio";
import type { VoiceChoice } from "../src/pipeline/voice/choice";
import { type RecordedNarration, recordNarration } from "../src/pipeline/voice/index";
import { loadSloganStore, lockedSlogan, lockSlogan, recordSloganCandidates, sloganVariants, unlockSlogan } from "../src/pipeline/voice/slogan";
import type { Synthesizer } from "../src/pipeline/voice/synthesize";
import type { NarrationText } from "../src/pipeline/voice/text";
import { fakeSynth } from "./fixtures/audio";

const CTA = "Begitulah cara dunia bekerja! Mau tau yang lainnya? Follow cara dunia bekerja!";

const config = {
  account: {
    handle: "@cara.dunia.bekerja",
    handleSpoken: "cara dunia bekerja",
    language: "id",
    cta: "Begitulah cara dunia bekerja! Mau tau yang lainnya? Follow {handle}!",
  },
  voice: {
    provider: "auto",
    edge: { name: "id-ID-ArdiNeural", rate: "+10%", pitch: "+0Hz" },
    gemini: { voice: "voice_tes", model: "gemini-tts", style: "upbeat, playful, punchy", emphasis: true, contextual: false },
    elevenlabs: { voiceId: null, model: "eleven_multilingual_v2", stability: 0.4, similarity: 0.75, style: 0.3, speed: 1 },
  },
} as unknown as AppConfig;

const EDGE: VoiceChoice = { provider: "edge", name: "id-ID-ArdiNeural", rate: "+10%", pitch: "+0Hz" };
const GEMINI: VoiceChoice = { provider: "gemini", voice: "voice_tes", model: "gemini-tts", style: "upbeat, playful, punchy", emphasis: true, contextual: false };

const TEXT: NarrationText = {
  scenes: ["Kalau kamu taruh papan di atas parit.", "Jembatan pertama itu sederhana.", "Selamat, kamu udah paham."],
  keywords: [["papan"], ["jembatan"], []],
  cta: CTA,
};

/** Waktu absolut (ms dari awal file) setiap kata narasi, urut. */
const absoluteWords = (narration: RecordedNarration) =>
  narration.voices.flatMap((voice) => voice.words.map((word) => ({ ...word, startMs: voice.startMs + word.startMs, endMs: voice.startMs + word.endMs })));

/** Level terkeras (RMS per 10 ms) dalam rentang waktu, dB. */
function peakDb(samples: Float32Array, fromMs: number, toMs: number): number {
  const frame = ANALYSIS_RATE / 100;
  let peak = 0;
  for (let start = Math.round((fromMs / 1000) * ANALYSIS_RATE); start + frame <= (toMs / 1000) * ANALYSIS_RATE; start += frame) {
    let sum = 0;
    for (let i = start; i < start + frame; i++) sum += samples[i] * samples[i];
    peak = Math.max(peak, Math.sqrt(sum / frame));
  }
  return 20 * Math.log10(peak);
}

describe("speech bounds", () => {
  const signal = (parts: Array<[ms: number, amplitude: number]>) => {
    const out: number[] = [];
    for (const [ms, amplitude] of parts) {
      const count = (ms / 1000) * ANALYSIS_RATE;
      for (let i = 0; i < count; i++) out.push(amplitude * Math.sin((2 * Math.PI * 440 * i) / ANALYSIS_RATE));
    }
    return Float32Array.from(out);
  };

  it("finds the spoken part and keeps a margin around it", () => {
    const bounds = speechBoundsFromSamples(signal([[500, 0], [1000, 0.5], [700, 0]]), ANALYSIS_RATE, { leadMs: 30, tailMs: 120 });
    expect(bounds).toEqual({ startMs: 470, endMs: 1620 });
  });

  it("treats breath-level noise far below the speech as silence", () => {
    const bounds = speechBoundsFromSamples(signal([[300, 0.001], [400, 0.5], [300, 0.001]]), ANALYSIS_RATE, { leadMs: 0, tailMs: 0 });
    expect(bounds).toEqual({ startMs: 300, endMs: 700 });
  });

  it("reports pure silence as no speech", () => {
    expect(speechBoundsFromSamples(signal([[500, 0]]), ANALYSIS_RATE)).toBeNull();
  });

  it("shortens only pauses longer than the limit and leaves leading and trailing silence alone", () => {
    const samples = signal([[200, 0], [300, 0.5], [1200, 0], [300, 0.5], [200, 0], [300, 0.5], [600, 0]]);
    expect(pauseKeepRanges(samples, ANALYSIS_RATE, 300)).toEqual([
      { startMs: 0, endMs: 650 },
      { startMs: 1550, endMs: 3100 },
    ]);
    expect(pauseKeepRanges(signal([[400, 0.5], [200, 0], [400, 0.5]]), ANALYSIS_RATE, 300)).toEqual([{ startMs: 0, endMs: 1000 }]);
  });
});

describe("narration assembly", () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "reels-narration-"));
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const record = (synth: Synthesizer, text: NarrationText = TEXT, extra: { choice?: VoiceChoice; fallback?: boolean; name?: string } = {}) =>
    recordNarration(
      {
        text,
        choice: extra.choice ?? EDGE,
        fallback: extra.fallback ?? false,
        outFile: path.join(dir, extra.name ?? "narration.wav"),
        src: "voice/narration.wav",
        config,
        sloganDir: path.join(dir, "slogan"),
      },
      synth,
    );

  it("reads the body in one take and appends the follow line after a fixed pause", async () => {
    const { synth, calls } = fakeSynth();
    const narration = await record(synth);

    expect(calls.map((call) => call.text)).toEqual([expect.stringContaining("Kalau kamu taruh"), CTA]);
    expect(narration.slogan).toBe("baru");
    expect(narration.voices).toHaveLength(3);
    expect(narration.voices.every((voice) => voice.src === "voice/narration.wav")).toBe(true);
    expect(narration.voices.at(-1)?.words.map((word) => word.text).join(" ")).toBe(`Selamat, kamu udah paham. ${CTA}`);

    const words = absoluteWords(narration);
    const bodyWords = TEXT.scenes.join(" ").split(" ").length;
    // Badan dimulai 150 ms sebelum kata pertama; jeda ucapan penutup → ajakan follow = ekor 120 + jeda 400 + awal 30 ms.
    expect(words[0].startMs).toBeGreaterThanOrEqual(130);
    expect(words[0].startMs).toBeLessThanOrEqual(170);
    expect(words[bodyWords].startMs - words[bodyWords - 1].endMs).toBeGreaterThanOrEqual(530);
    expect(words[bodyWords].startMs - words[bodyWords - 1].endMs).toBeLessThanOrEqual(570);
    for (const [index, word] of words.entries()) {
      expect(word.endMs).toBeGreaterThanOrEqual(word.startMs);
      if (index > 0) expect(word.startMs).toBeGreaterThanOrEqual(words[index - 1].startMs);
    }
    expect(Math.abs(narration.durationMs - (words.at(-1)?.endMs ?? 0) - 250)).toBeLessThanOrEqual(30);
  });

  it("matches the loudness of a quieter follow recording to the body", async () => {
    const { synth } = fakeSynth({ amplitude: (text) => (text === CTA ? 0.2 : 0.5) });
    const narration = await record(synth);
    const samples = await decodeMono16k(path.join(dir, "narration.wav"));
    const words = absoluteWords(narration);
    const ctaStart = words.findIndex((word) => word.text === "Begitulah");
    const body = peakDb(samples, words[0].startMs, words[ctaStart - 1].endMs);
    const cta = peakDb(samples, words[ctaStart].startMs, narration.durationMs);
    expect(Math.abs(body - cta)).toBeLessThan(1.5);
  });

  it("ends every narration with the same locked slogan recording", async () => {
    const { synth, calls } = fakeSynth();
    const sloganDir = path.join(dir, "slogan");
    const [candidate] = await recordSloganCandidates({ choice: EDGE, count: 3, config, dir: sloganDir }, synth);
    lockSlogan(candidate.id, sloganDir);
    calls.length = 0;

    const other: NarrationText = { ...TEXT, scenes: ["Pernah lihat jembatan gantung?", "Kabelnya menahan semua beban.", "Keren kan."] };
    const first = await record(synth, TEXT, { name: "a.wav" });
    const second = await record(synth, other, { name: "b.wav" });

    expect([first.slogan, second.slogan]).toEqual(["tetap", "tetap"]);
    expect(calls.map((call) => call.text)).not.toContain(CTA);
    // Rekaman yang sama persis; kenyaringannya boleh beda tipis karena disamakan dengan badan narasi masing-masing.
    const tail = (samples: Float32Array) => {
      const part = samples.subarray(samples.length - Math.round(2.5 * ANALYSIS_RATE));
      const peak = part.reduce((max, value) => Math.max(max, Math.abs(value)), 0);
      return part.map((value) => value / peak);
    };
    const [a, b] = await Promise.all([decodeMono16k(path.join(dir, "a.wav")), decodeMono16k(path.join(dir, "b.wav"))]);
    const [tailA, tailB] = [tail(a), tail(b)];
    expect(tailA.reduce((max, value, index) => Math.max(max, Math.abs(value - tailB[index])), 0)).toBeLessThan(0.01);
  });

  it("records the follow line fresh when the locked slogan no longer matches the configured text", async () => {
    const { synth, calls } = fakeSynth();
    const sloganDir = path.join(dir, "slogan");
    const [candidate] = await recordSloganCandidates({ choice: EDGE, count: 1, config, dir: sloganDir }, synth);
    lockSlogan(candidate.id, sloganDir);
    calls.length = 0;

    const changed = "Mau tau yang lainnya? Follow cara dunia bekerja!";
    const narration = await record(synth, { ...TEXT, cta: changed });
    expect(narration.slogan).toBe("baru");
    expect(calls.map((call) => call.text)).toContain(changed);
    expect(narration.voices.at(-1)?.words.at(-1)?.text).toBe("bekerja!");
  });

  it("falls back to Edge only when allowed", async () => {
    const { synth } = fakeSynth({ fail: (choice) => (choice.provider === "gemini" ? "Kuota Gemini habis" : null) });
    await expect(record(synth, TEXT, { choice: GEMINI, fallback: false })).rejects.toThrow("Kuota Gemini habis");

    const narration = await record(synth, TEXT, { choice: GEMINI, fallback: true });
    expect(narration.choice).toEqual(EDGE);
    expect(narration.fallbackReason).toBe("Kuota Gemini habis");
  });

  it("sends Gemini the key words in capitals but times the original words", async () => {
    const { synth, calls } = fakeSynth();
    const narration = await record(synth, TEXT, { choice: GEMINI });
    expect(calls[0].text).toContain("PAPAN");
    expect(calls[0].text).toContain("JEMBATAN");
    expect(narration.voices[0].words.map((word) => word.text)).toContain("papan");
  });
});

describe("slogan store", () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "reels-slogan-"));
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("varies the speaking style per Gemini candidate, starting with the current one", () => {
    const styles = sloganVariants({ ...GEMINI, style: "warm and enthusiastic, smiling" }, 3).map((choice) =>
      choice.provider === "gemini" ? choice.style : null,
    );
    expect(styles[0]).toBe("warm and enthusiastic, smiling");
    expect(new Set(styles).size).toBe(3);
    expect(sloganVariants(EDGE, 4)).toHaveLength(1);
  });

  it("keeps one locked clip per voice and cleans up replaced recordings", async () => {
    const { synth } = fakeSynth();
    const first = await recordSloganCandidates({ choice: EDGE, count: 1, config, dir }, synth);
    const locked = lockSlogan(first[0].id, dir).locked["edge:id-ID-ArdiNeural"];
    expect(lockedSlogan(EDGE, CTA, dir)?.file).toBe(locked.file);

    // Kandidat baru mengganti kandidat lama, tapi rekaman terkunci tetap ada.
    const second = await recordSloganCandidates({ choice: EDGE, count: 1, config, dir }, synth);
    expect(fs.existsSync(path.join(dir, first[0].file))).toBe(false);
    expect(fs.existsSync(path.join(dir, locked.file))).toBe(true);

    // Mengunci kandidat lain untuk suara yang sama menggantikan (dan menghapus) rekaman terkunci lama.
    const replaced = lockSlogan(second[0].id, dir).locked["edge:id-ID-ArdiNeural"];
    expect(fs.existsSync(path.join(dir, locked.file))).toBe(false);
    expect(Object.keys(loadSloganStore(dir).locked)).toEqual(["edge:id-ID-ArdiNeural"]);

    unlockSlogan("edge:id-ID-ArdiNeural", dir);
    expect(fs.existsSync(path.join(dir, replaced.file))).toBe(false);
    expect(lockedSlogan(EDGE, CTA, dir)).toBeNull();
  });

  it("only uses a locked clip for the same voice", async () => {
    const { synth } = fakeSynth();
    const [candidate] = await recordSloganCandidates({ choice: EDGE, count: 1, config, dir }, synth);
    lockSlogan(candidate.id, dir);
    expect(lockedSlogan({ ...EDGE, rate: "+20%" }, CTA, dir)).not.toBeNull();
    expect(lockedSlogan({ ...EDGE, name: "id-ID-GadisNeural" }, CTA, dir)).toBeNull();
  });
});

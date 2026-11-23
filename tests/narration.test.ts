import { describe, expect, it } from "vitest";
import { alignWords } from "../src/pipeline/voice/align";
import { spansFromBoundaries } from "../src/pipeline/voice/edge";
import { spansFromAlignment } from "../src/pipeline/voice/elevenlabs";
import { emphasize } from "../src/pipeline/voice/index";
import { buildNarration, fillMissingTimes, segmentScenes, timesFromSpans } from "../src/pipeline/voice/narration";

const boundary = (text: string, startMs: number, endMs: number) => ({
  Type: "WordBoundary",
  Data: { Offset: startMs * 10_000, Duration: (endMs - startMs) * 10_000, text: { Text: text } },
});

describe("narration: one take cut into scenes", () => {
  const scenes = ["Kalau kamu gali lubang, kamu udah punya sumur.", "Tapi dindingnya — longsor."];
  const { text, tokens } = buildNarration(scenes);

  it("maps Edge word boundaries to the right occurrence of a repeated word", () => {
    const spans = spansFromBoundaries(text, [
      boundary("Kalau", 100, 300),
      boundary("kamu", 300, 500),
      boundary("gali", 500, 700),
      boundary("lubang", 700, 1000),
      boundary("kamu", 1200, 1400),
      boundary("udah", 1400, 1600),
      boundary("punya", 1600, 1900),
      boundary("sumur", 1900, 2400),
      boundary("Tapi", 3000, 3200),
      boundary("dindingnya", 3200, 3800),
      boundary("longsor", 4100, 4700),
    ]);
    const times = timesFromSpans(tokens, spans);
    // "kamu" kedua (indeks 4) mendapat waktu boundary kelima, bukan yang pertama.
    expect(times[1]).toEqual({ startMs: 300, endMs: 500 });
    expect(times[4]).toEqual({ startMs: 1200, endMs: 1400 });
    // Tanda pisah yang tidak diucapkan tidak punya waktu dari provider.
    expect(tokens[10].text).toBe("—");
    expect(times[10]).toBeNull();
  });

  it("cuts scenes in the middle of the pause and keeps word times relative to each scene", () => {
    const spans = spansFromBoundaries(text, [
      boundary("Kalau", 100, 300),
      boundary("kamu", 300, 500),
      boundary("gali", 500, 700),
      boundary("lubang", 700, 1000),
      boundary("kamu", 1200, 1400),
      boundary("udah", 1400, 1600),
      boundary("punya", 1600, 1900),
      boundary("sumur", 1900, 2400),
      boundary("Tapi", 3000, 3200),
      boundary("dindingnya", 3200, 3800),
      boundary("longsor", 4100, 4700),
    ]);
    const times = fillMissingTimes(timesFromSpans(tokens, spans), 5000);
    const [first, second] = segmentScenes(tokens, times, scenes.length, "voice/audio.mp3", 5000);

    // Jeda antara "sumur." (selesai 2400) dan "Tapi" (mulai 3000) dipotong di tengah.
    expect([first.startMs, first.endMs]).toEqual([0, 2700]);
    expect([second.startMs, second.endMs]).toEqual([2700, 5000]);
    expect(first.words.map((word) => word.text)).toEqual(scenes[0].split(" "));
    expect(second.words[0]).toEqual({ text: "Tapi", startMs: 300, endMs: 500 });
    // "—" diisi dari selang di antara tetangganya (3800–4100 absolut).
    expect(second.words[2]).toEqual({ text: "—", startMs: 1100, endMs: 1400 });
    expect(second.words[3]).toEqual({ text: "longsor.", startMs: 1400, endMs: 2000 });
  });
});

describe("ElevenLabs character alignment", () => {
  it("groups characters into words with the first start and the last end", () => {
    const text = "Ini pipa S.";
    const starts = [...text].map((_, index) => index * 0.1);
    const spans = spansFromAlignment(text, {
      characters: [...text],
      character_start_times_seconds: starts,
      character_end_times_seconds: starts.map((start) => start + 0.1),
    });
    expect(spans).toEqual([
      { charStart: 0, charEnd: 3, startMs: 0, endMs: 300 },
      { charStart: 4, charEnd: 8, startMs: 400, endMs: 800 },
      { charStart: 9, charEnd: 11, startMs: 900, endMs: 1100 },
    ]);
  });

  it("rejects an alignment whose characters are not the text that was sent", () => {
    const alignment = { characters: [..."Ini pipa es."], character_start_times_seconds: [], character_end_times_seconds: [] };
    expect(spansFromAlignment("Ini pipa S.", alignment)).toBeNull();
  });
});

describe("Whisper alignment against the script", () => {
  const heard = (text: string, startMs: number) => ({ text, startMs, endMs: startMs + 200 });

  it("keeps script words in sync when the recogniser mishears, merges and adds words", () => {
    const script = ["Jadi", "pipanya", "kamu", "tekuk", "—", "jadi", "huruf", "S.", "Ini", "namanya", "leher", "angsa."];
    const times = alignWords(script, [
      heard("Jadi", 0),
      heard("pipa-nya", 300),
      heard("kamu", 600),
      heard("tekok", 900), // salah dengar
      heard("jadi", 1500),
      heard("huruf", 1800),
      heard("es", 2100), // "S." terdengar "es"
      heard("eh", 2300), // kata tambahan yang tidak ada di naskah
      heard("ini", 2600),
      heard("namanya", 2900),
      heard("leherangsa", 3200), // dua kata tergabung
    ]);
    const starts = times.map((time) => time?.startMs ?? null);
    expect(starts.slice(0, 4)).toEqual([0, 300, 600, 900]);
    expect(starts[4]).toBeNull();
    expect(starts.slice(5, 10)).toEqual([1500, 1800, 2100, 2600, 2900]);
    // Dari dua kata yang tergabung, tepat satu mendapat waktu; yang lain diisi pemanggil.
    expect(starts.slice(10).filter((start) => start !== null)).toEqual([3200]);
  });
});

describe("stress on key words for Gemini", () => {
  it("capitalises every whole-word occurrence of a key phrase, whatever its case", () => {
    expect(emphasize("Pipa S itu pipa yang ditekuk. Ini namanya pipa s.", ["pipa S"])).toBe(
      "PIPA S itu pipa yang ditekuk. Ini namanya PIPA S.",
    );
  });

  it("leaves words that only contain the key word untouched", () => {
    expect(emphasize("Airnya jadi cair, air got naik.", ["air"])).toBe("Airnya jadi cair, AIR got naik.");
  });

  it("prefers the longer phrase when key phrases overlap", () => {
    expect(emphasize("Pakai buis beton, bukan beton biasa.", ["beton", "buis beton"])).toBe(
      "Pakai BUIS BETON, bukan BETON biasa.",
    );
  });
});

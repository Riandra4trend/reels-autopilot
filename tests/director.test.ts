import { describe, expect, it } from "vitest";
import { directionProblems, mergeTurns, supportsAudioTags } from "../src/pipeline/voice/director";

describe("intonation director", () => {
  it("accepts the original words with allowed vocal tags, ignoring case and spacing", () => {
    const scenes = ["Tapi bensinnya habis. Jadi kamu naik kapal.", "Ini namanya JACK-UP RIG."];
    const chapters = [
      { id: 0, style: "mock-annoyed drop on 'habis', upbeat on the fix", text: "Tapi <sigh> bensinnya habis.  Jadi kamu naik kapal." },
      { id: 1, style: "proud reveal", text: "Ini namanya jack-up rig." },
    ];
    expect(directionProblems(scenes, chapters)).toEqual([]);
  });

  it("rejects changed words, unknown or too many tags, and missing or reordered chapters", () => {
    const scenes = ["Tapi bensinnya habis.", "Jadi kamu naik kapal."];
    const problems = directionProblems(scenes, [{ id: 1, style: "upbeat", text: "Jadi kamu naik perahu. <applause>" }]).join("\n");
    expect(problems).toMatch(/tepat 2 babak/);
    expect(problems).toMatch(/harus ber-id 0/);
    expect(problems).toMatch(/tag tidak dikenal <applause>/);
    expect(problems).toMatch(/sama persis/);
    expect(directionProblems(["Halo."], [{ id: 0, style: "warm", text: "<breath> Halo. <short pause> <laugh> <chuckle>" }])).toEqual([
      "babak 0: maksimal 3 tag vokal",
    ]);
  });

  it("checks ElevenLabs audio tags: words unchanged, short English tags, no Gemini vocal tags", () => {
    const scenes = ["Tapi bensinnya habis. Jadi kamu naik kapal."];
    const ok = [{ id: 0, style: "", text: "[mock-annoyed] Tapi bensinnya habis. [upbeat] Jadi kamu naik kapal." }];
    expect(directionProblems(scenes, ok, "tags")).toEqual([]);
    const bad = directionProblems(
      scenes,
      [{ id: 0, style: "", text: "[mock-annoyed] Tapi <sigh> bensinnya habis. [say this part very slowly and dramatically please] Jadi kamu naik perahu." }],
      "tags",
    ).join("\n");
    expect(bad).toMatch(/jangan pakai tag </);
    expect(bad).toMatch(/harus 1–5 kata/);
    expect(bad).toMatch(/sama persis/);
    expect(supportsAudioTags("eleven_v4")).toBe(true);
    expect(supportsAudioTags("eleven_multilingual_v2")).toBe(false);
  });

  it("merges consecutive chapters that share a style into one turn", () => {
    expect(
      mergeTurns([
        { id: 0, style: "Playful setup", text: "Kalau kamu isi bensin," },
        { id: 1, style: "playful setup", text: "kamu udah punya motor." },
        { id: 2, style: "mock-annoyed", text: "Tapi  bensinnya habis." },
        { id: 3, style: "playful setup", text: "Jadi kamu naik kapal." },
      ]),
    ).toEqual([
      { text: "Kalau kamu isi bensin, kamu udah punya motor.", style: "Playful setup" },
      { text: "Tapi bensinnya habis.", style: "mock-annoyed" },
      { text: "Jadi kamu naik kapal.", style: "playful setup" },
    ]);
  });
});

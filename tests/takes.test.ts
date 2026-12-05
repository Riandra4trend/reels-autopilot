import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppConfig } from "../src/core/config";
import { paths } from "../src/core/paths";
import type * as PathsModule from "../src/core/paths";
import { loadDraft, type ScriptDraft, saveDraft } from "../src/pipeline/drafts";
import {
  chooseTake,
  deleteTake,
  listTakes,
  loadPreviews,
  previewAudioFile,
  readyTake,
  recordPreviews,
  recordTake,
  type Take,
  takeAudioFile,
} from "../src/pipeline/takes";
import type { GeminiChoice, VoiceChoice } from "../src/pipeline/voice/choice";
import { fakeSynth } from "./fixtures/audio";
import { draft, withScene } from "./fixtures/script";

// Slogan terkunci dibaca dari paths.slogan: arahkan ke folder kosong supaya test tidak menyentuh data asli.
// vi.mock diangkat ke atas semua import, jadi modul bawaan di factory harus di-import di dalamnya.
vi.mock("../src/core/paths", async (importOriginal) => {
  const actual = await importOriginal<typeof PathsModule>();
  const { mkdtempSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  return { ...actual, paths: { ...actual.paths, slogan: mkdtempSync(join(tmpdir(), "reels-takes-slogan-")) } };
});

const config = {
  account: {
    handle: "@cara.dunia.bekerja",
    handleSpoken: "cara dunia bekerja",
    language: "id",
    cta: "Begitulah cara dunia bekerja! Mau tau yang lainnya? Follow {handle}!",
  },
} as unknown as AppConfig;

const EDGE: VoiceChoice = { provider: "edge", name: "id-ID-ArdiNeural", rate: "+10%", pitch: "+0Hz" };
const GEMINI: GeminiChoice = { provider: "gemini", voice: "voice_tes", model: "gemini-tts", style: "upbeat", emphasis: true, contextual: false };
const ID = "20261126-101500-jembatan";

describe("narration takes", () => {
  let dir: string;
  let item: ScriptDraft;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "reels-takes-"));
    item = draft(ID, "2026-11-26T10:15:00.000Z");
    saveDraft(item, dir);
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  afterAll(() => {
    fs.rmSync(paths.slogan, { recursive: true, force: true });
  });

  const record = () => recordTake(loadDraft(ID, dir), EDGE, { fallback: false }, config, dir, fakeSynth().synth);
  const edit = (patch: (current: ScriptDraft) => ScriptDraft) => saveDraft(patch(loadDraft(ID, dir)), dir);

  it("records a take without choosing it; only a chosen take makes the draft ready", async () => {
    const take = await record();

    expect(take).toMatchObject({ number: 1, voice: EDGE, slogan: "baru", fallbackReason: null });
    expect(take.voices).toHaveLength(item.script.scenes.length);
    expect(fs.existsSync(takeAudioFile(ID, 1, dir))).toBe(true);
    expect(loadDraft(ID, dir).chosenTake).toBeNull();
    expect(readyTake(loadDraft(ID, dir), config, dir)).toBeNull();

    const chosen = chooseTake(ID, 1, config, dir);
    expect(chosen.chosenTake).toBe(1);
    expect(readyTake(chosen, config, dir)?.number).toBe(1);
  });

  it("goes stale when the narrated words or the follow line change, but not for visual edits", async () => {
    await record();
    chooseTake(ID, 1, config, dir);

    edit((current) => ({ ...current, script: withScene(current.script, 1, { kicker: "BARU", visual: "Balok baja dari atas." }) }));
    expect(readyTake(loadDraft(ID, dir), config, dir)?.number).toBe(1);

    const otherCta = { ...config, account: { ...config.account, cta: "Follow {handle} ya!" } } as AppConfig;
    expect(readyTake(loadDraft(ID, dir), otherCta, dir)).toBeNull();

    edit((current) => ({ ...current, script: withScene(current.script, 1, { voiceover: "Papannya melengkung, jadi kamu pasang balok kayu." }) }));
    expect(readyTake(loadDraft(ID, dir), config, dir)).toBeNull();
    expect(() => chooseTake(ID, 1, config, dir)).toThrow("Rekam take baru");
    expect(chooseTake(ID, null, config, dir).chosenTake).toBeNull();
  });

  it("unchooses a take when it is deleted", async () => {
    await record();
    await record();
    chooseTake(ID, 2, config, dir);

    expect(deleteTake(ID, 1, dir).chosenTake).toBe(2);
    expect(deleteTake(ID, 2, dir).chosenTake).toBeNull();
    expect(listTakes(ID, dir)).toEqual([]);
    expect(() => deleteTake(ID, 2, dir)).toThrow("tidak ada");
  });

  it("prunes the oldest takes beyond eight but never the chosen one", async () => {
    const first = await record();
    chooseTake(ID, 1, config, dir);
    // Take 2–8 disalin dari take 1 supaya test tidak perlu merekam delapan kali.
    for (let number = 2; number <= 8; number++) {
      const target = path.dirname(takeAudioFile(ID, number, dir));
      fs.cpSync(path.dirname(takeAudioFile(ID, 1, dir)), target, { recursive: true });
      fs.writeFileSync(path.join(target, "take.json"), JSON.stringify({ ...first, number } satisfies Take));
    }

    await record();
    expect(listTakes(ID, dir).map((take) => take.number)).toEqual([9, 8, 7, 6, 5, 4, 3, 1]);
  });

  it("keeps no half-written take when recording fails", async () => {
    const failing = fakeSynth({ fail: () => "Koneksi putus" }).synth;
    await expect(recordTake(loadDraft(ID, dir), EDGE, { fallback: false }, config, dir, failing)).rejects.toThrow("Koneksi putus");
    expect(listTakes(ID, dir)).toEqual([]);
    expect(fs.readdirSync(path.join(dir, ID, "takes"))).toEqual([]);
  });

  it("records one style preview per unique style and reports failed styles per item", async () => {
    const { synth, calls } = fakeSynth({ fail: (choice) => (choice.provider === "gemini" && choice.style === "rusak" ? "Ditolak" : null) });
    const set = await recordPreviews(loadDraft(ID, dir), GEMINI, ["upbeat", "rusak", "upbeat "], config, dir, synth);

    expect(set.items.map((entry) => [entry.voice.provider === "gemini" && entry.voice.style, entry.error])).toEqual([
      ["upbeat", null],
      ["rusak", "Ditolak"],
    ]);
    // Cuplikan = pembuka + babak pertama, kata kunci dikapitalkan untuk Gemini.
    expect(set.text).toBe(`${item.script.scenes[0].voiceover} ${item.script.scenes[1].voiceover}`);
    expect(calls[0].text).toContain("PAPAN");
    expect(loadPreviews(ID, dir)).toEqual(set);
    expect(fs.existsSync(previewAudioFile(ID, set.items[0].file ?? "", dir))).toBe(true);

    const replaced = await recordPreviews(loadDraft(ID, dir), GEMINI, ["warm"], config, dir, synth);
    expect(loadPreviews(ID, dir)?.items).toEqual(replaced.items);
    expect(fs.existsSync(previewAudioFile(ID, "2.wav", dir))).toBe(false);
  });
});

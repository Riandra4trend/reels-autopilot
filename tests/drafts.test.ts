import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AppConfig } from "../src/core/config";
import { deleteDraft, listDrafts, loadDraft, saveDraft } from "../src/pipeline/drafts";
import { checkScript, scriptStats } from "../src/pipeline/script";
import { cleanScript, draft, withScene } from "./fixtures/script";

const config = {
  account: {
    handle: "@fakta.kecil_id",
    handleSpoken: null,
    language: "id",
    cta: "Ingin tahu informasi menarik lainnya? Ayo follow {handle}!",
  },
  // 25 detik × 2,4 kata/detik = target 60 kata (wajar: 43–78 kata).
  video: { targetSeconds: 25 },
} as unknown as AppConfig;

describe("draft store", () => {
  let root: string;
  let dir: string;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "reels-drafts-"));
    dir = path.join(root, "drafts");
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("returns nothing when the folder does not exist yet", () => {
    expect(listDrafts(dir)).toEqual([]);
  });

  it("round-trips a draft and lists the newest first regardless of save order", () => {
    const newer = draft("20261126-101500-jembatan", "2026-11-26T10:15:00.000Z");
    const older = draft("20261125-090000-sumur", "2026-11-25T09:00:00.000Z");
    saveDraft(newer, dir);
    saveDraft(older, dir);

    expect(loadDraft(newer.id, dir)).toEqual(newer);
    expect(listDrafts(dir).map((item) => item.id)).toEqual([newer.id, older.id]);
  });

  it("skips unreadable files instead of failing the whole list", () => {
    saveDraft(draft("20261126-101500-jembatan", "2026-11-26T10:15:00.000Z"), dir);
    fs.writeFileSync(path.join(dir, "rusak.json"), "{ bukan json");
    fs.writeFileSync(path.join(dir, "lama.json"), JSON.stringify({ id: "lama", script: { scenes: [] } }));

    expect(listDrafts(dir).map((item) => item.id)).toEqual(["20261126-101500-jembatan"]);
  });

  it("deletes a draft, after which loading reports it as missing", () => {
    const item = draft("20261126-101500-jembatan", "2026-11-26T10:15:00.000Z");
    saveDraft(item, dir);
    deleteDraft(item.id, dir);

    expect(listDrafts(dir)).toEqual([]);
    expect(() => loadDraft(item.id, dir)).toThrow(`Naskah "${item.id}" tidak ditemukan.`);
    expect(() => deleteDraft(item.id, dir)).toThrow("tidak ditemukan");
  });

  it("rejects ids that could escape the drafts folder", () => {
    const outside = path.join(root, "rahasia.json");
    fs.writeFileSync(outside, JSON.stringify(draft("rahasia", "2026-11-26T10:15:00.000Z")));

    for (const id of ["../rahasia", "..\\rahasia", "-rahasia", "rahasia.json", ""]) {
      expect(() => loadDraft(id, dir)).toThrow("tidak ditemukan");
      expect(() => deleteDraft(id, dir)).toThrow("tidak ditemukan");
    }
    expect(() => saveDraft(draft("../rahasia", "2026-11-26T10:15:00.000Z"), dir)).toThrow();
    expect(fs.existsSync(outside)).toBe(true);
    expect(JSON.parse(fs.readFileSync(outside, "utf8")).id).toBe("rahasia");
  });
});

describe("checkScript", () => {
  it("passes a clean closing-only naskah without errors or warnings", () => {
    expect(checkScript(cleanScript(), false, config)).toEqual({ errors: [], warnings: [] });
  });

  it("blocks broken structure as errors, not warnings", () => {
    const script = cleanScript();
    const swapped = { ...script, scenes: [...script.scenes.slice(0, 3), script.scenes[4], script.scenes[3]] };
    const check = checkScript(swapped, false, config);
    expect(check.errors.length).toBeGreaterThan(0);
    expect(check.errors.every((issue) => issue.scene === null)).toBe(true);
    expect(check.warnings).toEqual([]);
  });

  it("requires exactly one brand scene for a brand naskah", () => {
    const check = checkScript(cleanScript(), true, config);
    expect(check.errors).toHaveLength(1);
    expect(check.errors[0].message).toContain("brand");
  });

  it("treats a closing line that is only a follow invitation as an error", () => {
    const check = checkScript(withScene(cleanScript(), 4, { voiceover: "Ayo follow fakta titik kecil id!" }), false, config);
    expect(check.errors.map((issue) => issue.message).join("\n")).toContain("kalimat penutup");
  });

  it("reports length problems as warnings: total words for the whole naskah, hook length on scene 0", () => {
    const longHook =
      "Kalau kamu taruh papan di atas parit yang lebar dan dalam di belakang rumah nenek kamu di desa, kamu udah punya jembatan pertama.";
    const check = checkScript(withScene(cleanScript(), 0, { voiceover: longHook, keywords: [] }), false, config);
    expect(check.errors).toEqual([]);
    expect(check.warnings.map((issue) => issue.scene)).toEqual([0]);
    expect(check.warnings[0].message).toContain("hook");

    const short = withScene(cleanScript(), 1, { voiceover: "Papannya melengkung.", keywords: [], sfx: [] });
    const tooShort = checkScript(withScene(short, 2, { voiceover: "Ganti huruf I.", keywords: [] }), false, config);
    expect(tooShort.errors).toEqual([]);
    expect(tooShort.warnings).toEqual([{ scene: null, message: expect.stringContaining("total kata voiceover") }]);
  });

  it("warns per scene about keywords and sound effects that are never spoken", () => {
    let script = withScene(cleanScript(), 2, { keywords: ["huruf I", "baja"] });
    script = withScene(script, 4, { sfx: [{ word: "tepuk", sound: "success" }] });
    const check = checkScript(script, false, config);
    expect(check.errors).toEqual([]);
    expect(check.warnings).toEqual([
      { scene: 2, message: 'Babak 2: kata kunci "baja" tidak diucapkan di narasi, jadi tidak disorot.' },
      { scene: 4, message: 'Penutup: efek suara "success" di kata "tepuk" tidak diucapkan di narasi, jadi tidak dipakai.' },
    ]);
  });

  it("warns (without blocking) when a follow sentence is typed into the closing line", () => {
    const voiceover = "Selamat, kamu udah bikin jembatan gelagar sendiri! Follow buat yang lain ya.";
    const check = checkScript(withScene(cleanScript(), 4, { voiceover }), false, config);
    expect(check.errors).toEqual([]);
    expect(check.warnings).toEqual([
      { scene: 4, message: "Penutup: ajakan follow diganti otomatis dengan ajakan dari Pengaturan." },
    ]);
  });
});

describe("scriptStats", () => {
  it("counts naskah words without the follow CTA but includes it in the duration estimate", () => {
    // 53 kata naskah + 11 kata ajakan follow lisan = 64 kata / 2,4 kata per detik ≈ 27 detik.
    expect(scriptStats(cleanScript(), config)).toEqual({ words: 53, targetWords: 60, estSeconds: 27 });
  });
});

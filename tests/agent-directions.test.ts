import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { directionsSection, loadDirections } from "../src/pipeline/agent-visual";

const EARLIER = [
  { at: "2026-11-30T10:00:00.000Z", text: "babak 2 kapalnya lebih besar" },
  { at: "2026-12-01T08:30:00.000Z", text: "karakter lebih ekspresif\nwaktu kehabisan bensin" },
];

describe("directionsSection", () => {
  it("kosong kalau belum pernah ada arahan", () => {
    expect(directionsSection([], null)).toBe("");
  });

  it("arahan baru dikutip per baris, arahan lama tetap berlaku dan diberi tanggal", () => {
    const text = directionsSection(EARLIER, "ombaknya lebih dramatis\nlangit senja");
    expect(text).toBe(
      [
        "### Arahan baru (kerjakan sekarang)",
        "> ombaknya lebih dramatis",
        "> langit senja",
        "",
        "### Arahan sebelumnya (sudah diterapkan dan TETAP berlaku; jangan dibatalkan kecuali arahan baru jelas menggantinya)",
        "1. (2026-11-30) babak 2 kapalnya lebih besar",
        "2. (2026-12-01) karakter lebih ekspresif waktu kehabisan bensin",
      ].join("\n"),
    );
  });

  it("tanpa arahan baru (animasi dibuat ulang), arahan lama tetap ikut", () => {
    expect(directionsSection(EARLIER.slice(0, 1), null)).toBe(
      "### Arahan dari user (TETAP berlaku)\n1. (2026-11-30) babak 2 kapalnya lebih besar",
    );
  });
});

describe("loadDirections", () => {
  let dir: string | null = null;
  afterEach(() => {
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
    dir = null;
  });

  it("kosong kalau directions.json belum ada; entri tidak lengkap dilewati", () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "reels-directions-"));
    expect(loadDirections(dir)).toEqual([]);
    fs.mkdirSync(path.join(dir, "visual"));
    fs.writeFileSync(path.join(dir, "visual", "directions.json"), JSON.stringify([...EARLIER, { text: "tanpa tanggal" }, null]));
    expect(loadDirections(dir)).toEqual(EARLIER);
  });
});

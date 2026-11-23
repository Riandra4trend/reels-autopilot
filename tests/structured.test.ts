import { describe, expect, it } from "vitest";
import { extractJson } from "../src/pipeline/structured";

describe("extractJson", () => {
  it("parses a fenced json block surrounded by prose", () => {
    const text = 'Berikut naskahnya:\n```json\n{"title": "A", "n": 1}\n```\nSemoga membantu!';
    expect(extractJson(text)).toEqual({ title: "A", n: 1 });
  });

  it("takes the last complete object and ignores braces inside strings", () => {
    const text = 'Draft: {"x": 1}\nFinal: {"caption": "pakai {kurung} di teks", "ok": true} selesai.';
    expect(extractJson(text)).toEqual({ caption: "pakai {kurung} di teks", ok: true });
  });

  it("throws when the answer has no JSON object", () => {
    expect(() => extractJson("Maaf, saya tidak bisa.")).toThrow(/JSON/);
  });
});

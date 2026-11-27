import { describe, expect, it } from "vitest";
import type { AppConfig } from "../src/core/config";
import { applyStandardCta, closingLine, closingLineOfVideo, followWordIndex, spokenHandle } from "../src/pipeline/cta";
import type { VideoScript } from "../src/shared/script-schema";

const config = {
  account: {
    handle: "@fakta.kecil_id",
    handleSpoken: null,
    language: "id",
    cta: "Ingin tahu informasi menarik lainnya? Ayo follow {handle}!",
  },
} as unknown as AppConfig;

const SPOKEN_CTA = "Ingin tahu informasi menarik lainnya? Ayo follow fakta titik kecil id!";

function scriptWithCta(voiceover: string): VideoScript {
  return {
    scenes: [
      { type: "hook", voiceover: "Kalau kamu taruh papan di atas parit, kamu udah punya jembatan." },
      { type: "cta", voiceover, text: "Follow ya" },
    ],
  } as unknown as VideoScript;
}

describe("standard follow CTA", () => {
  it("speaks the handle without symbols", () => {
    expect(spokenHandle(config)).toBe("fakta titik kecil id");
  });

  it("keeps the closing line, drops the model's own follow invitation, and appends the configured CTA", () => {
    const result = applyStandardCta(scriptWithCta("Selamat, kamu udah bikin jembatan! Follow buat yang lain ya."), config);
    const cta = result.scenes.at(-1);
    expect(cta?.voiceover).toBe(`Selamat, kamu udah bikin jembatan! ${SPOKEN_CTA}`);
    expect(cta?.type === "cta" && cta.text).toBe("Ingin tahu informasi menarik lainnya?");
  });

  it("does not duplicate the CTA when the model already wrote it (case and punctuation insensitive)", () => {
    const voiceover = "Selamat, kamu udah bikin jembatan. ingin tahu informasi menarik lainnya? ayo follow fakta titik kecil id";
    const result = applyStandardCta(scriptWithCta(voiceover), config);
    expect(result.scenes.at(-1)?.voiceover).toBe(`Selamat, kamu udah bikin jembatan. ${SPOKEN_CTA}`);
  });

  it("points the follow card at the first word of the follow invitation", () => {
    const script = applyStandardCta(scriptWithCta("Selamat, kamu udah bikin jembatan!"), config);
    const words = script.scenes.at(-1)?.voiceover.split(/\s+/) ?? [];
    expect(words[followWordIndex(script, config)]).toBe("Ingin");
  });

  it("shows the follow card from the start when there is no closing line", () => {
    const script = applyStandardCta(scriptWithCta("Follow ya!"), config);
    expect(followWordIndex(script, config)).toBe(0);
  });

  it("drops an older follow invitation from a finished video even after the configured CTA changed", () => {
    const changed = { account: { ...config.account, cta: "Begitulah cara dunia bekerja! Follow {handle}!" } } as AppConfig;
    const voiceover = `Selamat, kamu udah bikin jembatan! ${SPOKEN_CTA}`;
    // Tanpa kartu follow lama, pertanyaannya ikut terbaca lagi sebelum ajakan yang baru.
    expect(closingLine(voiceover, changed)).toBe("Selamat, kamu udah bikin jembatan! Ingin tahu informasi menarik lainnya?");
    expect(closingLineOfVideo(voiceover, "Ingin tahu informasi menarik lainnya?", changed)).toBe("Selamat, kamu udah bikin jembatan!");
  });
});

import type { ScriptDraft } from "../../src/pipeline/drafts";
import type { Scene, VideoScript } from "../../src/shared/script-schema";

const visual = "Papan kayu di atas parit, kamera dari samping.";

/** Naskah bersih: 53 kata, kata kunci & efek suara semuanya diucapkan, penutup tanpa ajakan follow. */
export function cleanScript(): VideoScript {
  return {
    title: "Bikin Jembatan dari Nol",
    topic: "Kenapa jembatan modern memakai gelagar",
    theme: "midnight",
    scenes: [
      {
        type: "hook",
        voiceover: "Kalau kamu taruh papan di atas parit, kamu udah punya jembatan.",
        visual,
        kicker: "BIKIN JEMBATAN",
        title: "Papan",
        keywords: ["papan"],
        sfx: [],
        text: "Papan di atas parit",
        highlight: [],
      },
      {
        type: "step",
        voiceover: "Tapi papannya melengkung waktu kamu injak, jadi kamu pasang balok kayu di bawahnya.",
        visual,
        kicker: "MASALAH: MELENGKUNG",
        title: "Balok kayu",
        keywords: ["balok kayu"],
        sfx: [{ word: "injak", sound: "thud" }],
        emoji: "🪵",
      },
      {
        type: "step",
        voiceover: "Baloknya tetap bengkok, jadi kamu ganti dengan balok berbentuk huruf I.",
        visual,
        kicker: "MASALAH: BENGKOK",
        title: "Balok huruf I",
        keywords: ["huruf I"],
        sfx: [],
        emoji: "🔩",
      },
      {
        type: "step",
        voiceover: "Bentuk itu namanya gelagar, dan semua jembatan modern memakainya sampai sekarang.",
        visual,
        kicker: "NAMANYA",
        title: "Gelagar",
        keywords: ["gelagar"],
        sfx: [{ word: "gelagar", sound: "ding" }],
        emoji: "🌉",
      },
      {
        type: "cta",
        voiceover: "Selamat, kamu udah bikin jembatan gelagar sendiri!",
        visual,
        kicker: "SELESAI",
        title: "Kamu bikin jembatan!",
        keywords: [],
        sfx: [],
        text: "Follow ya",
      },
    ],
    caption: "Dari papan sampai gelagar: begini jembatan berkembang.",
    hashtags: ["#jembatan", "#teknik", "#faktaunik"],
    sources: [],
    confidence: "high",
    factCheckNote: "",
  };
}

export function withScene(script: VideoScript, index: number, patch: Partial<Scene>): VideoScript {
  return { ...script, scenes: script.scenes.map((scene, i) => (i === index ? ({ ...scene, ...patch } as Scene) : scene)) };
}

export function draft(id: string, createdAt: string): ScriptDraft {
  return {
    id,
    idea: "kenapa jembatan pakai gelagar",
    brand: null,
    refId: null,
    inspiration: null,
    research: true,
    createdAt,
    updatedAt: createdAt,
    llm: { provider: "claude", durationMs: 1200, attempts: 1 },
    script: cleanScript(),
    chosenTake: null,
    revisions: [],
  };
}

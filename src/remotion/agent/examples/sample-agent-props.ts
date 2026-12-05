import { REEL_FPS } from "../../../shared/constants";
import type { ReelProps, Scene, SceneTiming, VideoScript, WordTiming } from "../../../shared/script-schema";

/*
 * Props contoh engine agent (Studio/QA) untuk examples/JalanRaya.tsx. Narasi sintetis: ±2.8 kata/detik dengan jeda
 * setelah tanda baca, di atas file hening `examples/silence.mp3` (ada di public/), supaya caption, `wordFrame()` dan
 * SFX bekerja persis seperti hasil TTS sungguhan.
 */

const WORD_MS = 1000 / 2.8;
const LEAD_MS = 200;
const TAIL_MS = 550;

const speak = (voiceover: string): { words: WordTiming[]; durationMs: number } => {
  let at = LEAD_MS;
  const words = voiceover.split(/\s+/).filter(Boolean).map((text): WordTiming => {
    const startMs = Math.round(at);
    // Kata panjang sedikit lebih lama; rata-rata tetap ±WORD_MS.
    const endMs = Math.round(at + WORD_MS * (0.55 + text.length * 0.075));
    at = endMs + (/[.!?]$/.test(text) ? 430 : /[,;:]$/.test(text) ? 190 : 0);
    return { text, startMs, endMs };
  });
  return { words, durationMs: words[words.length - 1].endMs + TAIL_MS };
};

const scenes: Scene[] = [
  {
    type: "hook",
    voiceover: "Kalau kamu ratain tanah dari rumah ke warung, kamu udah punya jalan.",
    visual:
      "Frame pertama: maskot sudah memadatkan jalur tanah di antara rumah dan warung dengan alat tumbuk. Kamera rendah mendekat, lalu naik memperlihatkan rumah, warung, dan jalur tanah di antaranya. Saat 'jalan': chip ✓ dan callout TANAH.",
    kicker: "BIKIN JALAN DARI NOL",
    title: "Jalan tanah",
    term: "jalan tanah",
    keywords: ["tanah", "jalan"],
    sfx: [
      { word: "ratain", sound: "thud" },
      { word: "jalan", sound: "pop" },
    ],
    text: "Bikin jalan raya dari nol",
    highlight: ["jalan raya"],
    emoji: "🛣️",
  },
  {
    type: "step",
    voiceover:
      "Tapi pas hujan, tanahnya jadi lumpur. Motormu selip, kamu nyungsep. Jadi tanahnya kamu lapisi batu yang dipadatkan. Ini namanya lapis pondasi.",
    visual:
      "Hujan turun, jalur tanah jadi lumpur. Maskot naik skuter, oleng, lalu nyungsep ke lumpur (burst + cipratan tepat di 'nyungsep'). Batu-batu jatuh ke jalur saat 'batu', ditumbuk sampai padat. Kamera turun ke potongan tanah: callout LAPIS PONDASI.",
    kicker: "MASALAH: BECEK",
    title: "Lapis pondasi",
    term: "batu",
    keywords: ["hujan", "lumpur", "nyungsep", "batu", "lapis pondasi"],
    sfx: [
      { word: "nyungsep", sound: "splash" },
      { word: "batu", sound: "click" },
      { word: "pondasi", sound: "ding" },
    ],
    emoji: "🪨",
  },
  {
    type: "step",
    voiceover:
      "Tapi batunya goyang, debunya ke mana-mana. Jadi di atasnya kamu tuang aspal panas, terus kamu gilas sampai rata. Ini namanya lapis aspal.",
    visual:
      "Skuter lewat di atas batu: batu bergetar, debu mengepul, maskot batuk. Aspal hitam panas dituang menutupi batu, lalu maskot menggilasnya dengan mesin gilas sampai rata. Chip ✓ mulus, callout LAPIS ASPAL di potongan tanah.",
    kicker: "MASALAH: BERDEBU",
    title: "Lapis aspal",
    term: "aspal",
    keywords: ["debunya", "aspal panas", "gilas", "lapis aspal"],
    sfx: [
      { word: "goyang", sound: "fail" },
      { word: "gilas", sound: "whoosh" },
      { word: "lapis aspal", sound: "ding" },
    ],
    emoji: "🛢️",
  },
  {
    type: "step",
    voiceover:
      "Tapi air hujan menggenang, aspalnya cepat bolong. Jadi tengah jalannya kamu bikin sedikit lebih tinggi, biar air lari ke selokan di pinggir.",
    visual:
      "Hujan lagi: genangan di aspal, lalu lubang muncul tepat di 'bolong' (chip ✗). Kamera ke potongan melintang: tengah jalan terangkat jadi punggung jalan, selokan muncul di kedua sisi saat 'selokan', panah biru menunjukkan air lari ke pinggir.",
    kicker: "MASALAH: AIR MENGGENANG",
    title: "Punggung jalan + selokan",
    term: "selokan",
    keywords: ["menggenang", "bolong", "lebih tinggi", "selokan"],
    sfx: [
      { word: "bolong", sound: "crack" },
      { word: "selokan", sound: "pop" },
    ],
    emoji: "💧",
  },
  {
    type: "cta",
    voiceover: "Selamat, kamu udah bikin jalan raya. Ingin tahu informasi menarik lainnya? Ayo follow faktakecil!",
    visual:
      "Maskot bersorak melompat (burst SELAMAT!), marka jalan muncul satu per satu, skuter melaju mulus. Kamera mundur lebar; saat kartu follow muncul dunia tetap hidup pelan di belakangnya.",
    kicker: "SELESAI",
    title: "Kamu bikin jalan raya!",
    term: "jalan raya",
    keywords: ["jalan raya"],
    sfx: [{ word: "Selamat", sound: "success" }],
    text: "Mau tahu yang lain?",
    subtext: "Follow biar nggak ketinggalan",
  },
];

const script: VideoScript = {
  title: "Bikin jalan raya dari nol",
  topic: "Lapisan jalan raya: tanah dasar, lapis pondasi batu, lapis aspal, punggung jalan dan selokan",
  theme: "paper",
  scenes,
  caption: "Jalan raya itu berlapis-lapis, dan tiap lapis ada gara-gara satu masalah. Lapis mana yang baru kamu tahu?",
  hashtags: ["faktakecil", "jalanraya", "tekniksipil", "tahukahkamu"],
  sources: [{ title: "Perkerasan jalan – Wikipedia", url: "https://id.wikipedia.org/wiki/Perkerasan_jalan" }],
  confidence: "high",
  factCheckNote: "Contoh QA engine agent: urutan lapisan disederhanakan (tanah dasar → pondasi agregat → aspal → drainase).",
};

let audioMs = 0;
let frames = 0;
let followCardFrom = 0;
const timings: SceneTiming[] = scenes.map((scene) => {
  const { words, durationMs } = speak(scene.voiceover);
  const durationInFrames = Math.round((durationMs / 1000) * REEL_FPS);
  const follow = words.find((word) => word.text === "Ingin");
  if (scene.type === "cta" && follow) followCardFrom = frames + Math.round((follow.startMs / 1000) * REEL_FPS);
  const timing: SceneTiming = {
    durationInFrames,
    voice: { src: "examples/silence.mp3", startMs: audioMs, endMs: audioMs + durationMs, words },
  };
  audioMs += durationMs;
  frames += durationInFrames;
  return timing;
});

export const jalanRayaProps: ReelProps = {
  script,
  timings,
  handle: "@faktakecil",
  followCardFrom,
  locale: "id-ID",
  captions: true,
  sfx: true,
  music: null,
  brand: null,
};

import { buildBeats, findWordFrame } from "../shared/beats";
import { REEL_FPS } from "../shared/constants";
import type { BrandStyle, ReelProps, Scene, SceneOf, SceneTiming, WordTiming } from "../shared/script-schema";

/** Cerita "bikin dari nol": hook → babak masalah/solusi/istilah → satu angka. */
const story: Scene[] = [
  {
    type: "hook",
    voiceover: "Kalau kamu injak rumput yang sama tiap hari, kamu udah punya jalan. Namanya jalan setapak.",
    visual: "Padang rumput; karakter 'kamu' bolak-balik di jalur yang sama sampai rumputnya gundul jadi garis tanah. Saat 'jalan setapak' kamera naik memperlihatkan jalurnya.",
    kicker: "Bikin jalan raya dari nol",
    title: "Jalan setapak",
    term: "jalan setapak",
    keywords: ["rumput", "jalan setapak"],
    sfx: [
      { word: "injak", sound: "pop" },
      { word: "jalan setapak", sound: "ding" },
    ],
    text: "Bikin jalan raya dari nol, bisa?",
    highlight: ["jalan raya"],
    emoji: "👣",
  },
  {
    type: "step",
    voiceover: "Tapi begitu hujan, tanahnya jadi lumpur dan roda gerobakmu ambles. Jadi kamu tabur batu pecah, lalu kamu padatkan.",
    visual: "Hujan turun, jalur tanah jadi lumpur, roda gerobak ambles saat 'ambles'. Kamu menabur batu pecah lalu memadatkannya dengan alat tumbuk saat 'padatkan'.",
    kicker: "Masalah: hujan bikin becek",
    title: "Lapis batu pecah",
    term: "batu pecah",
    keywords: ["lumpur", "ambles", "batu pecah", "padatkan"],
    sfx: [
      { word: "ambles", sound: "fall" },
      { word: "batu pecah", sound: "click" },
      { word: "padatkan", sound: "thud" },
    ],
    emoji: "🪨",
  },
  {
    type: "step",
    voiceover: "Tapi pas mobil ngebut, batunya lepas dan debunya ke mana-mana. Jadi kamu ikat batunya pakai aspal.",
    visual: "Mobil melaju di jalan batu, kerikil terlempar saat 'lepas' dan debu mengepul. Kamu menuang aspal hitam yang merekatkan batu-batunya; mobil lewat lagi dengan mulus.",
    kicker: "Masalah: debu dan batu lepas",
    title: "Ikat pakai aspal",
    term: "aspal",
    keywords: ["ngebut", "lepas", "debunya", "aspal"],
    sfx: [
      { word: "ngebut", sound: "whoosh" },
      { word: "lepas", sound: "crack" },
      { word: "aspal", sound: "success" },
    ],
    emoji: "🚗",
  },
  {
    type: "step",
    voiceover: "Tapi air hujan menggenang dan bikin jalannya berlubang. Jadi tengah jalan kamu bikin lebih tinggi, biar airnya lari ke selokan.",
    visual: "Penampang jalan: genangan di tengah berubah jadi lubang saat 'berlubang'. Permukaannya lalu melengkung naik di tengah dan air mengalir ke selokan kiri-kanan.",
    kicker: "Masalah: air menggenang",
    title: "Tengahnya lebih tinggi",
    term: "lebih tinggi",
    keywords: ["menggenang", "berlubang", "lebih tinggi", "selokan"],
    sfx: [
      { word: "berlubang", sound: "fail" },
      { word: "tinggi", sound: "rise" },
      { word: "selokan", sound: "splash" },
    ],
    emoji: "🌧️",
  },
  {
    type: "step",
    voiceover: "Tapi begitu truk berat lewat, jalannya retak. Jadi kamu susun berlapis-lapis: batu kasar di bawah, batu halus, baru aspal. Susunan ini namanya perkerasan.",
    visual: "Truk besar lewat dan aspal retak saat 'retak'. Tanah terbuka seperti potongan kue; lapisan muncul satu per satu dari bawah, lalu label PERKERASAN menunjuk susunannya.",
    kicker: "Masalah: truk berat lewat",
    title: "Berlapis biar kuat menahan truk berat",
    term: "perkerasan",
    keywords: ["truk berat", "retak", "berlapis-lapis", "perkerasan"],
    sfx: [
      { word: "truk", sound: "whoosh" },
      { word: "retak", sound: "crack" },
      { word: "aspal", sound: "click" },
      { word: "perkerasan", sound: "ding" },
    ],
    emoji: "🚚",
  },
  {
    type: "number",
    voiceover: "Tebal semua lapisannya bisa lebih dari setengah meter. Padahal yang kamu lihat cuma aspal di paling atas.",
    visual: "Kamera turun menyusuri penampang jalan dengan penggaris raksasa di sampingnya; angka berhenti di 50 cm lebih, lalu naik lagi ke permukaan aspal yang tipis.",
    kicker: "Seberapa tebal jalan raya?",
    title: "Lebih tebal dari yang kelihatan",
    keywords: ["setengah meter", "aspal"],
    sfx: [{ word: "setengah", sound: "rise" }],
    value: 50,
    prefix: ">",
    suffix: " cm",
    label: "Tebal total lapisan jalan raya, dari tanah dasar sampai aspal",
    emoji: "📏",
  },
];

const brandScene: SceneOf<"brand"> = {
  type: "brand",
  voiceover: "Biar perjalananmu aman di jalan mana pun, Roda Prima bikin ban yang tetap mencengkeram di jalan basah.",
  visual: "Motor kamu melaju di jalan raya yang baru jadi saat gerimis; close-up ban Roda Prima membelah genangan tipis tanpa selip.",
  kicker: "Didukung oleh",
  title: "Teman di jalan basah",
  term: "Roda Prima",
  keywords: ["Roda Prima", "mencengkeram"],
  sfx: [{ word: "mencengkeram", sound: "click" }],
  brandName: "Roda Prima",
  tagline: "Ban awet di segala jalan",
  benefit: "Ban Roda Prima tetap mencengkeram di jalan basah maupun kering",
  emoji: "🛞",
};

const ctaScene: SceneOf<"cta"> = {
  type: "cta",
  voiceover: "Selamat, kamu udah bikin jalan raya. Follow buat bikin hal lain dari nol, dan simpan video ini biar nggak lupa.",
  visual: "Kamera mundur memperlihatkan jalan raya penuh kendaraan; kamu melambai di pinggir jalan, lalu kartu follow muncul.",
  kicker: "Selesai",
  title: "Kamu bikin jalan raya!",
  term: "jalan raya",
  keywords: ["Selamat", "jalan raya"],
  sfx: [{ word: "Selamat", sound: "success" }],
  text: "Mau bikin apa lagi dari nol?",
  subtext: "Besok: bikin rel kereta",
};

/** Narasi sintetis untuk QA: ±2,8 kata/detik, jeda pendek setelah tanda baca (ms relatif awal scene). */
const speak = (voiceover: string): WordTiming[] => {
  let at = 100;
  return voiceover.split(/\s+/).filter(Boolean).map((text) => {
    const startMs = at;
    const endMs = startMs + 150 + text.replace(/[^\p{L}\p{N}]/gu, "").length * 32;
    at = endMs + (/[.?!]$/.test(text) ? 320 : /[,:;]$/.test(text) ? 180 : 30);
    return { text, startMs, endMs };
  });
};

/** Tiap scene memakai rentang file narasi (senyap) yang berurutan, sejajar dengan frame awalnya. */
const buildTimings = (scenes: readonly Scene[]): SceneTiming[] => {
  let from = 0;
  return scenes.map((scene) => {
    const words = speak(scene.voiceover);
    const durationInFrames = Math.ceil(((words[words.length - 1].endMs + 450) / 1000) * REEL_FPS);
    const startMs = Math.round((from / REEL_FPS) * 1000);
    from += durationInFrames;
    return {
      durationInFrames,
      voice: { src: "examples/silence.mp3", startMs, endMs: Math.round((from / REEL_FPS) * 1000), words },
    };
  });
};

const buildProps = (scenes: Scene[], brand: BrandStyle | null): ReelProps => {
  const script: ReelProps["script"] = {
    title: "Bikin jalan raya dari nol",
    topic: "Cara kerja jalan raya: dari jalan setapak, batu pecah, aspal, sampai perkerasan berlapis",
    theme: "paper",
    scenes,
    caption: "Jalan raya itu ternyata kue lapis. Dari jalan setapak sampai aspal, tiap lapis menyelesaikan satu masalah.",
    hashtags: ["bikindarinol", "tekniksipil", "tahukahkamu"],
    sources: [
      { title: "Macadam – Wikipedia", url: "https://en.wikipedia.org/wiki/Macadam" },
      { title: "Road surface – Wikipedia", url: "https://en.wikipedia.org/wiki/Road_surface" },
    ],
    confidence: "medium",
    factCheckNote: "Tebal total perkerasan bervariasi menurut kelas jalan; 'lebih dari setengah meter' berlaku untuk jalan raya berbeban berat.",
  };
  const timings = buildTimings(scenes);
  const ctaBeat = buildBeats(script, timings)[scenes.length - 1];
  return {
    script,
    timings,
    handle: "@bikindarinol",
    // Kartu follow muncul tepat saat ajakan "Follow …" mulai diucapkan.
    followCardFrom: findWordFrame(ctaBeat, "Follow") ?? ctaBeat.from,
    locale: "id-ID",
    captions: true,
    sfx: true,
    music: null,
    brand,
  };
};

/** Props contoh untuk Remotion Studio / QA: hook → 4 step → number → cta, narasi senyap dengan timing kata sintetis. */
export const sampleProps: ReelProps = buildProps([...story, ctaScene], null);

/** Varian sponsor untuk QA scene `brand` / BrandBadge: babak brand sebelum cta, warna aksen mengikuti brand. */
export const sampleBrandProps: ReelProps = buildProps([...story, brandScene, ctaScene], {
  name: "Roda Prima",
  logo: null,
  primary: "#1d4ed8",
  secondary: "#f59e0b",
  disclosure: "Kolaborasi berbayar",
});

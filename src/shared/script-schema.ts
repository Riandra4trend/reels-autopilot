import { z } from "zod";
import { SFX_IDS } from "./constants";

/**
 * Kontrak tunggal antara Claude (output JSON), pipeline (validasi), dan Remotion (render).
 * Remotion hanya boleh `import type` dari file ini agar zod tidak ikut ter-bundle.
 */

export const THEME_IDS = ["midnight", "sunset", "ocean", "forest", "paper", "neon"] as const;
export const ThemeIdSchema = z.enum(THEME_IDS);
export type ThemeId = z.infer<typeof ThemeIdSchema>;

const emoji = () =>
  z.string().min(1).max(16).describe("Satu emoji konkret yang mewakili benda/konsep (mis. 🧴 🍜 🛵 🔌).");
const highlight = () =>
  z
    .array(z.string().min(1).max(40))
    .max(3)
    .describe("Kata/frasa yang PERSIS muncul di teks layar dan diberi warna aksen. Boleh kosong.");

/**
 * Field yang dimiliki SETIAP scene. Satu scene = satu "babak" cerita (±8–18 detik): header (kicker + title)
 * tetap tampil selama babak itu, narasi dibacakan, dan animasi mengikuti kata demi kata.
 */
const beat = () => ({
  voiceover: z
    .string()
    .min(1)
    .max(420)
    .describe("Narasi lisan babak ini (dibacakan TTS). Kalimat pendek gaya ngobrol; biasanya masalah → solusi → nama."),
  visual: z
    .string()
    .min(10)
    .max(700)
    .describe(
      "Arahan sutradara untuk animasi custom: benda/setting NYATA apa yang terlihat, apa yang dilakukan karakter 'kamu', gerak kamera, dan perubahan apa yang terjadi tepat pada kata tertentu di voiceover.",
    ),
  kicker: z
    .string()
    .min(2)
    .max(36)
    .describe('Label kecil HURUF KAPITAL di atas judul: konteks/masalah babak ini, mis. "BIKIN JEMBATAN DARI NOL", "MASALAH: BAMBUNYA PATAH", "SELESAI".'),
  title: z
    .string()
    .min(2)
    .max(44)
    .describe('Judul babak (solusi/bentuk saat ini, tanpa nomor versi), mis. "Jembatan bambu", "Gelagar huruf I", "Kamu bikin jembatan!".'),
  term: z
    .string()
    .max(28)
    .optional()
    .describe('Istilah kunci babak ini, tampil sebagai kotak aksen di header. Kalau ada di dalam `title` (ejaan sama) kata itu yang dikotaki, kalau tidak ditempel setelah judul. Mis. title "Jembatan bambu" + term "bambu".'),
  keywords: z
    .array(z.string().min(1).max(28))
    .max(8)
    .describe("3–6 kata/frasa kunci yang PERSIS ada di voiceover; diberi kotak aksen di caption saat diucapkan (benda, akibat, istilah)."),
  sfx: z
    .array(
      z.object({
        word: z.string().min(1).max(28).describe("Kata di voiceover yang memicu efek suara."),
        sound: z.enum(SFX_IDS),
      }),
    )
    .max(4)
    .describe("Efek suara yang menempel pada aksi: crack saat patah, thud saat roboh, splash saat kecebur, ding saat istilah disebut, dst."),
});

/** Kalimat pembuka: "Kalau kamu <aksi paling sederhana>, kamu udah punya <benda>." */
const HookScene = z.object({
  type: z.literal("hook"),
  ...beat(),
  text: z.string().min(1).max(90).describe("Hook versi ringkas untuk layar, maksimal ~8 kata."),
  highlight: highlight(),
  emoji: emoji().optional(),
});

/** Babak cerita: masalah → solusi → nama. Header (kicker + title) sudah memuat isinya; emoji dipakai engine template. */
const StepScene = z.object({
  type: z.literal("step"),
  ...beat(),
  emoji: emoji(),
});

/** Babak yang intinya SATU angka (rekor, tahun, ukuran). */
const NumberScene = z.object({
  type: z.literal("number"),
  ...beat(),
  value: z.number().describe("Angka yang dianimasikan menghitung naik."),
  decimals: z.number().int().min(0).max(2).optional(),
  prefix: z.string().max(8).optional().describe("Mis. 'Rp' atau '±'."),
  suffix: z.string().max(14).optional().describe("Mis. '%', 'x', ' juta', ' km'."),
  label: z.string().min(1).max(90).describe("Penjelasan singkat angka tersebut."),
  emoji: emoji().optional(),
});

/** Babak yang solusinya produk brand (video sponsor). */
const BrandScene = z.object({
  type: z.literal("brand"),
  ...beat(),
  brandName: z.string().min(1).max(40),
  tagline: z.string().max(60).optional(),
  benefit: z.string().min(1).max(110),
  emoji: emoji().optional(),
});

/** Penutup: "Selamat, kamu udah bikin …" lalu ajakan follow (kartu follow ditimpa wrapper). */
const CtaScene = z.object({
  type: z.literal("cta"),
  ...beat(),
  text: z.string().min(1).max(70),
  subtext: z.string().max(60).optional(),
});

export const SceneSchema = z.discriminatedUnion("type", [HookScene, StepScene, NumberScene, BrandScene, CtaScene]);
export type Scene = z.infer<typeof SceneSchema>;
export type SceneType = Scene["type"];
export type SceneOf<T extends SceneType> = Extract<Scene, { type: T }>;

export const VideoScriptSchema = z.object({
  title: z.string().min(3).max(80).describe("Judul internal video."),
  topic: z.string().min(3).max(160),
  theme: ThemeIdSchema,
  scenes: z.array(SceneSchema).min(5).max(14),
  caption: z.string().min(20).max(1500).describe("Caption Instagram TANPA hashtag."),
  hashtags: z.array(z.string().min(2).max(40)).min(3).max(12),
  sources: z
    .array(z.object({ title: z.string().min(1).max(200), url: z.string().min(1).max(500) }))
    .max(8),
  confidence: z
    .enum(["high", "medium", "low"])
    .describe("Seberapa yakin semua klaim faktual di video ini benar."),
  factCheckNote: z.string().max(600).describe("Catatan singkat verifikasi fakta / bagian yang perlu dicek manusia."),
});
export type VideoScript = z.infer<typeof VideoScriptSchema>;

/* ---------- Props render (pipeline -> Remotion). Semua path relatif ke publicDir render. ---------- */

export type WordTiming = { text: string; startMs: number; endMs: number };

export type SceneTiming = {
  durationInFrames: number;
  /**
   * Potongan narasi untuk scene ini; null = tanpa voiceover (TTS mati/gagal).
   * Seluruh narasi ada di satu file (`src`); scene memutar rentang [startMs, endMs] mulai dari frame pertamanya.
   * `words` relatif terhadap awal scene (0 = frame pertama scene).
   */
  voice: { src: string; startMs: number; endMs: number; words: WordTiming[] } | null;
};

export type BrandStyle = {
  name: string;
  /** Path relatif publicDir (mis. "brand/logo.png") atau null. */
  logo: string | null;
  primary: string | null;
  secondary: string | null;
  /** Label disclosure kecil di scene brand, mis. "Kolaborasi berbayar". */
  disclosure: string | null;
};

export type ReelProps = {
  script: VideoScript;
  /** Panjang sama dengan script.scenes. */
  timings: SceneTiming[];
  /** Akun untuk kartu follow, mis. "@faktakecil". String kosong = disembunyikan. */
  handle: string;
  /** Frame absolut saat kartu follow muncul (di dalam scene cta, tepat ketika ajakan follow mulai diucapkan). */
  followCardFrom: number;
  /** BCP-47 untuk format angka & label bawaan (MITOS/FAKTA vs MYTH/FACT), mis. "id-ID" atau "en-US". */
  locale: string;
  captions: boolean;
  sfx: boolean;
  music: { src: string; volume: number } | null;
  brand: BrandStyle | null;
};

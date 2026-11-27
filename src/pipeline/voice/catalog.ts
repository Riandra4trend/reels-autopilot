import type { AppConfig } from "../../core/config";
import { defaultVoiceChoice, type VoiceChoice, voiceKey } from "./choice";
import { listElevenLabsVoices } from "./elevenlabs";
import { listGeminiVoices } from "./gemini";
import type { VoiceProviderId } from "./provider";

// en-US-AndrewMultilingualNeural sengaja tidak ada: untuk teks Indonesia layanannya sering memutus stream di tengah.
export const EDGE_VOICES = [
  { name: "en-AU-WilliamMultilingualNeural", note: "pria, multilingual" },
  { name: "en-US-BrianMultilingualNeural", note: "pria, santai, multilingual" },
  { name: "de-DE-FlorianMultilingualNeural", note: "pria, multilingual" },
  { name: "fr-FR-RemyMultilingualNeural", note: "pria, multilingual" },
  { name: "en-US-AvaMultilingualNeural", note: "wanita, multilingual" },
  { name: "en-US-EmmaMultilingualNeural", note: "wanita, multilingual" },
  { name: "id-ID-ArdiNeural", note: "pria, suara Indonesia standar, default versi awal aplikasi ini" },
  { name: "id-ID-GadisNeural", note: "wanita, suara Indonesia standar" },
];

/** Suara unggulan Gemini yang cocok untuk narasi edukasi santai. */
export const GEMINI_FEATURED = [
  { name: "Achird", note: "ramah" },
  { name: "Puck", note: "ceria" },
  { name: "Charon", note: "informatif" },
  { name: "Sulafat", note: "hangat" },
];

/**
 * Arahan gaya bicara siap pakai untuk Gemini (`speech_metadata.style`): frasa pendek bahasa Inggris tentang emosi,
 * tempo, dan nada. Umur, jenis kelamin, dan logat bukan urusan gaya (itu bagian dari suaranya).
 */
export const STYLE_PRESETS = [
  { label: "Asik & bertenaga", style: "upbeat, playful, punchy" },
  { label: "Hangat & tersenyum", style: "warm and enthusiastic, smiling" },
  { label: "Penasaran, nada naik di kata kunci", style: "excited and curious, brisk pace, pitch rises on key words" },
  { label: "Pencerita yakin", style: "confident storyteller, clear and lively" },
  { label: "Santai ngobrol", style: "relaxed and conversational, friendly" },
  { label: "Heboh tapi jelas", style: "high energy, enthusiastic, crisp articulation" },
];

export type VoiceOption = {
  provider: VoiceProviderId;
  /** Id suara: voice Gemini, nama Edge, atau voiceId ElevenLabs. */
  id: string;
  name: string;
  note: string;
  /** Kelompok di daftar pilihan. */
  group: string;
  voiceKey: string;
};

const GROUP = {
  designed: "Suara desain kamu",
  gemini: "Gemini",
  elevenlabs: "ElevenLabs",
  edge: "Edge (gratis)",
  current: "Dipakai sekarang",
} as const;

const option = (provider: VoiceProviderId, id: string, name: string, note: string, group: string): VoiceOption => ({
  provider,
  id,
  name,
  note,
  group,
  voiceKey: `${provider}:${id}`,
});

/**
 * Semua suara yang bisa dipakai sekarang: suara desain + regional Gemini (kalau GEMINI_API_KEY ada), suara unggulan
 * Gemini, My Voices ElevenLabs (kalau ELEVENLABS_API_KEY ada), dan Edge. Daftar dari layanan yang gagal dibaca dilewati
 * dan dicatat di `problems`. Suara default selalu ikut walau tidak ada di daftar layanannya.
 */
export async function listVoiceOptions(config: AppConfig): Promise<{ options: VoiceOption[]; problems: string[] }> {
  const options: VoiceOption[] = [];
  const problems: string[] = [];
  const locale = config.account.language === "id" ? "id-ID" : "en-US";

  if (process.env.GEMINI_API_KEY) {
    try {
      for (const voice of await listGeminiVoices(locale)) {
        const designed = voice.id.startsWith("voice_");
        options.push(option("gemini", voice.id, voice.name, voice.description, designed ? GROUP.designed : GROUP.gemini));
      }
    } catch (error) {
      problems.push(`Daftar suara Gemini tidak terbaca: ${(error as Error).message}`);
    }
    for (const voice of GEMINI_FEATURED) {
      options.push(option("gemini", voice.name, voice.name, voice.note, GROUP.gemini));
    }
  }
  if (process.env.ELEVENLABS_API_KEY) {
    try {
      for (const voice of await listElevenLabsVoices()) {
        const note = [voice.category, voice.language, voice.description].filter(Boolean).join(" · ");
        options.push(option("elevenlabs", voice.id, voice.name, note, GROUP.elevenlabs));
      }
    } catch (error) {
      problems.push(`Daftar suara ElevenLabs tidak terbaca: ${(error as Error).message}`);
    }
  }
  for (const voice of EDGE_VOICES) options.push(option("edge", voice.name, voice.name, voice.note, GROUP.edge));

  const unique = [...new Map(options.map((item) => [item.voiceKey, item])).values()];
  let current: VoiceChoice | null = null;
  try {
    current = defaultVoiceChoice(config);
  } catch {
    // ElevenLabs tanpa voice: tidak ada suara default untuk ditambahkan.
  }
  if (current && !unique.some((item) => item.voiceKey === voiceKey(current))) {
    const id = voiceKey(current).slice(current.provider.length + 1);
    unique.unshift(option(current.provider, id, id, "suara default di Pengaturan", GROUP.current));
  }
  return { options: unique, problems };
}

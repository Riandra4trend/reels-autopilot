import { z } from "zod";
import { type AppConfig, loadConfig, updateConfigFile } from "../../core/config";
import { resolveVoiceProvider, type VoiceProviderId } from "./provider";

/**
 * Satu pilihan suara lengkap: provider, suaranya, dan cara bicaranya. Dipakai tahap Suara (take, cuplikan, slogan)
 * dan disimpan di setiap take supaya hasilnya bisa direkam ulang persis sama.
 */
export const VoiceChoiceSchema = z.discriminatedUnion("provider", [
  z.object({
    provider: z.literal("gemini"),
    voice: z.string().trim().min(1).max(120),
    model: z.string().trim().min(1).max(120),
    /** Arahan gaya bicara (frasa pendek bahasa Inggris: emosi, tempo, nada). Kosong = tanpa arahan. */
    style: z.string().trim().max(300),
    /** Kata kunci tiap babak ditulis kapital supaya diberi tekanan. */
    emphasis: z.boolean(),
    /** Intonasi per kalimat diarahkan Claude sesuai isinya (lihat voice/director.ts). */
    contextual: z.boolean().default(false),
  }),
  z.object({
    provider: z.literal("edge"),
    name: z.string().trim().min(1).max(120),
    rate: z.string().regex(/^[+-]\d{1,3}%$/, 'Tempo Edge ditulis seperti "+12%"'),
    pitch: z.string().regex(/^[+-]\d{1,3}Hz$/, 'Nada Edge ditulis seperti "+0Hz"'),
  }),
  z.object({
    provider: z.literal("elevenlabs"),
    voiceId: z.string().trim().min(1).max(120),
    model: z.string().trim().min(1).max(120),
    stability: z.number().min(0).max(1),
    similarity: z.number().min(0).max(1),
    style: z.number().min(0).max(1),
    speed: z.number().min(0.7).max(1.2),
    /** Audio tag [ … ] diarahkan Claude sesuai isi tiap babak (hanya model v3/v4, lihat voice/director.ts). */
    contextual: z.boolean().default(false),
  }),
]);
export type VoiceChoice = z.infer<typeof VoiceChoiceSchema>;
export type GeminiChoice = Extract<VoiceChoice, { provider: "gemini" }>;

/** Pilihan suara untuk satu provider dari reels.config.json; null kalau ElevenLabs belum punya voice. */
export function voiceChoiceFor(config: AppConfig, provider: VoiceProviderId): VoiceChoice | null {
  const { gemini, edge, elevenlabs } = config.voice;
  if (provider === "gemini") {
    return { provider, voice: gemini.voice, model: gemini.model, style: gemini.style, emphasis: gemini.emphasis, contextual: gemini.contextual };
  }
  if (provider === "edge") return { provider, name: edge.name, rate: edge.rate, pitch: edge.pitch };
  if (!elevenlabs.voiceId) return null;
  const { voiceId, model, stability, similarity, style, speed, contextual } = elevenlabs;
  return { provider, voiceId, model, stability, similarity, style, speed, contextual };
}

/** Suara default untuk video baru (provider "auto" diselesaikan sama seperti saat video dibuat). */
export function defaultVoiceChoice(config: AppConfig): VoiceChoice {
  const choice = voiceChoiceFor(config, resolveVoiceProvider(config));
  if (!choice) {
    throw new Error("Suara ElevenLabs belum dipilih: isi voice.elevenlabs.voiceId, atau pilih suara lain di tahap Suara.");
  }
  return choice;
}

/** Config turunan yang membacakan dengan pilihan ini (fungsi synthesize* membaca `config.voice`). */
export function configWithVoice(config: AppConfig, choice: VoiceChoice): AppConfig {
  const { voice } = config;
  if (choice.provider === "gemini") {
    const { provider, ...gemini } = choice;
    return { ...config, voice: { ...voice, provider, gemini: { ...voice.gemini, ...gemini } } };
  }
  if (choice.provider === "edge") {
    const { provider, ...edge } = choice;
    return { ...config, voice: { ...voice, provider, edge: { ...voice.edge, ...edge } } };
  }
  const { provider, ...elevenlabs } = choice;
  return { ...config, voice: { ...voice, provider, elevenlabs: { ...voice.elevenlabs, ...elevenlabs } } };
}

/** Identitas suara tanpa gaya bicara, mis. "gemini:voice_o19ba0dwv18b". Slogan tetap dicocokkan dengan kunci ini. */
export function voiceKey(choice: VoiceChoice): string {
  const id = choice.provider === "gemini" ? choice.voice : choice.provider === "edge" ? choice.name : choice.voiceId;
  return `${choice.provider}:${id}`;
}

export function choiceLabel(choice: VoiceChoice): string {
  if (choice.provider === "edge") return `Edge · ${choice.name}`;
  if (choice.provider === "elevenlabs") return `ElevenLabs · ${choice.model} · voice ${choice.voiceId}`;
  return `Gemini · ${choice.model} · ${choice.voice}`;
}

/** Label suara sebuah provider di config (ElevenLabs tanpa voice tetap punya label). */
export function voiceLabel(provider: VoiceProviderId, config: AppConfig): string {
  const choice = voiceChoiceFor(config, provider);
  return choice ? choiceLabel(choice) : `ElevenLabs · ${config.voice.elevenlabs.model} · voice (belum dipilih)`;
}

/**
 * Jadikan pilihan ini suara default di reels.config.json (dipakai autopilot dan video sekali jalan). Provider tetap
 * "auto" kalau auto memang memilih provider ini: saat layanan cloud gagal, narasi jatuh ke Edge dan videonya ditahan
 * untuk review, bukan video tanpa suara.
 */
export function saveDefaultVoice(choice: VoiceChoice, config: AppConfig = loadConfig()): AppConfig {
  const chosen = configWithVoice(config, choice);
  const viaAuto =
    choice.provider !== "edge" && resolveVoiceProvider({ ...chosen, voice: { ...chosen.voice, provider: "auto" } }) === choice.provider;
  const { provider, ...settings } = choice;
  return updateConfigFile((raw) => {
    const voice = { ...(raw.voice as Record<string, unknown> | undefined) };
    voice[provider] = { ...(voice[provider] as Record<string, unknown> | undefined), ...settings };
    voice.provider = viaAuto ? "auto" : provider;
    raw.voice = voice;
  });
}

import type { AppConfig } from "../../core/config";
import type { TimedSpan } from "./narration";

export type VoiceProviderId = "edge" | "elevenlabs" | "gemini";

export type Synthesis = {
  /** Nama file audio yang ditulis ke folder tujuan (mis. "audio.mp3"). */
  file: string;
  /** Timing dari provider; null = provider tidak memberi timing, diselaraskan dengan Whisper. */
  spans: TimedSpan[] | null;
};

/**
 * Pilih provider suara. "auto": ElevenLabs kalau ELEVENLABS_API_KEY ada DAN voice-nya sudah dipilih, lalu Gemini
 * kalau GEMINI_API_KEY ada, selain itu Edge (gratis, tanpa key).
 */
export function resolveVoiceProvider(config: AppConfig): VoiceProviderId {
  const { provider } = config.voice;
  if (provider !== "auto") return provider;
  if (process.env.ELEVENLABS_API_KEY && config.voice.elevenlabs.voiceId) return "elevenlabs";
  if (process.env.GEMINI_API_KEY) return "gemini";
  return "edge";
}

export function voiceLabel(provider: VoiceProviderId, config: AppConfig): string {
  const { edge, elevenlabs, gemini } = config.voice;
  if (provider === "edge") return `Edge · ${edge.name}`;
  if (provider === "elevenlabs") return `ElevenLabs · ${elevenlabs.model} · voice ${elevenlabs.voiceId ?? "(belum dipilih)"}`;
  return `Gemini · ${gemini.model} · ${gemini.voice}`;
}

import fs from "node:fs";
import path from "node:path";
import type { AppConfig } from "../../core/config";
import { ffmpeg } from "../../core/ffmpeg";
import type { TimedSpan } from "./narration";
import type { Synthesis } from "./provider";

type Alignment = {
  characters: string[];
  character_start_times_seconds: number[];
  character_end_times_seconds: number[];
};

type TimestampResponse = { audio_base64?: string; alignment?: Alignment | null };

type ErrorBody = { detail?: string | { status?: string; message?: string } | Array<{ msg?: string }> };

const apiBase = () => (process.env.ELEVENLABS_API_BASE ?? "https://api.elevenlabs.io").replace(/\/+$/, "");

function requireKey(): string {
  const apiKey = process.env.ELEVENLABS_API_KEY;
  if (!apiKey) throw new Error("ELEVENLABS_API_KEY belum diisi di .env.");
  return apiKey;
}

/** Timing per karakter dari ElevenLabs -> span per kata. null bila karakter tidak cocok 1:1 dengan teks yang dikirim. */
export function spansFromAlignment(text: string, alignment: Alignment): TimedSpan[] | null {
  if (alignment.characters.join("") !== text) return null;
  const spans: TimedSpan[] = [];
  let wordStart = -1;
  const flush = (end: number) => {
    if (wordStart < 0) return;
    spans.push({
      charStart: wordStart,
      charEnd: end,
      startMs: Math.round(alignment.character_start_times_seconds[wordStart] * 1000),
      endMs: Math.round(alignment.character_end_times_seconds[end - 1] * 1000),
    });
    wordStart = -1;
  };
  for (let index = 0; index < text.length; index++) {
    if (/\s/.test(text[index])) flush(index);
    else if (wordStart < 0) wordStart = index;
  }
  flush(text.length);
  return spans;
}

function describeError(status: number, body: ErrorBody): string {
  const { detail } = body;
  const code = detail && typeof detail === "object" && !Array.isArray(detail) ? detail.status : undefined;
  const message =
    typeof detail === "string"
      ? detail
      : Array.isArray(detail)
        ? detail.map((item) => item.msg).join("; ")
        : (detail?.message ?? `HTTP ${status}`);
  const hint =
    status === 401
      ? " → cek ELEVENLABS_API_KEY di .env."
      : code === "quota_exceeded"
        ? " → kuota karakter ElevenLabs habis."
        : /free (user|tier|plan)|paid|subscription|upgrade/i.test(message) || status === 402
          ? " → suara dari Voice Library hanya bisa dipakai lewat API dengan paket berbayar ElevenLabs (mulai Starter)."
          : code === "voice_not_found" || status === 404
            ? " → voice tidak ada di akunmu; simpan dulu dari Voice Library ke My Voices, lalu isi voice.elevenlabs.voiceId."
            : "";
  return `ElevenLabs: ${message}${hint}`;
}

/**
 * ElevenLabs "Create speech with timing": audio + timing per karakter untuk seluruh narasi dalam satu request.
 * `voiceId` default = voice di config (dioper eksplisit saat audisi membandingkan beberapa voice).
 */
export async function synthesizeElevenLabs(
  text: string,
  dir: string,
  config: AppConfig,
  voiceId: string | null = config.voice.elevenlabs.voiceId,
): Promise<Synthesis> {
  const apiKey = requireKey();
  if (!voiceId) {
    throw new Error("Suara ElevenLabs belum dipilih: isi voice.elevenlabs.voiceId di reels.config.json (bandingkan dulu: npm run voice).");
  }
  const { model, stability, similarity, style, speed } = config.voice.elevenlabs;
  const url = `${apiBase()}/v1/text-to-speech/${encodeURIComponent(voiceId)}/with-timestamps?output_format=mp3_44100_128`;
  // Eleven v4 hanya punya stability dan similarity: style diabaikan, speed diterapkan sesudahnya (time-stretch).
  const v4 = model.startsWith("eleven_v4");
  const settings = v4 ? { stability, similarity_boost: similarity } : { stability, similarity_boost: similarity, style, speed, use_speaker_boost: true };
  const response = await fetch(url, {
    method: "POST",
    headers: { "xi-api-key": apiKey, "Content-Type": "application/json" },
    body: JSON.stringify({
      text,
      model_id: model,
      // multilingual_v2 mendeteksi bahasa sendiri dan tidak menerima language_code.
      ...(model === "eleven_multilingual_v2" ? {} : { language_code: config.account.language }),
      voice_settings: settings,
    }),
  });
  const body = (await response.json().catch(() => ({}))) as TimestampResponse & ErrorBody;
  if (!response.ok) throw new Error(describeError(response.status, body));
  if (!body.audio_base64) throw new Error("ElevenLabs tidak mengembalikan audio.");
  const raw = "audio.mp3";
  fs.writeFileSync(path.join(dir, raw), Buffer.from(body.audio_base64, "base64"));
  // Audio tag [ … ] tidak diucapkan, jadi timing karakternya tidak cocok dengan kata naskah: diselaraskan Whisper.
  const tagged = /\[[^[\]]*\]/.test(text);
  const spans = body.alignment && !tagged ? spansFromAlignment(text, body.alignment) : null;
  if (!v4 || speed === 1) return { file: raw, spans };
  // atempo mengubah tempo tanpa mengubah nada.
  const file = "tempo.wav";
  await ffmpeg(["-y", "-i", path.join(dir, raw), "-filter:a", `atempo=${speed}`, "-c:a", "pcm_s16le", path.join(dir, file)]);
  return {
    file,
    spans: spans?.map((span) => ({ ...span, startMs: Math.round(span.startMs / speed), endMs: Math.round(span.endMs / speed) })) ?? null,
  };
}

export type ElevenLabsVoice = {
  id: string;
  name: string;
  category: string;
  language: string;
  description: string;
  /** Contoh suara singkat dari ElevenLabs (gratis diputar, tidak memakai kredit). */
  previewUrl: string | null;
};

/**
 * Voice di "My Voices" akun ini: yang disimpan dari Voice Library (tombol +) atau dibuat sendiri. Voice bawaan
 * lama (premade) tidak ikut karena dihapus ElevenLabs 31 Desember 2026.
 */
export async function listElevenLabsVoices(): Promise<ElevenLabsVoice[]> {
  const apiKey = requireKey();
  const url = new URL(`${apiBase()}/v2/voices`);
  url.searchParams.set("voice_type", "non-default");
  url.searchParams.set("page_size", "100");
  url.searchParams.set("include_total_count", "false");
  // Daftar ini dibuka dashboard (tahap Suara): jangan sampai halaman menunggu selamanya kalau jaringan macet.
  const response = await fetch(url, { headers: { "xi-api-key": apiKey }, signal: AbortSignal.timeout(15_000) });
  const body = (await response.json().catch(() => ({}))) as ErrorBody & {
    voices?: Array<{
      voice_id: string;
      name?: string;
      category?: string;
      labels?: Record<string, string>;
      description?: string | null;
      preview_url?: string | null;
    }>;
  };
  if (!response.ok) throw new Error(describeError(response.status, body));
  return (body.voices ?? []).map((voice) => ({
    id: voice.voice_id,
    name: voice.name ?? voice.voice_id,
    category: voice.category ?? "",
    language: voice.labels?.language ?? "",
    description: [voice.labels?.gender, voice.labels?.age, voice.labels?.accent, voice.labels?.descriptive ?? voice.labels?.description]
      .filter(Boolean)
      .join(", "),
    previewUrl: voice.preview_url ?? null,
  }));
}

export type SimilarVoice = {
  id: string;
  name: string;
  description: string;
  previewUrl: string | null;
  /** Voice yang pemiliknya mengizinkan pengguna paket gratis (lewat API tetap butuh paket berbayar). */
  freeUsersAllowed: boolean;
};

/**
 * Cari suara di Voice Library yang paling mirip dengan potongan audio. Kalau audio itu dibuat dengan suara dari
 * Voice Library, suara aslinya ikut muncul; selain itu hasilnya suara yang paling mirip.
 */
export async function findSimilarElevenLabsVoices(audioFile: string, topK: number): Promise<SimilarVoice[]> {
  const form = new FormData();
  form.append("audio_file", new Blob([fs.readFileSync(audioFile)]), path.basename(audioFile));
  form.append("top_k", String(topK));
  const response = await fetch(`${apiBase()}/v1/similar-voices`, {
    method: "POST",
    headers: { "xi-api-key": requireKey() },
    body: form,
  });
  const body = (await response.json().catch(() => ({}))) as ErrorBody & {
    voices?: Array<{
      voice_id: string;
      name?: string;
      gender?: string;
      age?: string;
      accent?: string;
      descriptive?: string;
      language?: string | null;
      preview_url?: string | null;
      free_users_allowed?: boolean;
    }>;
  };
  if (!response.ok) throw new Error(describeError(response.status, body));
  return (body.voices ?? []).map((voice) => ({
    id: voice.voice_id,
    name: voice.name ?? voice.voice_id,
    description: [voice.gender, voice.age, voice.accent, voice.descriptive, voice.language].filter(Boolean).join(", "),
    previewUrl: voice.preview_url ?? null,
    freeUsersAllowed: voice.free_users_allowed ?? false,
  }));
}

import fs from "node:fs";
import path from "node:path";
import type { AppConfig } from "../../core/config";
import type { Synthesis } from "./provider";

type ApiError = { error?: { code?: number; message?: string; status?: string } };

type InteractionResponse = ApiError & {
  steps?: Array<{ type?: string; content?: Array<{ type?: string; data?: string }> }>;
};

type VoicesResponse = ApiError & {
  voices?: Array<{
    id: string;
    display_name?: string;
    language_code?: string;
    accent?: string;
    gender?: string;
    pitch?: string;
    description?: string;
  }>;
};

type CreateVoiceResponse = ApiError & {
  id?: string;
  display_name?: string;
  sample_audio?: { mime_type?: string; data?: string };
};

const apiBase = () => (process.env.GEMINI_API_BASE ?? "https://generativelanguage.googleapis.com").replace(/\/+$/, "");

function requireKey(): string {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("GEMINI_API_KEY belum diisi di .env.");
  return apiKey;
}

/** Error dari gateway Google (mis. key salah) dibungkus array `[{ error }]`; respons normal berupa objek. */
async function readBody<T extends ApiError>(response: Response): Promise<T> {
  const raw: unknown = await response.json().catch(() => ({}));
  return (Array.isArray(raw) ? (raw[0] ?? {}) : raw) as T;
}

function describeError(status: number, body: ApiError): string {
  const message = body.error?.message ?? `HTTP ${status}`;
  const hint =
    status === 400 && /api key/i.test(message)
      ? " → cek GEMINI_API_KEY di .env."
      : status === 401 || status === 403
        ? " → cek GEMINI_API_KEY di .env (buat di https://aistudio.google.com/apikey)."
        : status === 429
          ? " → kuota/rate limit Gemini tercapai; coba lagi nanti."
          : status === 404
            ? " → model/voice tidak ditemukan; cek voice.gemini.model dan voice.gemini.voice."
            : "";
  return `Gemini TTS: ${message}${hint}`;
}

/**
 * Gemini TTS (Interactions API): seluruh narasi dalam satu request, gaya bicara diarahkan lewat `speech_metadata.style`.
 * Output WAV 24 kHz mono. Gemini tidak memberi timing kata, jadi `spans` null (diselaraskan dengan Whisper).
 */
export async function synthesizeGemini(text: string, dir: string, config: AppConfig): Promise<Synthesis> {
  const { voice, model, style } = config.voice.gemini;
  const response = await fetch(`${apiBase()}/v1beta/interactions`, {
    method: "POST",
    headers: { "x-goog-api-key": requireKey(), "Content-Type": "application/json" },
    body: JSON.stringify({
      model,
      input: [
        {
          type: "user_input",
          content: [{ type: "text", text, annotations: style ? [{ type: "speech_metadata", style }] : [] }],
        },
      ],
      response_format: { type: "audio" },
      generation_config: { speech_config: [{ voice }] },
    }),
  });
  const body = await readBody<InteractionResponse>(response);
  if (!response.ok || body.error) throw new Error(describeError(response.status, body));
  const audio = (body.steps ?? [])
    .filter((step) => step.type === "model_output")
    .flatMap((step) => step.content ?? [])
    .filter((part) => part.type === "audio" && part.data)
    .at(-1);
  if (!audio?.data) throw new Error("Gemini TTS tidak mengembalikan audio.");
  const file = "audio.wav";
  fs.writeFileSync(path.join(dir, file), Buffer.from(audio.data, "base64"));
  return { file, spans: null };
}

export type GeminiVoice = { id: string; name: string; language: string; description: string };

/** Voice dari Extended Voice Library Gemini untuk satu bahasa (mis. "id-ID"): suara regional asli bahasa itu. */
export async function listGeminiVoices(languageCode: string): Promise<GeminiVoice[]> {
  const url = new URL(`${apiBase()}/v1beta/voices`);
  url.searchParams.set("language_code", languageCode);
  url.searchParams.set("page_size", "100");
  // Daftar ini dibuka dashboard (tahap Suara): jangan sampai halaman menunggu selamanya kalau jaringan macet.
  const response = await fetch(url, { headers: { "x-goog-api-key": requireKey() }, signal: AbortSignal.timeout(15_000) });
  const body = await readBody<VoicesResponse>(response);
  if (!response.ok || body.error) throw new Error(describeError(response.status, body));
  return (body.voices ?? []).map((voice) => ({
    id: voice.id,
    name: voice.display_name ?? voice.id,
    language: voice.language_code ?? "",
    description: [voice.gender, voice.pitch ? `pitch ${voice.pitch}` : "", voice.accent, voice.description]
      .filter(Boolean)
      .join(", "),
  }));
}

export type DesignedVoice = { id: string; name: string; /** Contoh suara WAV dari Gemini. */ sample: Buffer | null };

export type VoiceDesignRequest = {
  name: string;
  /** 1–2 kalimat tentang umur, warna suara, logat, dan cara bicara (atau perubahan relatif bila `baseVoice` diisi). */
  description: string;
  /** Remix dari voice yang sudah ada (nama prebuilt, ID library, atau voice_...); kosong = desain dari nol. */
  baseVoice?: string;
  gender?: "male" | "female";
  languageCode: string;
  model: string;
};

/**
 * Voice Design Gemini: buat suara baru dari deskripsi (atau remix suara yang ada), disimpan di project sebagai
 * `voice_...` dan langsung bisa dipakai di `voice.gemini.voice`. Bukan kloning: tidak memakai rekaman orang lain.
 */
export async function designGeminiVoice(request: VoiceDesignRequest): Promise<DesignedVoice> {
  const response = await fetch(`${apiBase()}/v1beta/voices`, {
    method: "POST",
    headers: { "x-goog-api-key": requireKey(), "Content-Type": "application/json" },
    body: JSON.stringify({
      store: true,
      voice: {
        model: request.model,
        type: "prompted",
        display_name: request.name,
        language_code: request.languageCode,
        ...(request.gender ? { gender: request.gender } : {}),
        prompted: { input: request.description, ...(request.baseVoice ? { base_voice: request.baseVoice } : {}) },
      },
    }),
  });
  const body = await readBody<CreateVoiceResponse>(response);
  if (!response.ok || body.error || !body.id) throw new Error(describeError(response.status, body));
  return {
    id: body.id,
    name: body.display_name ?? request.name,
    sample: body.sample_audio?.data ? Buffer.from(body.sample_audio.data, "base64") : null,
  };
}

/** REST Gemini API (Google AI Studio): dipakai TTS narasi dan pembacaan video referensi. */

export type GeminiApiError = { error?: { code?: number; message?: string; status?: string } };

export const geminiApiBase = () => (process.env.GEMINI_API_BASE ?? "https://generativelanguage.googleapis.com").replace(/\/+$/, "");

export function geminiKey(): string {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("GEMINI_API_KEY belum diisi di .env.");
  return apiKey;
}

/** Error dari gateway Google (mis. key salah) dibungkus array `[{ error }]`; respons normal berupa objek. */
export async function readGeminiBody<T extends GeminiApiError>(response: Response): Promise<T> {
  const raw: unknown = await response.json().catch(() => ({}));
  return (Array.isArray(raw) ? (raw[0] ?? {}) : raw) as T;
}

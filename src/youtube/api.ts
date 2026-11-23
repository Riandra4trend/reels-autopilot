const DEFAULT_API_HOST = "https://www.googleapis.com";
const DEFAULT_OAUTH_HOST = "https://oauth2.googleapis.com";
const DEFAULT_ACCOUNTS_HOST = "https://accounts.google.com";

export const RECONNECT_HINT = "Hubungkan ulang YouTube di dashboard (Akun → YouTube).";

export const MISSING_CLIENT_MESSAGE =
  "YOUTUBE_CLIENT_ID dan YOUTUBE_CLIENT_SECRET belum diisi. Buat OAuth client tipe \"Desktop app\" di Google Cloud " +
  "Console, lalu isi Client ID + Secret di dashboard (Akun → YouTube).";

export type YouTubeEnv = {
  apiHost: string;
  oauthHost: string;
  accountsHost: string;
  clientId: string | null;
  clientSecret: string | null;
};

const envValue = (key: string) => {
  const value = process.env[key]?.trim();
  return value ? value : null;
};

const host = (key: string, fallback: string) => (envValue(key) ?? fallback).replace(/\/+$/, "");

/** Dibaca setiap kali dipanggil supaya .env yang dimuat/diubah belakangan (dan override test) tetap terpakai. */
export function youtubeEnv(): YouTubeEnv {
  return {
    apiHost: host("YOUTUBE_API_HOST", DEFAULT_API_HOST),
    oauthHost: host("GOOGLE_OAUTH_HOST", DEFAULT_OAUTH_HOST),
    accountsHost: host("GOOGLE_ACCOUNTS_HOST", DEFAULT_ACCOUNTS_HOST),
    clientId: envValue("YOUTUBE_CLIENT_ID"),
    clientSecret: envValue("YOUTUBE_CLIENT_SECRET"),
  };
}

/** true kalau YOUTUBE_CLIENT_ID dan YOUTUBE_CLIENT_SECRET sama-sama terisi. */
export function hasYouTubeClient(): boolean {
  const env = youtubeEnv();
  return env.clientId !== null && env.clientSecret !== null;
}

export function requireYouTubeClient(): { clientId: string; clientSecret: string } {
  const { clientId, clientSecret } = youtubeEnv();
  if (!clientId || !clientSecret) throw new Error(MISSING_CLIENT_MESSAGE);
  return { clientId, clientSecret };
}

const QUOTA_HINT =
  "Kuota upload YouTube habis: maksimal 100 upload (videos.insert) per project Google Cloud per hari. Coba lagi besok.";

function hintFor(status: number, reason: string | null): string | null {
  switch (reason) {
    case "quotaExceeded":
    case "uploadLimitExceeded":
    case "rateLimitExceeded":
    case "dailyLimitExceeded":
      return QUOTA_HINT;
    case "insufficientPermissions":
    case "forbidden":
      return `Izin akses YouTube kurang. Saat menghubungkan, centang semua izin (upload video + lihat channel). ${RECONNECT_HINT}`;
    case "accessNotConfigured":
    case "SERVICE_DISABLED":
      return "YouTube Data API v3 belum di-enable. Buka Google Cloud Console → APIs & Services → Library → enable \"YouTube Data API v3\".";
    case "youtubeSignupRequired":
      return "Akun Google ini belum punya channel YouTube. Buat channel dulu di youtube.com, lalu hubungkan ulang.";
    case "invalidTitle":
      return "Judul tidak valid: wajib diisi, maksimal 100 karakter, tanpa tanda < atau >.";
    case "invalidDescription":
      return "Deskripsi tidak valid: maksimal 5000 byte, tanpa tanda < atau >.";
    case "invalidTags":
      return "Tag tidak valid: total panjang semua tag maksimal 500 karakter.";
  }
  if (status === 401) return `Akses YouTube kedaluwarsa atau dicabut. ${RECONNECT_HINT}`;
  return null;
}

export class YouTubeApiError extends Error {
  readonly status: number;
  readonly reason: string | null;
  readonly hint: string | null;

  constructor(input: { status: number; reason: string | null; detail: string; hint?: string | null; label?: string }) {
    const hint = input.hint === undefined ? hintFor(input.status, input.reason) : input.hint;
    const codes = [`HTTP ${input.status}`, input.reason].filter(Boolean).join(", ");
    super(`${input.label ?? "YouTube API error"} (${codes}): ${input.detail}${hint ? `\n→ ${hint}` : ""}`);
    this.name = "YouTubeApiError";
    this.status = input.status;
    this.reason = input.reason;
    this.hint = hint;
  }
}

type GoogleErrorBody = {
  error?: {
    code?: number;
    message?: string;
    status?: string;
    errors?: { reason?: string; message?: string }[];
    details?: { reason?: string }[];
  };
};

/** YouTubeApiError dari respons gagal Google `{ error: { code, message, errors: [{ reason }] } }` (atau teks biasa). */
export async function errorFromResponse(res: Response): Promise<YouTubeApiError> {
  const text = await res.text().catch(() => "");
  let body: GoogleErrorBody = {};
  try {
    body = text ? (JSON.parse(text) as GoogleErrorBody) : {};
  } catch {
    // Bukan JSON (mis. halaman error proxy); pakai potongan teksnya.
  }
  const error = body && typeof body === "object" && typeof body.error === "object" ? body.error : undefined;
  const reason =
    error?.errors?.find((entry) => entry.reason)?.reason ?? error?.details?.find((entry) => entry.reason)?.reason ?? null;
  const detail = error?.message ?? error?.errors?.[0]?.message ?? (text.trim().slice(0, 200) || res.statusText || "tanpa pesan");
  return new YouTubeApiError({ status: res.status, reason, detail });
}

/** fetch dengan pesan Indonesia kalau server tidak bisa dihubungi sama sekali. */
export async function googleFetch(url: string | URL, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (err) {
    const cause = (err as Error & { cause?: Error }).cause?.message;
    throw new Error(`Gagal menghubungi ${new URL(url).host}: ${(err as Error).message}${cause ? ` (${cause})` : ""}`);
  }
}

/** GET ke YouTube Data API (`/youtube/v3/...`). */
export async function youtubeGet<T>(path: string, params: Record<string, string>, accessToken: string): Promise<T> {
  const url = new URL(`${youtubeEnv().apiHost}/youtube/v3${path}`);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  const res = await googleFetch(url, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!res.ok) throw await errorFromResponse(res);
  const text = await res.text();
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(`Respons YouTube API bukan JSON (HTTP ${res.status}): ${text.slice(0, 200)}`);
  }
}

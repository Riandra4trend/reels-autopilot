const DEFAULT_API_HOST = "https://open.tiktokapis.com";
const DEFAULT_AUTH_HOST = "https://www.tiktok.com";

const RECONNECT_HINT = "Hubungkan ulang TikTok di dashboard (Akun → TikTok).";

export type TikTokEnv = {
  apiHost: string;
  authHost: string;
  clientKey: string | null;
  clientSecret: string | null;
};

const envValue = (key: string) => {
  const value = process.env[key]?.trim();
  return value ? value : null;
};

/** Dibaca setiap kali dipanggil supaya .env yang dimuat belakangan (dan override test) tetap terpakai. */
export function tiktokEnv(): TikTokEnv {
  return {
    apiHost: (envValue("TIKTOK_API_HOST") ?? DEFAULT_API_HOST).replace(/\/+$/, ""),
    authHost: (envValue("TIKTOK_AUTH_HOST") ?? DEFAULT_AUTH_HOST).replace(/\/+$/, ""),
    clientKey: envValue("TIKTOK_CLIENT_KEY"),
    clientSecret: envValue("TIKTOK_CLIENT_SECRET"),
  };
}

function hintFor(code: string | null, httpStatus: number): string | null {
  switch (code) {
    case "spam_risk_too_many_pending_share":
      return "Maksimal 5 draft menunggu di inbox TikTok per 24 jam. Selesaikan (posting) atau hapus draft di aplikasi TikTok dulu, lalu coba lagi.";
    case "spam_risk_user_banned_from_posting":
      return "Akun TikTok ini sedang diblokir dari posting oleh TikTok. Cek notifikasi/pusat keamanan di aplikasi TikTok.";
    case "access_token_invalid":
      return `Token TikTok tidak valid atau sudah kedaluwarsa. ${RECONNECT_HINT}`;
    case "scope_not_authorized":
      return "Izin video.upload belum diberikan. Aktifkan produk Content Posting API + scope video.upload di aplikasi TikTok (developers.tiktok.com), lalu hubungkan ulang TikTok di dashboard (Akun → TikTok).";
    case "rate_limit_exceeded":
      return "Kena batas rate limit TikTok (6 permintaan upload per menit per token). Tunggu sebentar lalu coba lagi.";
    case "invalid_param":
      return "Parameter ditolak TikTok. Cek ukuran/format video (MP4 H.264, maks 4 GB) lalu coba lagi.";
    case "invalid_grant":
      return `Izin TikTok sudah kedaluwarsa atau dicabut. ${RECONNECT_HINT}`;
    case "invalid_client":
      return "Client key/secret TikTok salah. Cek TIKTOK_CLIENT_KEY dan TIKTOK_CLIENT_SECRET di dashboard (Akun → TikTok).";
    default:
      return httpStatus === 401 ? `Token TikTok ditolak. ${RECONNECT_HINT}` : null;
  }
}

export class TikTokApiError extends Error {
  readonly httpStatus: number;
  readonly code: string | null;
  readonly logId: string | null;
  readonly hint: string | null;

  constructor(input: { httpStatus: number; code?: string | null; message?: string | null; logId?: string | null }) {
    const code = input.code || null;
    const hint = hintFor(code, input.httpStatus);
    const detail = input.message || `HTTP ${input.httpStatus}`;
    super(`TikTok API error${code ? ` (${code})` : ""}: ${detail}${hint ? `\n→ ${hint}` : ""}`);
    this.name = "TikTokApiError";
    this.httpStatus = input.httpStatus;
    this.code = code;
    this.logId = input.logId || null;
    this.hint = hint;
  }
}

async function send(url: URL, init: RequestInit): Promise<{ res: Response; json: Record<string, unknown> }> {
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch (err) {
    throw new Error(`Gagal menghubungi TikTok (${url.host}): ${(err as Error).message}`);
  }
  const text = await res.text();
  if (!text) return { res, json: {} };
  try {
    // ID post TikTok berupa int64; angka di luar batas aman JS diambil dari teks aslinya supaya tidak terbulatkan.
    const json: unknown = JSON.parse(text, (_key, value: unknown, context?: { source?: string }) =>
      typeof value === "number" && !Number.isSafeInteger(value) && context?.source && /^-?\d+$/.test(context.source)
        ? context.source
        : value,
    );
    return { res, json: json && typeof json === "object" ? (json as Record<string, unknown>) : {} };
  } catch {
    throw new TikTokApiError({ httpStatus: res.status, message: `respons bukan JSON: ${text.slice(0, 200)}` });
  }
}

/**
 * Endpoint OAuth (`/v2/oauth/token/`, `/v2/oauth/revoke/`): body form-urlencoded, error berbentuk
 * `{ error, error_description, log_id }` (kadang dengan HTTP 200).
 */
export async function tiktokOAuthRequest<T>(path: string, form: Record<string, string>): Promise<T> {
  const url = new URL(`${tiktokEnv().apiHost}${path}`);
  const { res, json } = await send(url, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", "Cache-Control": "no-cache" },
    body: new URLSearchParams(form).toString(),
  });
  const error = typeof json.error === "string" ? json.error : null;
  if (error || !res.ok) {
    throw new TikTokApiError({
      httpStatus: res.status,
      code: error,
      message: typeof json.error_description === "string" ? json.error_description : null,
      logId: typeof json.log_id === "string" ? json.log_id : null,
    });
  }
  return json as T;
}

type ContentEnvelope = { data?: unknown; error?: { code?: string; message?: string; log_id?: string } };

/** Content API: envelope `{ data, error: { code, message, log_id } }`, sukses hanya kalau `error.code === "ok"`. */
export async function tiktokContentRequest<T>(input: {
  method: "GET" | "POST";
  path: string;
  token: string;
  body?: unknown;
}): Promise<T> {
  const url = new URL(`${tiktokEnv().apiHost}${input.path}`);
  const headers: Record<string, string> = { Authorization: `Bearer ${input.token}` };
  if (input.body !== undefined) headers["Content-Type"] = "application/json; charset=UTF-8";
  const { res, json } = await send(url, {
    method: input.method,
    headers,
    body: input.body !== undefined ? JSON.stringify(input.body) : undefined,
  });
  const envelope = json as ContentEnvelope;
  const code = envelope.error?.code ?? null;
  if (code !== "ok" || !res.ok) {
    throw new TikTokApiError({
      httpStatus: res.status,
      code: code === "ok" ? null : code,
      message: envelope.error?.message,
      logId: envelope.error?.log_id,
    });
  }
  return (envelope.data ?? {}) as T;
}

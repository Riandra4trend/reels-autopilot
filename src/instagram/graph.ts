export const DEFAULT_GRAPH_VERSION = "v27.0";
const DEFAULT_GRAPH_HOST = "https://graph.facebook.com";
const DEFAULT_RUPLOAD_HOST = "https://rupload.facebook.com";

export const REQUIRED_SCOPES = [
  "instagram_basic",
  "instagram_content_publish",
  "pages_show_list",
  "pages_read_engagement",
  "business_management",
] as const;

const SETUP_HINT = "Jalankan `npm run ig:setup` lagi untuk membuat token baru.";

export type GraphEnv = {
  version: string;
  graphHost: string;
  ruploadHost: string | null;
  appId: string | null;
  appSecret: string | null;
};

const envValue = (key: string) => {
  const value = process.env[key]?.trim();
  return value ? value : null;
};

/** Dibaca setiap kali dipanggil supaya .env yang dimuat belakangan tetap terpakai. */
export function graphEnv(): GraphEnv {
  const rupload = envValue("META_RUPLOAD_HOST");
  return {
    version: envValue("META_GRAPH_VERSION") ?? DEFAULT_GRAPH_VERSION,
    graphHost: (envValue("META_GRAPH_HOST") ?? DEFAULT_GRAPH_HOST).replace(/\/+$/, ""),
    ruploadHost: rupload ? rupload.replace(/\/+$/, "") : null,
    appId: envValue("META_APP_ID"),
    appSecret: envValue("META_APP_SECRET"),
  };
}

/** Pakai uri dari Meta; kalau META_RUPLOAD_HOST di-set, ganti origin-nya (untuk test). */
export function resolveUploadUri(containerId: string, returnedUri: string | undefined): string {
  const env = graphEnv();
  const uri = returnedUri ?? `${DEFAULT_RUPLOAD_HOST}/ig-api-upload/${env.version}/${containerId}`;
  if (!env.ruploadHost) return uri;
  const parsed = new URL(uri);
  return `${env.ruploadHost}${parsed.pathname}${parsed.search}`;
}

export function maskToken(token: string | null | undefined): string {
  if (!token) return "(kosong)";
  if (token.length <= 12) return "****";
  return `${token.slice(0, 6)}…${token.slice(-4)}`;
}

type GraphErrorBody = {
  message?: string;
  type?: string;
  code?: number;
  error_subcode?: number;
  error_user_msg?: string;
  fbtrace_id?: string;
};

function hintFor(code: number | null, subcode: number | null): string | null {
  if (code === 190) return `Token Instagram tidak valid atau sudah kedaluwarsa. ${SETUP_HINT}`;
  if (code === 10 || (code !== null && code >= 200 && code <= 299)) {
    return `Izin token kurang. Pastikan token punya izin ${REQUIRED_SCOPES.join(", ")}. ${SETUP_HINT}`;
  }
  if (code === 4 || code === 17 || code === 32 || code === 613) {
    return "Kena batas rate limit Meta. Tunggu beberapa menit (atau jam) lalu coba lagi.";
  }
  if (code === 9007 || subcode === 2207027) return "Media belum siap dipublikasikan. Tunggu sebentar lalu coba lagi.";
  if (code === 100 && subcode === 33) return "Akun/objek tidak ditemukan atau token tidak punya akses. Cek IG user ID / jalankan setup lagi.";
  return null;
}

export class GraphApiError extends Error {
  readonly code: number | null;
  readonly subcode: number | null;
  readonly type: string | null;
  readonly fbtraceId: string | null;
  readonly hint: string | null;
  readonly httpStatus: number;

  constructor(body: GraphErrorBody, httpStatus: number) {
    const code = typeof body.code === "number" ? body.code : null;
    const subcode = typeof body.error_subcode === "number" ? body.error_subcode : null;
    const hint = hintFor(code, subcode);
    const detail = body.error_user_msg ?? body.message ?? `HTTP ${httpStatus}`;
    const codes = [code !== null ? `code ${code}` : null, subcode !== null ? `subcode ${subcode}` : null]
      .filter(Boolean)
      .join(", ");
    super(`Instagram/Graph API error${codes ? ` (${codes})` : ""}: ${detail}${hint ? `\n→ ${hint}` : ""}`);
    this.name = "GraphApiError";
    this.code = code;
    this.subcode = subcode;
    this.type = body.type ?? null;
    this.fbtraceId = body.fbtrace_id ?? null;
    this.hint = hint;
    this.httpStatus = httpStatus;
  }
}

type Params = Record<string, string | number | boolean | undefined>;

export type GraphRequest = {
  method?: "GET" | "POST";
  /** Path relatif ("/me/accounts") atau URL absolut (paging.next). */
  path: string;
  params?: Params;
  token?: string;
};

function toSearch(params: Params | undefined): URLSearchParams {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params ?? {})) {
    if (value !== undefined) search.set(key, String(value));
  }
  return search;
}

async function parseJson(res: Response): Promise<unknown> {
  const text = await res.text();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`Respons Graph API bukan JSON (HTTP ${res.status}): ${text.slice(0, 200)}`);
  }
}

export async function graphRequest<T>(req: GraphRequest): Promise<T> {
  const env = graphEnv();
  const method = req.method ?? "GET";
  const absolute = /^https?:\/\//i.test(req.path);
  const url = new URL(absolute ? req.path : `${env.graphHost}/${env.version}${req.path}`);
  if (absolute) {
    // paging.next selalu diarahkan ke host Graph aktif (berguna untuk override test).
    const host = new URL(env.graphHost);
    url.protocol = host.protocol;
    url.host = host.host;
  }
  const search = toSearch(req.params);
  const headers: Record<string, string> = {};
  if (req.token) headers.Authorization = `Bearer ${req.token}`;
  let body: string | undefined;
  if (method === "GET") {
    for (const [key, value] of search) url.searchParams.set(key, value);
  } else {
    headers["Content-Type"] = "application/x-www-form-urlencoded";
    body = search.toString();
  }

  let res: Response;
  try {
    res = await fetch(url, { method, headers, body });
  } catch (err) {
    throw new Error(`Gagal menghubungi Graph API (${url.host}): ${(err as Error).message}`);
  }
  const json = (await parseJson(res)) as { error?: GraphErrorBody };
  if (json && typeof json === "object" && json.error) throw new GraphApiError(json.error, res.status);
  if (!res.ok) throw new GraphApiError({ message: `HTTP ${res.status}` }, res.status);
  return json as T;
}

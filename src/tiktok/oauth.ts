import { log } from "../core/log";
import { type OAuthRequest, challengeHex, createState, createVerifier } from "../core/oauth";
import { TikTokApiError, tiktokContentRequest, tiktokEnv, tiktokOAuthRequest } from "./api";
import { type TikTokAuth, deleteTikTokAuth, readTikTokAuth, requireTikTokAuth, writeTikTokAuth } from "./auth";

export const TIKTOK_SCOPES = ["user.info.basic", "user.info.profile", "video.upload"];

/** Refresh access token kalau sisa umurnya kurang dari ini. */
const REFRESH_MARGIN_MS = 5 * 60_000;

const RECONNECT = "Hubungkan ulang TikTok di dashboard (Akun → TikTok).";

type TokenResponse = {
  access_token?: string;
  expires_in?: number;
  open_id?: string;
  refresh_token?: string;
  refresh_expires_in?: number;
  scope?: string;
};

export type TikTokUser = { openId: string; displayName: string; username: string | null };

export function hasTikTokClient(): boolean {
  const env = tiktokEnv();
  return env.clientKey !== null && env.clientSecret !== null;
}

function requireClient(): { clientKey: string; clientSecret: string } {
  const { clientKey, clientSecret } = tiktokEnv();
  if (!clientKey || !clientSecret) {
    throw new Error(
      "TIKTOK_CLIENT_KEY / TIKTOK_CLIENT_SECRET belum diisi. Isi client key + secret aplikasi TikTok di dashboard (Akun → TikTok).",
    );
  }
  return { clientKey, clientSecret };
}

/** Login Kit for Desktop: code_challenge = HEX(SHA256(verifier)), scope dipisah koma. */
export function startTikTokAuth(redirectUri: string): OAuthRequest {
  const { clientKey } = requireClient();
  const state = createState();
  const verifier = createVerifier();
  const url = new URL(`${tiktokEnv().authHost}/v2/auth/authorize/`);
  url.searchParams.set("client_key", clientKey);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", TIKTOK_SCOPES.join(","));
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("state", state);
  url.searchParams.set("code_challenge", challengeHex(verifier));
  url.searchParams.set("code_challenge_method", "S256");
  return { url: url.toString(), state, verifier };
}

/** Ubah respons token jadi field auth; dipakai saat tukar code dan saat refresh. */
function tokenFields(res: TokenResponse, now: number) {
  if (!res.access_token || !res.refresh_token || typeof res.expires_in !== "number") {
    throw new Error("TikTok tidak mengembalikan access/refresh token yang lengkap.");
  }
  return {
    accessToken: res.access_token,
    accessTokenExpiresAt: new Date(now + res.expires_in * 1000).toISOString(),
    refreshToken: res.refresh_token,
    refreshTokenExpiresAt: new Date(now + (res.refresh_expires_in ?? 180 * 24 * 3600) * 1000).toISOString(),
  };
}

const parseScopes = (scope: string | undefined): string[] =>
  (scope ?? "")
    .split(/[\s,]+/)
    .map((item) => item.trim())
    .filter(Boolean);

export async function fetchTikTokUser(accessToken: string): Promise<TikTokUser> {
  const data = await tiktokContentRequest<{ user?: { open_id?: string; display_name?: string; username?: string } }>({
    method: "GET",
    path: "/v2/user/info/?fields=open_id,display_name,username",
    token: accessToken,
  });
  const user = data.user ?? {};
  if (!user.open_id) throw new Error("TikTok tidak mengembalikan open_id akun.");
  return { openId: user.open_id, displayName: user.display_name ?? "", username: user.username || null };
}

export async function finishTikTokAuth(input: { code: string; verifier: string; redirectUri: string }): Promise<TikTokAuth> {
  const { clientKey, clientSecret } = requireClient();
  const now = Date.now();
  const res = await tiktokOAuthRequest<TokenResponse>("/v2/oauth/token/", {
    client_key: clientKey,
    client_secret: clientSecret,
    code: input.code,
    grant_type: "authorization_code",
    redirect_uri: input.redirectUri,
    code_verifier: input.verifier,
  });
  const tokens = tokenFields(res, now);
  const user = await fetchTikTokUser(tokens.accessToken);
  const auth: TikTokAuth = {
    openId: user.openId,
    displayName: user.displayName,
    username: user.username,
    ...tokens,
    scopes: parseScopes(res.scope),
    savedAt: new Date().toISOString(),
  };
  writeTikTokAuth(auth);
  return auth;
}

const EXPIRED_MESSAGE = `Izin TikTok sudah kedaluwarsa atau dicabut. ${RECONNECT}`;

async function refreshTokens(auth: TikTokAuth): Promise<TikTokAuth> {
  if (Date.parse(auth.refreshTokenExpiresAt) <= Date.now()) throw new Error(EXPIRED_MESSAGE);
  const { clientKey, clientSecret } = requireClient();
  const now = Date.now();
  let res: TokenResponse;
  try {
    res = await tiktokOAuthRequest<TokenResponse>("/v2/oauth/token/", {
      client_key: clientKey,
      client_secret: clientSecret,
      grant_type: "refresh_token",
      refresh_token: auth.refreshToken,
    });
  } catch (err) {
    if (err instanceof TikTokApiError && err.code === "invalid_grant") throw new Error(EXPIRED_MESSAGE);
    throw err;
  }
  const scopes = parseScopes(res.scope);
  const next: TikTokAuth = {
    ...auth,
    ...tokenFields(res, now),
    scopes: scopes.length ? scopes : auth.scopes,
    savedAt: new Date().toISOString(),
  };
  // Rotasi: refresh token lama sudah tidak berlaku, simpan yang baru sekarang juga.
  writeTikTokAuth(next);
  return next;
}

let refreshing: Promise<TikTokAuth> | null = null;

/** Access token yang masih berlaku (refresh otomatis); satu refresh sekaligus supaya rotasi tidak bentrok. */
export async function getTikTokAccessToken(): Promise<string> {
  const auth = requireTikTokAuth();
  if (Date.parse(auth.accessTokenExpiresAt) - Date.now() > REFRESH_MARGIN_MS) return auth.accessToken;
  refreshing ??= refreshTokens(auth).finally(() => {
    refreshing = null;
  });
  return (await refreshing).accessToken;
}

/** Cabut token di TikTok (best effort), lalu hapus file auth apa pun hasilnya. */
export async function disconnectTikTok(): Promise<void> {
  let auth: TikTokAuth | null = null;
  try {
    auth = readTikTokAuth();
  } catch {
    // File rusak: tetap dihapus di bawah.
  }
  const { clientKey, clientSecret } = tiktokEnv();
  if (auth && clientKey && clientSecret) {
    try {
      await tiktokOAuthRequest("/v2/oauth/revoke/", {
        client_key: clientKey,
        client_secret: clientSecret,
        token: auth.accessToken,
      });
    } catch (err) {
      log.warn(`Token TikTok gagal dicabut (file tetap dihapus): ${(err as Error).message}`);
    }
  }
  deleteTikTokAuth();
}

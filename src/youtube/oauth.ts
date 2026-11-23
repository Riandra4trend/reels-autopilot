import fs from "node:fs";
import { z } from "zod";
import { log } from "../core/log";
import { type OAuthRequest, challengeBase64Url, createState, createVerifier } from "../core/oauth";
import { RECONNECT_HINT, YouTubeApiError, googleFetch, requireYouTubeClient, youtubeEnv, youtubeGet } from "./api";
import { type YouTubeAuth, readYouTubeAuth, requireYouTubeAuth, writeYouTubeAuth, youtubeAuthFilePath } from "./auth";

export const YOUTUBE_UPLOAD_SCOPE = "https://www.googleapis.com/auth/youtube.upload";

export const YOUTUBE_SCOPES: string[] = [YOUTUBE_UPLOAD_SCOPE, "https://www.googleapis.com/auth/youtube.readonly"];

/** Access token diperbarui kalau sisa umurnya kurang dari ini. */
const REFRESH_MARGIN_MS = 60_000;

const TokenResponseSchema = z.object({
  access_token: z.string().min(1),
  expires_in: z.number(),
  refresh_token: z.string().min(1).optional(),
  scope: z.string().optional(),
});

type TokenResponse = z.infer<typeof TokenResponseSchema>;

const REFRESH_EXPIRED_HINT =
  `Izin YouTube sudah kedaluwarsa atau dicabut. ${RECONNECT_HINT} Kalau ini terjadi tiap 7 hari, buka Google Cloud ` +
  'Console → OAuth consent screen dan ubah "Publishing status" ke "In production" (app berstatus "Testing" hanya ' +
  "dapat refresh token 7 hari).";

function tokenErrorHint(error: string | null, grantType: string): string | null {
  if (error === "invalid_grant") {
    return grantType === "refresh_token"
      ? REFRESH_EXPIRED_HINT
      : "Kode login dari Google sudah kedaluwarsa atau sudah terpakai. Ulangi hubungkan YouTube dari dashboard.";
  }
  if (error === "invalid_client" || error === "unauthorized_client") {
    return 'Client ID/Secret YouTube salah atau bukan OAuth client tipe "Desktop app". Cek lagi di dashboard (Akun → YouTube).';
  }
  return null;
}

/** POST form ke `${GOOGLE_OAUTH_HOST}/token` (tukar kode atau refresh). */
async function tokenRequest(params: Record<string, string>): Promise<TokenResponse> {
  const res = await googleFetch(`${youtubeEnv().oauthHost}/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(params).toString(),
  });
  const text = await res.text();
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`Respons token Google bukan JSON (HTTP ${res.status}): ${text.slice(0, 200)}`);
  }
  const body = (json ?? {}) as { error?: unknown; error_description?: unknown };
  if (!res.ok || body.error) {
    const error = typeof body.error === "string" ? body.error : null;
    const description = typeof body.error_description === "string" ? body.error_description : null;
    throw new YouTubeApiError({
      status: res.status,
      reason: error,
      detail: description ?? error ?? `HTTP ${res.status}`,
      hint: tokenErrorHint(error, params.grant_type ?? ""),
      label: "Google OAuth error",
    });
  }
  const parsed = TokenResponseSchema.safeParse(json);
  if (!parsed.success) throw new Error(`Respons token Google tidak lengkap:\n${z.prettifyError(parsed.error)}`);
  return parsed.data;
}

/** URL consent Google (alur installed-app loopback + PKCE). Throw kalau Client ID/Secret belum diisi. */
export function startYouTubeAuth(redirectUri: string): OAuthRequest {
  const { clientId } = requireYouTubeClient();
  const verifier = createVerifier();
  const state = createState();
  const url = new URL(`${youtubeEnv().accountsHost}/o/oauth2/v2/auth`);
  const params = {
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: YOUTUBE_SCOPES.join(" "),
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state,
    code_challenge: challengeBase64Url(verifier),
    code_challenge_method: "S256",
  };
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return { url: url.toString(), state, verifier };
}

type ChannelInfo = { channelId: string; channelTitle: string; channelHandle: string | null };

/** Channel milik token ini (`channels?part=snippet&mine=true`). */
export async function fetchMyChannel(accessToken: string): Promise<ChannelInfo> {
  const res = await youtubeGet<{ items?: { id?: string; snippet?: { title?: string; customUrl?: string } }[] }>(
    "/channels",
    { part: "snippet", mine: "true" },
    accessToken,
  );
  const channel = res.items?.[0];
  if (!channel?.id) {
    throw new Error(
      "Akun Google ini belum punya channel YouTube. Buat channel dulu di youtube.com (atau pilih akun/brand " +
        "account yang punya channel saat login), lalu hubungkan ulang.",
    );
  }
  const handle = channel.snippet?.customUrl?.trim();
  return {
    channelId: channel.id,
    channelTitle: channel.snippet?.title ?? channel.id,
    channelHandle: handle ? (handle.startsWith("@") ? handle : `@${handle}`) : null,
  };
}

/** Tukar kode dari callback OAuth dengan token, baca channel, lalu simpan ke file auth. */
export async function finishYouTubeAuth(input: { code: string; verifier: string; redirectUri: string }): Promise<YouTubeAuth> {
  const { clientId, clientSecret } = requireYouTubeClient();
  const token = await tokenRequest({
    code: input.code,
    client_id: clientId,
    client_secret: clientSecret,
    redirect_uri: input.redirectUri,
    grant_type: "authorization_code",
    code_verifier: input.verifier,
  });
  if (!token.refresh_token) {
    throw new Error(
      "Google tidak mengirim refresh token, jadi koneksi tidak bisa bertahan." +
        "\n→ Hapus akses aplikasi ini di https://myaccount.google.com/permissions, lalu hubungkan ulang YouTube.",
    );
  }
  const channel = await fetchMyChannel(token.access_token);
  const auth: YouTubeAuth = {
    ...channel,
    refreshToken: token.refresh_token,
    accessToken: token.access_token,
    accessTokenExpiresAt: new Date(Date.now() + token.expires_in * 1000).toISOString(),
    scopes: token.scope ? token.scope.split(/\s+/).filter(Boolean) : YOUTUBE_SCOPES,
    savedAt: new Date().toISOString(),
  };
  writeYouTubeAuth(auth);
  return auth;
}

/**
 * Access token yang masih berlaku minimal 60 detik. Kalau tidak, refresh lewat refresh token dan simpan hasilnya ke
 * file auth supaya proses lain (dashboard, CLI) ikut memakainya.
 */
export async function getYouTubeAccessToken(): Promise<string> {
  const auth = requireYouTubeAuth();
  const expiresAt = auth.accessTokenExpiresAt ? Date.parse(auth.accessTokenExpiresAt) : Number.NaN;
  if (auth.accessToken && expiresAt - Date.now() > REFRESH_MARGIN_MS) return auth.accessToken;

  const { clientId, clientSecret } = requireYouTubeClient();
  const token = await tokenRequest({
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: auth.refreshToken,
    grant_type: "refresh_token",
  });
  writeYouTubeAuth({
    ...auth,
    refreshToken: token.refresh_token ?? auth.refreshToken,
    accessToken: token.access_token,
    accessTokenExpiresAt: new Date(Date.now() + token.expires_in * 1000).toISOString(),
    scopes: token.scope ? token.scope.split(/\s+/).filter(Boolean) : auth.scopes,
  });
  return token.access_token;
}

/** Cabut refresh token di Google (best effort), lalu hapus file auth apa pun hasilnya. */
export async function disconnectYouTube(): Promise<void> {
  let auth: YouTubeAuth | null = null;
  try {
    auth = readYouTubeAuth();
  } catch (err) {
    log.warn(`File token YouTube rusak, langsung dihapus: ${(err as Error).message}`);
  }
  if (auth) {
    try {
      const res = await googleFetch(`${youtubeEnv().oauthHost}/revoke`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ token: auth.refreshToken }).toString(),
      });
      if (!res.ok) log.warn(`Google menolak pencabutan token YouTube (HTTP ${res.status}); file token tetap dihapus.`);
      await res.body?.cancel();
    } catch (err) {
      log.warn(`Gagal mencabut token YouTube di Google: ${(err as Error).message}. File token tetap dihapus.`);
    }
  }
  fs.rmSync(youtubeAuthFilePath(), { force: true });
}

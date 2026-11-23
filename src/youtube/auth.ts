import fs from "node:fs";
import { z } from "zod";
import { writeJsonFile } from "../core/files";
import { paths } from "../core/paths";
import { RECONNECT_HINT } from "./api";

const YouTubeAuthSchema = z.object({
  channelId: z.string().min(1),
  channelTitle: z.string(),
  /** "@handle" (snippet.customUrl); null kalau channel belum punya handle. */
  channelHandle: z.string().nullable(),
  refreshToken: z.string().min(1),
  /** Access token cache (berlaku ±1 jam); diperbarui otomatis lewat refresh token. */
  accessToken: z.string().nullable(),
  /** ISO date kedaluwarsa accessToken. */
  accessTokenExpiresAt: z.string().nullable(),
  scopes: z.array(z.string()),
  savedAt: z.string(),
});

export type YouTubeAuth = z.infer<typeof YouTubeAuthSchema>;

/** REELS_YOUTUBE_AUTH_FILE hanya untuk test; default data/youtube.json. */
export function youtubeAuthFilePath(): string {
  return process.env.REELS_YOUTUBE_AUTH_FILE?.trim() || paths.youtubeAuth;
}

/** null = YouTube belum terhubung; throw kalau file ada tapi rusak. */
export function readYouTubeAuth(): YouTubeAuth | null {
  const file = youtubeAuthFilePath();
  if (!fs.existsSync(file)) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (err) {
    throw new Error(`${file} bukan JSON valid (${(err as Error).message}). ${RECONNECT_HINT}`);
  }
  const parsed = YouTubeAuthSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(`${file} tidak lengkap/tidak valid. ${RECONNECT_HINT}\n${z.prettifyError(parsed.error)}`);
  }
  return parsed.data;
}

export function requireYouTubeAuth(): YouTubeAuth {
  const auth = readYouTubeAuth();
  if (!auth) throw new Error("YouTube belum terhubung. Hubungkan dulu di dashboard (Akun → YouTube).");
  return auth;
}

export function writeYouTubeAuth(auth: YouTubeAuth): void {
  writeJsonFile(youtubeAuthFilePath(), YouTubeAuthSchema.parse(auth));
}

/** Tidak pernah throw: false kalau belum terhubung atau file token rusak. */
export function isYouTubeConfigured(): boolean {
  try {
    return readYouTubeAuth() !== null;
  } catch {
    return false;
  }
}

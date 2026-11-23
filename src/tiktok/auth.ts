import fs from "node:fs";
import { z } from "zod";
import { writeJsonFile } from "../core/files";
import { paths } from "../core/paths";

const TikTokAuthSchema = z.object({
  openId: z.string().min(1),
  displayName: z.string(),
  /** null kalau scope user.info.profile tidak diberikan. */
  username: z.string().nullable(),
  accessToken: z.string().min(1),
  /** ISO date; access token TikTok berlaku 2 jam. */
  accessTokenExpiresAt: z.string(),
  refreshToken: z.string().min(1),
  /** ISO date; refresh token berlaku 180 hari dan diganti baru setiap refresh. */
  refreshTokenExpiresAt: z.string(),
  scopes: z.array(z.string()),
  savedAt: z.string(),
});

export type TikTokAuth = z.infer<typeof TikTokAuthSchema>;

const RECONNECT = "Hubungkan ulang TikTok di dashboard (Akun → TikTok).";

/** REELS_TIKTOK_AUTH_FILE hanya untuk test; default data/tiktok.json. */
export function tiktokAuthFilePath(): string {
  return process.env.REELS_TIKTOK_AUTH_FILE?.trim() || paths.tiktokAuth;
}

/** null kalau belum terhubung; throw kalau file ada tapi rusak. */
export function readTikTokAuth(): TikTokAuth | null {
  const file = tiktokAuthFilePath();
  if (!fs.existsSync(file)) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (err) {
    throw new Error(`${file} bukan JSON valid (${(err as Error).message}). ${RECONNECT}`);
  }
  const parsed = TikTokAuthSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(`${file} tidak lengkap/tidak valid. ${RECONNECT}\n${z.prettifyError(parsed.error)}`);
  }
  return parsed.data;
}

export function requireTikTokAuth(): TikTokAuth {
  const auth = readTikTokAuth();
  if (!auth) throw new Error("TikTok belum terhubung. Hubungkan dulu di dashboard (Akun → TikTok).");
  return auth;
}

/** Tulis atomik: refresh token lama langsung mati setelah rotasi, jadi file tidak boleh setengah tertulis. */
export function writeTikTokAuth(auth: TikTokAuth): void {
  writeJsonFile(tiktokAuthFilePath(), TikTokAuthSchema.parse(auth));
}

export function deleteTikTokAuth(): void {
  fs.rmSync(tiktokAuthFilePath(), { force: true });
}

export function isTikTokConfigured(): boolean {
  try {
    return readTikTokAuth() !== null;
  } catch {
    return false;
  }
}

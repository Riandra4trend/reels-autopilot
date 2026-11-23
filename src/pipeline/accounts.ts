import fs from "node:fs";
import { type ConnectionStatus, PLATFORMS, type Platform } from "../core/platforms";
import { checkInstagram, isInstagramConfigured } from "../instagram";
import { authFilePath, readAuth as readInstagramAuth } from "../instagram/auth";
import { checkTikTok, disconnectTikTok, isTikTokConfigured, readTikTokAuth } from "../tiktok";
import { checkYouTube, disconnectYouTube, isYouTubeConfigured, readYouTubeAuth } from "../youtube";

/** Token akun tersimpan di data/ (cek cepat tanpa jaringan). */
export function isConnected(platform: Platform): boolean {
  if (platform === "instagram") return isInstagramConfigured();
  if (platform === "youtube") return isYouTubeConfigured();
  return isTikTokConfigured();
}

export function connectedPlatforms(): Platform[] {
  return PLATFORMS.filter(isConnected);
}

/** Nama akun dari token lokal; null kalau belum terhubung atau file tokennya rusak. */
export function connectedAccount(platform: Platform): string | null {
  try {
    if (platform === "instagram") {
      const auth = readInstagramAuth();
      return auth ? `@${auth.igUsername}` : null;
    }
    if (platform === "youtube") {
      const auth = readYouTubeAuth();
      return auth ? (auth.channelHandle ?? auth.channelTitle) : null;
    }
    const auth = readTikTokAuth();
    return auth ? (auth.username ? `@${auth.username}` : auth.displayName) : null;
  } catch {
    return null;
  }
}

/** Cek koneksi langsung ke API platform (token masih berlaku, akun bisa dibaca). Tidak pernah throw. */
export async function checkConnection(platform: Platform): Promise<ConnectionStatus> {
  if (platform === "youtube") return checkYouTube();
  if (platform === "tiktok") return checkTikTok();
  const status = await checkInstagram();
  return {
    platform,
    connected: status.configured,
    ok: status.ok,
    account: status.username ? `@${status.username}` : null,
    details:
      status.quotaUsage === null ? [] : [`Kuota posting API: ${status.quotaUsage}/${status.quotaTotal ?? 100} per 24 jam`],
    problems: status.problems,
  };
}

/** Putuskan akun: cabut izin aplikasi (YouTube/TikTok) lalu hapus token lokal. */
export async function disconnect(platform: Platform): Promise<void> {
  if (platform === "youtube") return disconnectYouTube();
  if (platform === "tiktok") return disconnectTikTok();
  fs.rmSync(authFilePath(), { force: true });
}

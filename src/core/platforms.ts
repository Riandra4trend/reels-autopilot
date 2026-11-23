/** Platform tujuan posting. Urutan ini juga urutan posting & tampilan. */
export const PLATFORMS = ["instagram", "youtube", "tiktok"] as const;
export type Platform = (typeof PLATFORMS)[number];

export const PLATFORM_LABEL: Record<Platform, string> = {
  instagram: "Instagram Reels",
  youtube: "YouTube Shorts",
  tiktok: "TikTok",
};

const ALIASES: Record<string, Platform> = {
  instagram: "instagram",
  ig: "instagram",
  reels: "instagram",
  youtube: "youtube",
  yt: "youtube",
  shorts: "youtube",
  tiktok: "tiktok",
  tt: "tiktok",
};

/** "ig,yt" / "instagram youtube" -> ["instagram", "youtube"] (urutan PLATFORMS, tanpa duplikat). */
export function parsePlatforms(value: string): Platform[] {
  const wanted = new Set<Platform>();
  for (const word of value.split(/[\s,]+/).filter(Boolean)) {
    const platform = ALIASES[word.toLowerCase()];
    if (!platform) throw new Error(`Platform tidak dikenal: "${word}" (pakai: ${PLATFORMS.join(", ")})`);
    wanted.add(platform);
  }
  return PLATFORMS.filter((platform) => wanted.has(platform));
}

/** Status koneksi akun satu platform. Fungsi cek koneksi tidak pernah throw: semua masalah masuk `problems`. */
export type ConnectionStatus = {
  platform: Platform;
  /** Token tersimpan di data/. */
  connected: boolean;
  /** Terhubung dan semua cek lolos. */
  ok: boolean;
  /** Akun/channel yang terhubung, mis. "@faktakecil" atau "Fakta Kecil". */
  account: string | null;
  /** Info tambahan, mis. kuota atau masa berlaku token. */
  details: string[];
  problems: string[];
};

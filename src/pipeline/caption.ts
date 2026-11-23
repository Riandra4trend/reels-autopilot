import type { AppConfig } from "../core/config";
import type { VideoScript } from "../shared/script-schema";
import { type BrandProfile, brandDisclosure } from "./brands";

/** Batas aman di bawah limit Instagram (30 hashtag): hashtag terlalu banyak cenderung menurunkan kualitas. */
const MAX_HASHTAGS = 15;

/**
 * "#Fakta Unik", "faktaunik" -> "#FaktaUnik": huruf besar dipertahankan supaya hashtag brand terbaca
 * (#CaraDuniaBekerja); duplikat (tanpa beda huruf besar/kecil) dibuang.
 */
export function normalizeHashtags(tags: string[]): string[] {
  const seen = new Set<string>();
  return tags
    .map((tag) => `#${tag.replace(/^#+/, "").replace(/[^\p{L}\p{N}_]/gu, "")}`)
    .filter((tag) => tag.length > 1 && !seen.has(tag.toLowerCase()) && seen.add(tag.toLowerCase()));
}

export function buildCaption(script: VideoScript, config: AppConfig, brand: BrandProfile | null): string {
  const hashtags = normalizeHashtags([...script.hashtags, ...config.account.hashtags]).slice(0, MAX_HASHTAGS);
  const parts = [script.caption.trim()];
  if (brand) parts.push(brandDisclosure(brand, config.account.language));
  if (hashtags.length > 0) parts.push(hashtags.join(" "));
  return parts.join("\n\n");
}

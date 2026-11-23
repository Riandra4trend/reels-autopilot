import fs from "node:fs";
import path from "node:path";
import { type AppConfig, loadConfig } from "../core/config";
import { log } from "../core/log";
import { videoDir } from "../core/paths";
import { PLATFORM_LABEL, PLATFORMS, type Platform } from "../core/platforms";
import { publishReel } from "../instagram";
import { fetchPostStatus, readTikTokAuth, type TikTokPostStatus, tiktokPostUrl, uploadToInbox } from "../tiktok";
import { buildYouTubeMetadata, uploadShort } from "../youtube";
import { connectedPlatforms } from "./accounts";
import { type BrandProfile, loadBrand } from "./brands";
import { findRecord, isDelivered, type PlatformPost, savePost, type VideoRecord } from "./history";

/** YouTube menayangkan video vertikal sampai 3 menit sebagai Shorts. */
const SHORTS_MAX_SECONDS = 180;

export type PublishOutcome = {
  platform: Platform;
  result: "posted" | "inbox" | "skipped" | "failed";
  message: string;
  url: string | null;
};

/** Caption semua platform: output/<id>/caption.txt (boleh diedit dulu di dashboard atau editor teks). */
export function readCaption(id: string): string {
  return fs.readFileSync(path.join(videoDir(id), "caption.txt"), "utf8").trim();
}

/** Judul YouTube: output/<id>/title.txt kalau diisi (lewat dashboard), selain itu judul naskah. */
export function youtubeTitle(record: VideoRecord): { title: string; custom: boolean } {
  const file = path.join(videoDir(record.id), "title.txt");
  const custom = fs.existsSync(file) ? fs.readFileSync(file, "utf8").trim() : "";
  return custom ? { title: custom, custom: true } : { title: record.title, custom: false };
}

async function postInstagram(record: VideoRecord, config: AppConfig): Promise<PlatformPost> {
  let brand: BrandProfile | null = null;
  if (record.brand) {
    try {
      brand = loadBrand(record.brand);
    } catch {
      log.warn(`Profil brand "${record.brand}" sudah tidak ada; posting tanpa collaborator.`);
    }
  }
  const result = await publishReel({
    videoPath: path.join(videoDir(record.id), "video.mp4"),
    caption: readCaption(record.id),
    thumbOffsetMs: record.thumbOffsetMs,
    isAiGenerated: config.publish.markAiGenerated,
    isPaidPartnership: record.kind === "brand" && config.instagram.paidPartnershipLabel,
    collaborators: brand?.instagram && config.instagram.inviteBrandAsCollaborator ? [brand.instagram] : undefined,
    onProgress: (message) => log.info(message),
  });
  return { state: "posted", id: result.mediaId, url: result.permalink, at: new Date().toISOString(), error: null, note: null };
}

async function postYouTube(record: VideoRecord, config: AppConfig): Promise<PlatformPost> {
  if (record.durationSec > SHORTS_MAX_SECONDS) {
    log.warn(
      `Durasi ${Math.round(record.durationSec)} detik lebih dari 3 menit: YouTube menayangkannya sebagai video biasa, bukan Shorts.`,
    );
  }
  const metadata = buildYouTubeMetadata({ title: youtubeTitle(record).title, caption: readCaption(record.id) });
  const result = await uploadShort({
    videoPath: path.join(videoDir(record.id), "video.mp4"),
    ...metadata,
    privacy: config.youtube.privacy,
    categoryId: config.youtube.categoryId,
    defaultLanguage: config.account.language,
    madeForKids: config.youtube.madeForKids,
    containsSyntheticMedia: config.publish.markAiGenerated,
    hasPaidProductPlacement: record.kind === "brand",
    notifySubscribers: config.youtube.notifySubscribers,
    onProgress: (message) => log.info(message),
  });
  const note = result.privacyStatus === "public" ? null : `Privasi di YouTube: ${result.privacyStatus}`;
  return { state: "posted", id: result.videoId, url: result.url, at: new Date().toISOString(), error: null, note };
}

/** Status Content Posting API TikTok → status posting di riwayat. */
function tiktokPost(publishId: string, status: TikTokPostStatus, config: AppConfig): PlatformPost {
  const at = new Date().toISOString();
  if (status.status === "FAILED") {
    const error = `TikTok gagal memproses video${status.failReason ? `: ${status.failReason}` : "."}`;
    return { state: "failed", id: publishId, url: null, at, error, note: null };
  }
  if (status.status === "PUBLISH_COMPLETE") {
    const postId = status.postIds[0] ?? null;
    const url = postId ? tiktokPostUrl(readTikTokAuth()?.username ?? null, postId) : null;
    const note = url
      ? null
      : postId
        ? `Sudah tayang di TikTok (ID post ${postId}).`
        : "Sudah diposting; link muncul setelah TikTok selesai memeriksa video (cek status lagi nanti).";
    return { state: "posted", id: publishId, url, at, error: null, note };
  }
  if (status.status !== "SEND_TO_USER_INBOX") {
    const note = "TikTok masih memproses upload. Cek status lagi sebentar lagi, lalu selesaikan draft-nya di aplikasi.";
    return { state: "inbox", id: publishId, url: null, at, error: null, note };
  }
  const steps = ["buka aplikasi TikTok", "ketuk notifikasi video siap di Kotak masuk", "tempel caption (tombol Salin caption di dashboard)"];
  if (config.publish.markAiGenerated) steps.push("nyalakan label konten buatan AI");
  steps.push("Posting");
  return { state: "inbox", id: publishId, url: null, at, error: null, note: `Draft sudah di inbox TikTok: ${steps.join(" → ")}.` };
}

async function postTikTok(record: VideoRecord, config: AppConfig): Promise<PlatformPost> {
  const result = await uploadToInbox({
    videoPath: path.join(videoDir(record.id), "video.mp4"),
    onProgress: (message) => log.info(message),
  });
  return tiktokPost(result.publishId, result.status, config);
}

const POSTERS: Record<Platform, (record: VideoRecord, config: AppConfig) => Promise<PlatformPost>> = {
  instagram: postInstagram,
  youtube: postYouTube,
  tiktok: postTikTok,
};

/**
 * Posting output/<id>/video.mp4 + caption.txt ke beberapa platform, satu per satu. Platform yang gagal tidak
 * menghentikan yang lain; yang sudah tayang atau sudah di inbox TikTok dilewati supaya tidak dobel.
 * `targets` null = publish.platforms di config yang akunnya terhubung.
 */
export async function publishVideo(
  id: string,
  targets: Platform[] | null,
  config: AppConfig = loadConfig(),
): Promise<{ record: VideoRecord; outcomes: PublishOutcome[] }> {
  const record = findRecord(id);
  const connected = connectedPlatforms();
  const wanted = targets ?? config.publish.platforms.filter((platform) => connected.includes(platform));
  if (wanted.length === 0) {
    throw new Error(
      targets
        ? "Pilih minimal satu platform tujuan."
        : "Belum ada akun tujuan yang terhubung. Hubungkan lewat dashboard: npm run ui → Akun.",
    );
  }
  const outcomes: PublishOutcome[] = [];
  for (const platform of PLATFORMS.filter((item) => wanted.includes(item))) {
    const label = PLATFORM_LABEL[platform];
    const existing = record.posts[platform];
    if (existing && isDelivered(existing)) {
      const message = existing.state === "inbox" ? "sudah dikirim ke inbox TikTok" : "sudah diposting";
      log.info(`${label}: ${message}, dilewati.`);
      outcomes.push({ platform, result: "skipped", message, url: existing.url });
      continue;
    }
    if (!connected.includes(platform)) {
      const message = `${label} belum terhubung. Hubungkan lewat dashboard: npm run ui → Akun.`;
      log.warn(message);
      outcomes.push({ platform, result: "failed", message, url: null });
      continue;
    }
    log.step(`Posting ke ${label}: ${record.title}`);
    try {
      const post = await POSTERS[platform](record, config);
      savePost(record.id, platform, post);
      log.ok(post.state === "posted" ? `Terposting di ${label}: ${post.url ?? post.note ?? post.id}` : (post.note ?? label));
      outcomes.push({ platform, result: post.state, message: post.note ?? post.error ?? "terposting", url: post.url });
    } catch (error) {
      const message = (error as Error).message;
      savePost(record.id, platform, { state: "failed", id: null, url: null, at: new Date().toISOString(), error: message, note: null });
      log.error(`${label} gagal: ${message}`);
      outcomes.push({ platform, result: "failed", message, url: null });
    }
  }
  return { record: findRecord(record.id), outcomes };
}

/** Perbarui status draft TikTok, mis. setelah diselesaikan di aplikasi (link post muncul setelah tayang). */
export async function refreshTikTokPost(id: string, config: AppConfig = loadConfig()): Promise<VideoRecord> {
  const record = findRecord(id);
  const publishId = record.posts.tiktok?.id;
  if (!publishId) throw new Error("Video ini belum pernah dikirim ke TikTok.");
  return savePost(record.id, "tiktok", tiktokPost(publishId, await fetchPostStatus(publishId), config));
}

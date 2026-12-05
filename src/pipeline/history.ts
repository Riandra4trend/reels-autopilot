import { readJsonFile, writeJsonFile } from "../core/files";
import { paths } from "../core/paths";
import type { Platform } from "../core/platforms";
import type { ThemeId } from "../shared/script-schema";

/** Hasil produksi: siap diposting, atau ditahan supaya dicek manusia dulu. */
export type VideoStatus = "rendered" | "needs_review";

/** Status posting video di satu platform. */
export type PlatformPost = {
  /** posted = sudah tayang; inbox = draft TikTok menunggu diselesaikan di aplikasi; failed = gagal. */
  state: "posted" | "inbox" | "failed";
  /** ID media Instagram / ID video YouTube / publish_id TikTok. */
  id: string | null;
  url: string | null;
  /** Waktu status terakhir berubah (ISO). */
  at: string;
  error: string | null;
  /** Info tambahan untuk ditampilkan, mis. privasi YouTube atau cara menyelesaikan draft TikTok. */
  note: string | null;
};

export type VideoRecord = {
  id: string;
  title: string;
  topic: string;
  /** Ide yang diketik user / dari antrian / hasil brainstorm. */
  idea: string;
  /** Link Reel Instagram yang dijadikan bahan naskah; null = tanpa video referensi. */
  inspirationUrl: string | null;
  kind: "organic" | "brand";
  brand: string | null;
  source: "manual" | "autopilot";
  createdAt: string;
  status: VideoStatus;
  theme: ThemeId;
  confidence: "high" | "medium" | "low";
  durationSec: number;
  /** ms dari awal video untuk thumbnail/cover Reels. */
  thumbOffsetMs: number;
  llm: { provider: string; durationMs: number; attempts: number };
  voice: boolean;
  /** agent = animasi custom buatan Claude; template = scene siap pakai (atau fallback). */
  engine: "agent" | "template";
  /** Catatan kalau engine agent gagal dan jatuh ke template. */
  engineNote: string | null;
  /** Alasan video tidak di-autopublish (perlu dicek manusia). */
  reviewReasons: string[];
  /** Posting per platform; platform yang belum pernah dicoba tidak ada di sini. */
  posts: Partial<Record<Platform, PlatformPost>>;
};

/** Format riwayat sebelum multi-platform: satu posting Instagram di `publish`/`error`, status "published"/"failed". */
type StoredRecord = Omit<VideoRecord, "status" | "posts" | "inspirationUrl"> & {
  inspirationUrl?: string | null;
  status: VideoStatus | "published" | "failed";
  posts?: VideoRecord["posts"];
  publish?: { mediaId: string; permalink: string | null; publishedAt: string } | null;
  error?: string | null;
};

function normalize(stored: StoredRecord): VideoRecord {
  const { status, posts, publish, error, inspirationUrl, ...rest } = stored;
  const migrated: VideoRecord["posts"] = { ...posts };
  if (!posts && publish) {
    migrated.instagram = { state: "posted", id: publish.mediaId, url: publish.permalink, at: publish.publishedAt, error: null, note: null };
  } else if (!posts && status === "failed" && error) {
    migrated.instagram = { state: "failed", id: null, url: null, at: stored.createdAt, error, note: null };
  }
  const reviewed = status === "rendered" || status === "needs_review";
  return {
    ...rest,
    inspirationUrl: inspirationUrl ?? null,
    status: reviewed ? status : rest.reviewReasons.length > 0 ? "needs_review" : "rendered",
    posts: migrated,
  };
}

/** `file` hanya diganti di test; default data/history.json. */
export function loadHistory(file: string = paths.history): VideoRecord[] {
  return readJsonFile<StoredRecord[]>(file, []).map(normalize);
}

export function upsertRecord(record: VideoRecord): void {
  const history = loadHistory();
  const index = history.findIndex((item) => item.id === record.id);
  if (index >= 0) history[index] = record;
  else history.push(record);
  writeJsonFile(paths.history, history);
}

export function findRecord(id: string): VideoRecord {
  const history = loadHistory();
  const record = history.find((item) => item.id === id) ?? history.find((item) => item.id.startsWith(id));
  if (!record) throw new Error(`Video "${id}" tidak ada di riwayat (data/history.json).`);
  return record;
}

/** Simpan hasil posting satu platform ke riwayat (dibaca ulang dulu supaya perubahan lain tidak tertimpa). */
export function savePost(id: string, platform: Platform, post: PlatformPost): VideoRecord {
  const record = findRecord(id);
  const updated: VideoRecord = { ...record, posts: { ...record.posts, [platform]: post } };
  upsertRecord(updated);
  return updated;
}

/** Sudah tayang atau sudah di inbox TikTok: jangan dikirim ulang. */
export function isDelivered(post: PlatformPost | undefined): boolean {
  return post?.state === "posted" || post?.state === "inbox";
}

/** Judul terbaru untuk mencegah Claude mengulang topik yang sama. */
export function recentTitles(limit = 80): string[] {
  return loadHistory()
    .slice(-limit)
    .map((item) => item.title);
}

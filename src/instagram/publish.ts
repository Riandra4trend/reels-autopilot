import fs from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { log } from "../core/log";
import { type InstagramAuth, requireAuth } from "./auth";
import { GraphApiError, graphEnv, graphRequest, resolveUploadUri } from "./graph";

export type PublishOptions = {
  videoPath: string;
  caption: string;
  thumbOffsetMs?: number;
  collaborators?: string[];
  isAiGenerated?: boolean;
  isPaidPartnership?: boolean;
  onProgress?: (message: string) => void;
};

export type PublishResult = { mediaId: string; permalink: string | null; containerId: string };

/** Interval polling/retry; bisa dipercepat lewat parameter kedua publishReel (test). */
export type PublishTiming = {
  firstPollMs: number;
  pollMs: number;
  pollTimeoutMs: number;
  publishRetryMs: number;
  publishRetries: number;
};

const DEFAULT_TIMING: PublishTiming = {
  firstPollMs: 10_000,
  pollMs: 20_000,
  pollTimeoutMs: 10 * 60_000,
  publishRetryMs: 15_000,
  publishRetries: 4,
};

const MAX_CAPTION_CHARS = 2200;
const MAX_HASHTAGS = 30;
const MAX_COLLABORATORS = 3;
const MAX_VIDEO_BYTES = 300 * 1024 * 1024;

export function validateCaption(caption: string): void {
  const length = [...caption].length;
  if (length > MAX_CAPTION_CHARS) {
    throw new Error(`Caption terlalu panjang: ${length} karakter (maksimal ${MAX_CAPTION_CHARS} dari Instagram).`);
  }
  const hashtags = caption.match(/#[\p{L}\p{N}_]+/gu)?.length ?? 0;
  if (hashtags > MAX_HASHTAGS) {
    throw new Error(`Caption punya ${hashtags} hashtag (maksimal ${MAX_HASHTAGS} dari Instagram).`);
  }
}

export type PublishingQuota = { usage: number; total: number };

export async function getPublishingQuota(auth: InstagramAuth): Promise<PublishingQuota | null> {
  const res = await graphRequest<{ data?: { quota_usage?: number; config?: { quota_total?: number } }[] }>({
    path: `/${auth.igUserId}/content_publishing_limit`,
    params: { fields: "config,quota_usage" },
    token: auth.pageAccessToken,
  });
  const entry = res.data?.[0];
  if (!entry || typeof entry.quota_usage !== "number") return null;
  return { usage: entry.quota_usage, total: entry.config?.quota_total ?? 100 };
}

class UploadError extends Error {
  constructor(
    message: string,
    readonly retriable: boolean,
  ) {
    super(message);
    this.name = "UploadError";
  }
}

async function createContainer(
  auth: InstagramAuth,
  opts: PublishOptions,
  collaborators: string[],
): Promise<{ containerId: string; uploadUri: string }> {
  const res = await graphRequest<{ id?: string; uri?: string }>({
    method: "POST",
    path: `/${auth.igUserId}/media`,
    token: auth.pageAccessToken,
    params: {
      media_type: "REELS",
      upload_type: "resumable",
      caption: opts.caption || undefined,
      thumb_offset: opts.thumbOffsetMs !== undefined ? Math.max(0, Math.round(opts.thumbOffsetMs)) : undefined,
      collaborators: collaborators.length ? collaborators.join(",") : undefined,
      is_ai_generated: opts.isAiGenerated ? "true" : undefined,
      is_paid_partnership: opts.isPaidPartnership ? "true" : undefined,
    },
  });
  if (!res.id) throw new Error("Graph API tidak mengembalikan ID container media.");
  return { containerId: res.id, uploadUri: resolveUploadUri(res.id, res.uri) };
}

async function uploadVideo(uploadUri: string, token: string, video: Blob): Promise<void> {
  let res: Response;
  try {
    res = await fetch(uploadUri, {
      method: "POST",
      headers: {
        Authorization: `OAuth ${token}`,
        offset: "0",
        file_size: String(video.size),
        "Content-Type": "application/octet-stream",
      },
      // Blob dari fs.openAsBlob dibaca bertahap dari disk, tidak dimuat utuh ke memori.
      body: video,
    });
  } catch (err) {
    throw new UploadError(`Gagal mengirim video ke server upload Meta: ${(err as Error).message}`, true);
  }
  const text = await res.text();
  let json: {
    success?: boolean;
    message?: string;
    debug_info?: { retriable?: boolean; type?: string; message?: string };
    error?: ConstructorParameters<typeof GraphApiError>[0];
  } = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    throw new UploadError(`Respons upload bukan JSON (HTTP ${res.status}): ${text.slice(0, 200)}`, res.status >= 500);
  }
  if (res.ok && json.success) return;
  if (json.debug_info) {
    const info = json.debug_info;
    throw new UploadError(
      `Upload video gagal${info.type ? ` (${info.type})` : ""}: ${info.message ?? `HTTP ${res.status}`}`,
      info.retriable === true,
    );
  }
  if (json.error) throw new GraphApiError(json.error, res.status);
  throw new UploadError(`Upload video gagal (HTTP ${res.status}): ${json.message ?? text.slice(0, 200)}`, res.status >= 500);
}

async function waitUntilFinished(
  auth: InstagramAuth,
  containerId: string,
  timing: PublishTiming,
  progress: (message: string) => void,
): Promise<void> {
  const deadline = Date.now() + timing.pollTimeoutMs;
  let delay = timing.firstPollMs;
  for (;;) {
    await sleep(delay);
    delay = timing.pollMs;
    const res = await graphRequest<{ status_code?: string; status?: string }>({
      path: `/${containerId}`,
      params: { fields: "status_code,status" },
      token: auth.pageAccessToken,
    });
    const code = res.status_code ?? "UNKNOWN";
    if (code === "FINISHED" || code === "PUBLISHED") return;
    if (code === "ERROR" || code === "EXPIRED") {
      throw new Error(
        `Instagram gagal memproses video (status ${code})${res.status ? `: ${res.status}` : ""}. ` +
          "Cek format video (MP4 H.264/AAC, 9:16, 3 detik–15 menit, maks 300 MB) lalu coba lagi.",
      );
    }
    if (Date.now() + delay > deadline) {
      throw new Error(
        `Instagram belum selesai memproses video setelah ${Math.round(timing.pollTimeoutMs / 60_000)} menit ` +
          `(status terakhir ${code}). Coba upload ulang nanti.`,
      );
    }
    progress(`Instagram masih memproses video (${code})…`);
  }
}

async function publishContainer(
  auth: InstagramAuth,
  containerId: string,
  timing: PublishTiming,
  progress: (message: string) => void,
): Promise<string> {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await graphRequest<{ id?: string }>({
        method: "POST",
        path: `/${auth.igUserId}/media_publish`,
        params: { creation_id: containerId },
        token: auth.pageAccessToken,
      });
      if (!res.id) throw new Error("Graph API tidak mengembalikan ID media setelah publish.");
      return res.id;
    } catch (err) {
      const notReady = err instanceof GraphApiError && (err.code === 9007 || err.subcode === 2207027);
      if (!notReady || attempt >= timing.publishRetries) throw err;
      progress("Media belum siap dipublikasikan, menunggu sebentar…");
      await sleep(timing.publishRetryMs);
    }
  }
}

async function fetchPermalink(auth: InstagramAuth, mediaId: string): Promise<string | null> {
  try {
    const res = await graphRequest<{ permalink?: string }>({
      path: `/${mediaId}`,
      params: { fields: "permalink" },
      token: auth.pageAccessToken,
    });
    return res.permalink ?? null;
  } catch (err) {
    log.warn(`Post sudah terbit, tapi permalink gagal diambil: ${(err as Error).message}`);
    return null;
  }
}

export async function publishReel(opts: PublishOptions, timingOverride: Partial<PublishTiming> = {}): Promise<PublishResult> {
  const timing = { ...DEFAULT_TIMING, ...timingOverride };
  const progress = opts.onProgress ?? ((message: string) => log.step(message));

  validateCaption(opts.caption);
  const collaborators = (opts.collaborators ?? []).map((name) => name.trim().replace(/^@/, "")).filter(Boolean);
  if (collaborators.length > MAX_COLLABORATORS) {
    throw new Error(`Maksimal ${MAX_COLLABORATORS} collaborator per post (diberikan ${collaborators.length}).`);
  }
  const videoPath = path.resolve(opts.videoPath);
  if (!fs.existsSync(videoPath)) throw new Error(`File video tidak ditemukan: ${videoPath}`);
  const video = await fs.openAsBlob(videoPath, { type: "video/mp4" });
  if (video.size === 0) throw new Error(`File video kosong: ${videoPath}`);
  if (video.size > MAX_VIDEO_BYTES) {
    throw new Error(`Video ${(video.size / 1024 / 1024).toFixed(1)} MB melebihi batas Reels 300 MB.`);
  }

  const auth = requireAuth();
  progress(`Cek kuota posting @${auth.igUsername}…`);
  const quota = await getPublishingQuota(auth);
  if (quota && quota.usage >= quota.total) {
    throw new Error(
      `Kuota posting Instagram habis (${quota.usage}/${quota.total} dalam 24 jam). Coba lagi nanti.`,
    );
  }

  let containerId = "";
  for (let attempt = 1; ; attempt++) {
    progress("Membuat container Reels di Instagram…");
    const container = await createContainer(auth, opts, collaborators);
    containerId = container.containerId;
    progress(`Upload video (${(video.size / 1024 / 1024).toFixed(1)} MB)…`);
    try {
      await uploadVideo(container.uploadUri, auth.pageAccessToken, video);
      break;
    } catch (err) {
      if (err instanceof UploadError && err.retriable && attempt < 2) {
        log.warn(`${err.message} — mencoba lagi dengan container baru.`);
        continue;
      }
      throw err;
    }
  }

  progress("Menunggu Instagram memproses video…");
  await waitUntilFinished(auth, containerId, timing, progress);
  progress("Mempublikasikan Reels…");
  const mediaId = await publishContainer(auth, containerId, timing, progress);
  const permalink = await fetchPermalink(auth, mediaId);
  log.ok(`Reels terbit${permalink ? `: ${permalink}` : ` (media ${mediaId})`} [Graph ${graphEnv().version}]`);
  return { mediaId, permalink, containerId };
}

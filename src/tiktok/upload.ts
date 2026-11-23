import fs from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { log } from "../core/log";
import { TikTokApiError, tiktokContentRequest } from "./api";
import { getTikTokAccessToken } from "./oauth";

export type TikTokPostStatus = { status: string; failReason: string | null; postIds: string[] };
export type TikTokInboxResult = { publishId: string; status: TikTokPostStatus };

export type TikTokUploadOptions = { videoPath: string; onProgress?: (message: string) => void };

/** Interval polling/retry; bisa dipercepat lewat parameter kedua uploadToInbox (test). */
export type TikTokUploadTiming = {
  pollMs: number;
  pollTimeoutMs: number;
  chunkRetryMs: number;
  chunkRetries: number;
};

const DEFAULT_TIMING: TikTokUploadTiming = {
  pollMs: 5_000,
  pollTimeoutMs: 3 * 60_000,
  chunkRetryMs: 2_000,
  chunkRetries: 3,
};

const MiB = 1024 * 1024;
/** Di bawah ini TikTok minta video dikirim utuh dalam satu chunk. */
const SINGLE_CHUNK_LIMIT = 5 * MiB;
const CHUNK_SIZE = 10_000_000;
const MAX_CHUNKS = 1000;
const MAX_VIDEO_BYTES = 4 * 1024 * MiB;

const formatMb = (bytes: number) =>
  `${(bytes / MiB).toLocaleString("id-ID", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} MB`;

/**
 * Pembagian chunk sesuai aturan TikTok: `total_chunk_count = floor(video_size / chunk_size)`, chunk terakhir menyerap
 * sisa byte. Video < 5 MiB (atau lebih kecil dari satu chunk) dikirim utuh sebagai satu chunk.
 */
export function planChunks(size: number): {
  chunkSize: number;
  totalChunkCount: number;
  ranges: Array<{ start: number; end: number }>;
} {
  if (!Number.isSafeInteger(size) || size <= 0) throw new Error(`Ukuran video tidak valid: ${size} byte.`);
  if (size > MAX_VIDEO_BYTES) throw new Error(`Video ${formatMb(size)} melebihi batas TikTok 4 GB.`);
  const chunkSize = Math.max(CHUNK_SIZE, Math.ceil(size / MAX_CHUNKS));
  if (size < SINGLE_CHUNK_LIMIT || size < chunkSize) {
    return { chunkSize: size, totalChunkCount: 1, ranges: [{ start: 0, end: size - 1 }] };
  }
  const totalChunkCount = Math.floor(size / chunkSize);
  const ranges = Array.from({ length: totalChunkCount }, (_, index) => ({
    start: index * chunkSize,
    end: index === totalChunkCount - 1 ? size - 1 : (index + 1) * chunkSize - 1,
  }));
  return { chunkSize, totalChunkCount, ranges };
}

export function tiktokPostUrl(username: string | null, postId: string): string | null {
  const handle = username?.trim().replace(/^@/, "");
  return handle ? `https://www.tiktok.com/@${handle}/video/${postId}` : null;
}

export async function fetchPostStatus(publishId: string): Promise<TikTokPostStatus> {
  const data = await tiktokContentRequest<{
    status?: string;
    fail_reason?: string;
    // Ejaan TikTok memang "publicaly".
    publicaly_available_post_id?: Array<string | number>;
  }>({
    method: "POST",
    path: "/v2/post/publish/status/fetch/",
    token: await getTikTokAccessToken(),
    body: { publish_id: publishId },
  });
  return {
    status: data.status ?? "UNKNOWN",
    failReason: data.fail_reason || null,
    postIds: (data.publicaly_available_post_id ?? []).map(String),
  };
}

async function putChunk(
  uploadUrl: string,
  video: Blob,
  range: { start: number; end: number },
  timing: TikTokUploadTiming,
  progress: (message: string) => void,
): Promise<void> {
  const length = range.end - range.start + 1;
  for (let attempt = 0; ; attempt++) {
    let failure: string;
    try {
      const res = await fetch(uploadUrl, {
        method: "PUT",
        headers: {
          "Content-Type": "video/mp4",
          "Content-Length": String(length),
          "Content-Range": `bytes ${range.start}-${range.end}/${video.size}`,
        },
        // Slice dari fs.openAsBlob dibaca dari disk saat dikirim, tidak dimuat utuh ke memori.
        body: video.slice(range.start, range.end + 1),
      });
      const text = await res.text();
      if (res.status === 200 || res.status === 201 || res.status === 206) return;
      if (res.status < 500) {
        throw new TikTokApiError({
          httpStatus: res.status,
          message:
            res.status === 403
              ? "upload_url ditolak (kedaluwarsa setelah 1 jam). Upload ulang videonya."
              : `upload chunk ditolak: ${text.slice(0, 200) || `HTTP ${res.status}`}`,
        });
      }
      failure = `HTTP ${res.status}`;
    } catch (err) {
      if (err instanceof TikTokApiError) throw err;
      failure = (err as Error).message;
    }
    if (attempt >= timing.chunkRetries) {
      throw new Error(`Upload chunk ke TikTok gagal setelah ${attempt + 1} percobaan (${failure}).`);
    }
    progress(`Upload chunk gagal (${failure}), coba lagi dari ${formatMb(range.start)}…`);
    await sleep(timing.chunkRetryMs * 2 ** attempt);
  }
}

/**
 * Upload API (draft ke inbox): video masuk ke inbox aplikasi TikTok, kreator menyelesaikan posting di aplikasi.
 * Timeout polling bukan error: status terakhir dikembalikan (TikTok masih memproses).
 */
export async function uploadToInbox(
  opts: TikTokUploadOptions,
  timingOverride: Partial<TikTokUploadTiming> = {},
): Promise<TikTokInboxResult> {
  const timing = { ...DEFAULT_TIMING, ...timingOverride };
  const progress = opts.onProgress ?? ((message: string) => log.step(message));

  const videoPath = path.resolve(opts.videoPath);
  if (!fs.existsSync(videoPath)) throw new Error(`File video tidak ditemukan: ${videoPath}`);
  const video = await fs.openAsBlob(videoPath, { type: "video/mp4" });
  const plan = planChunks(video.size);

  progress("Menyiapkan upload draft ke TikTok…");
  const init = await tiktokContentRequest<{ publish_id?: string; upload_url?: string }>({
    method: "POST",
    path: "/v2/post/publish/inbox/video/init/",
    token: await getTikTokAccessToken(),
    body: {
      source_info: {
        source: "FILE_UPLOAD",
        video_size: video.size,
        chunk_size: plan.chunkSize,
        total_chunk_count: plan.totalChunkCount,
      },
    },
  });
  if (!init.publish_id || !init.upload_url) throw new Error("TikTok tidak mengembalikan publish_id/upload_url.");
  const publishId = init.publish_id;

  for (const [index, range] of plan.ranges.entries()) {
    progress(
      plan.totalChunkCount === 1
        ? `Upload ke TikTok (${formatMb(video.size)})…`
        : `Upload ke TikTok: chunk ${index + 1}/${plan.totalChunkCount} (${formatMb(range.end + 1)} dari ${formatMb(video.size)})…`,
    );
    await putChunk(init.upload_url, video, range, timing, progress);
  }

  progress("Menunggu TikTok memproses video…");
  const deadline = Date.now() + timing.pollTimeoutMs;
  let last: TikTokPostStatus = { status: "PROCESSING_UPLOAD", failReason: null, postIds: [] };
  for (;;) {
    await sleep(timing.pollMs);
    try {
      last = await fetchPostStatus(publishId);
    } catch (err) {
      // Video sudah terkirim; gangguan sesaat saat cek status tidak boleh menggagalkan upload.
      progress(`Cek status TikTok gagal: ${(err as Error).message}`);
    }
    // Pemanggil yang menampilkan langkah menyelesaikan draft di aplikasi.
    if (last.status === "SEND_TO_USER_INBOX" || last.status === "PUBLISH_COMPLETE") return { publishId, status: last };
    if (last.status === "FAILED") {
      throw new Error(`TikTok gagal memproses video: ${last.failReason ?? "alasan tidak diketahui"} (publish_id ${publishId}).`);
    }
    if (Date.now() + timing.pollMs > deadline) {
      progress(`TikTok masih memproses video (${last.status}); cek statusnya lagi nanti.`);
      return { publishId, status: last };
    }
    progress(`TikTok masih memproses video (${last.status})…`);
  }
}

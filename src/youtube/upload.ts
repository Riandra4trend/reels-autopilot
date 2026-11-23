import fs from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { log } from "../core/log";
import { errorFromResponse, googleFetch, youtubeEnv } from "./api";
import { getYouTubeAccessToken } from "./oauth";

export type YouTubeUploadOptions = {
  videoPath: string;
  title: string;
  description: string;
  tags: string[];
  privacy: "public" | "unlisted" | "private";
  categoryId: string;
  /** Bahasa judul/deskripsi + audio, mis. "id" atau "en". */
  defaultLanguage: string;
  madeForKids: boolean;
  /** Label "konten sintetis/diubah" (narasi/visual AI yang realistis). */
  containsSyntheticMedia: boolean;
  hasPaidProductPlacement: boolean;
  notifySubscribers: boolean;
  onProgress?: (message: string) => void;
};

export type YouTubeUploadResult = { videoId: string; url: string; privacyStatus: string };

/** Jeda backoff saat upload terputus; bisa dipercepat lewat parameter kedua uploadShort (test). */
export type YouTubeUploadTiming = {
  /** Jeda sebelum percobaan lanjut pertama; berlipat dua tiap percobaan berikutnya. */
  retryBaseMs: number;
  retryMaxMs: number;
};

const DEFAULT_TIMING: YouTubeUploadTiming = { retryBaseMs: 2_000, retryMaxMs: 32_000 };

const MAX_RESUME_ATTEMPTS = 5;
const RETRIABLE_STATUS = new Set([500, 502, 503, 504]);

const formatMb = (bytes: number) =>
  `${(bytes / 1024 / 1024).toLocaleString("id-ID", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} MB`;

/** Langkah 1 protokol resumable: kirim metadata, dapat URI sesi upload dari header Location. */
async function createSession(opts: YouTubeUploadOptions, size: number): Promise<string> {
  const apiHost = youtubeEnv().apiHost;
  const url =
    `${apiHost}/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status,paidProductPlacementDetails` +
    `&notifySubscribers=${opts.notifySubscribers}`;
  const res = await googleFetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${await getYouTubeAccessToken()}`,
      "Content-Type": "application/json; charset=UTF-8",
      "X-Upload-Content-Length": String(size),
      "X-Upload-Content-Type": "video/mp4",
    },
    body: JSON.stringify({
      snippet: {
        title: opts.title,
        description: opts.description,
        tags: opts.tags,
        categoryId: opts.categoryId,
        defaultLanguage: opts.defaultLanguage,
        defaultAudioLanguage: opts.defaultLanguage,
      },
      status: {
        privacyStatus: opts.privacy,
        selfDeclaredMadeForKids: opts.madeForKids,
        containsSyntheticMedia: opts.containsSyntheticMedia,
        embeddable: true,
        license: "youtube",
      },
      // Wajib dikirim eksplisit (juga kalau false) sejak Nov 2026.
      paidProductPlacementDetails: { hasPaidProductPlacement: opts.hasPaidProductPlacement },
    }),
  });
  if (!res.ok) throw await errorFromResponse(res);
  await res.body?.cancel();
  const location = res.headers.get("location");
  if (!location) throw new Error(`YouTube tidak mengembalikan URI sesi upload (header Location kosong, HTTP ${res.status}).`);
  return new URL(location, apiHost).toString();
}

/** Kirim file mulai dari byte `offset` (0 = seluruh file) ke URI sesi. */
async function sendFrom(sessionUri: string, video: Blob, offset: number): Promise<Response> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${await getYouTubeAccessToken()}`,
    "Content-Type": "video/mp4",
  };
  if (offset > 0) headers["Content-Range"] = `bytes ${offset}-${video.size - 1}/${video.size}`;
  // Blob dari fs.openAsBlob dibaca bertahap dari disk, tidak dimuat utuh ke memori.
  return fetch(sessionUri, { method: "PUT", headers, body: offset > 0 ? video.slice(offset) : video });
}

/** Tanya server sudah menerima sampai byte mana (PUT kosong + `Content-Range: bytes * /size`). */
async function queryProgress(sessionUri: string, size: number): Promise<Response> {
  return fetch(sessionUri, {
    method: "PUT",
    headers: { Authorization: `Bearer ${await getYouTubeAccessToken()}`, "Content-Range": `bytes */${size}` },
    // Body kosong → Content-Length: 0.
    body: "",
  });
}

/** Byte berikutnya yang harus dikirim, dari header `Range: bytes=0-<last>` respons 308 (tanpa header = mulai dari 0). */
function nextOffset(range: string | null): number {
  const match = range?.match(/bytes=0-(\d+)/);
  return match ? Number(match[1]) + 1 : 0;
}

async function finishedVideo(res: Response): Promise<YouTubeUploadResult> {
  const text = await res.text();
  let video: { id?: string; status?: { privacyStatus?: string } };
  try {
    video = JSON.parse(text) as typeof video;
  } catch {
    throw new Error(`Upload selesai tapi respons YouTube bukan JSON (HTTP ${res.status}): ${text.slice(0, 200)}`);
  }
  if (!video.id) throw new Error("Upload selesai tapi YouTube tidak mengembalikan ID video.");
  return {
    videoId: video.id,
    url: `https://www.youtube.com/shorts/${video.id}`,
    privacyStatus: video.status?.privacyStatus ?? "unknown",
  };
}

/**
 * Upload video ke YouTube Shorts lewat protokol resumable. Kalau koneksi putus atau server 5xx, cek progres di server
 * lalu lanjutkan dari byte terakhir yang diterima (maks 5 kali, backoff eksponensial). Sesi kedaluwarsa (404/410) →
 * mulai sesi baru sekali.
 */
export async function uploadShort(
  opts: YouTubeUploadOptions,
  timingOverride: Partial<YouTubeUploadTiming> = {},
): Promise<YouTubeUploadResult> {
  const timing = { ...DEFAULT_TIMING, ...timingOverride };
  const progress = opts.onProgress ?? ((message: string) => log.step(message));

  const videoPath = path.resolve(opts.videoPath);
  if (!fs.existsSync(videoPath)) throw new Error(`File video tidak ditemukan: ${videoPath}`);
  const video = await fs.openAsBlob(videoPath, { type: "video/mp4" });
  if (video.size === 0) throw new Error(`File video kosong: ${videoPath}`);

  progress("Membuat sesi upload YouTube…");
  let sessionUri = await createSession(opts, video.size);
  progress(`Upload ke YouTube (${formatMb(video.size)})…`);

  let offset = 0;
  let failures = 0;
  let restarted = false;
  let needsQuery = false;
  for (;;) {
    let failure: string;
    try {
      const res = needsQuery ? await queryProgress(sessionUri, video.size) : await sendFrom(sessionUri, video, offset);
      if (res.status === 200 || res.status === 201) return await finishedVideo(res);
      if (res.status === 308 && needsQuery) {
        await res.body?.cancel();
        offset = nextOffset(res.headers.get("range"));
        needsQuery = false;
        if (offset < video.size) {
          progress(offset > 0 ? `Koneksi putus, lanjut upload dari ${formatMb(offset)}…` : "Koneksi putus, upload ulang dari awal…");
          continue;
        }
        // Server mengaku sudah menerima semua byte tapi belum menyelesaikan upload; cek lagi setelah jeda.
        failure = "server sudah menerima semua byte tapi upload belum selesai";
      } else if (res.status === 404 || res.status === 410) {
        if (restarted) throw await errorFromResponse(res);
        await res.body?.cancel();
        restarted = true;
        progress("Sesi upload YouTube kedaluwarsa, mulai sesi baru…");
        sessionUri = await createSession(opts, video.size);
        offset = 0;
        needsQuery = false;
        progress(`Upload ke YouTube (${formatMb(video.size)})…`);
        continue;
      } else if (res.status === 308 || RETRIABLE_STATUS.has(res.status)) {
        await res.body?.cancel();
        failure = res.status === 308 ? "upload belum lengkap" : `HTTP ${res.status}`;
      } else {
        throw await errorFromResponse(res);
      }
    } catch (err) {
      // fetch() melempar TypeError untuk error jaringan (koneksi putus, timeout, DNS); selain itu error asli.
      if (!(err instanceof TypeError)) throw err;
      const cause = (err as TypeError & { cause?: Error }).cause?.message;
      failure = cause ? `${err.message}: ${cause}` : err.message;
    }

    failures++;
    if (failures > MAX_RESUME_ATTEMPTS) {
      throw new Error(
        `Upload ke YouTube gagal setelah ${MAX_RESUME_ATTEMPTS} kali mencoba melanjutkan (terakhir: ${failure}). ` +
          "Cek koneksi internet lalu coba lagi.",
      );
    }
    const delay = Math.min(timing.retryBaseMs * 2 ** (failures - 1), timing.retryMaxMs);
    progress(`Upload YouTube terputus (${failure}), cek progres di server dalam ${Math.ceil(delay / 1000)} detik…`);
    await sleep(delay);
    needsQuery = true;
  }
}

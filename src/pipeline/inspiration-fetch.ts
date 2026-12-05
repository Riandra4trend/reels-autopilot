import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";
import type { AppConfig } from "../core/config";
import { ffmpeg, ffmpegDir } from "../core/ffmpeg";
import { readJsonFile } from "../core/files";
import { type GeminiApiError, geminiApiBase, geminiKey, readGeminiBody } from "../core/gemini";
import { log } from "../core/log";
import { runYtDlp } from "../core/ytdlp";
import { type Inspiration, InspirationSchema, parseInstagramUrl, SceneSchema } from "./inspiration";
import { detectSpokenLanguage, transcribeWords } from "./voice/align";
import { audioDurationMs } from "./voice/audio";

/**
 * Ambil video referensi: unduh Reel-nya (yt-dlp), lalu Gemini menonton videonya (ucapan, terjemahan, isi gambar,
 * teks di layar) atau — tanpa GEMINI_API_KEY — suaranya ditranskripsi Whisper lokal. File videonya tidak disimpan.
 */

// ---------- unduh ----------

const InfoSchema = z.object({
  description: z.string().nullish(),
  uploader: z.string().nullish(),
  channel: z.string().nullish(),
  timestamp: z.number().nullish(),
});
type VideoInfo = z.infer<typeof InfoSchema>;

/** Pesan yt-dlp yang umum untuk Instagram, diterjemahkan jadi langkah yang bisa dilakukan. */
function downloadProblem(message: string): string {
  if (/login|rate-?limit|cookies/i.test(message)) {
    return (
      `Instagram tidak mengizinkan video ini diunduh tanpa login (${message}). Ekspor cookies instagram.com dari ` +
      "browser yang sudah login (format Netscape, mis. ekstensi \"Get cookies.txt LOCALLY\") lalu isi INSTAGRAM_COOKIES_FILE di .env."
    );
  }
  if (/not available|404|private|removed|does not exist/i.test(message)) {
    return `Video tidak bisa dibuka (${message}). Pastikan link-nya benar dan akunnya publik.`;
  }
  return `Video referensi gagal diunduh: ${message}`;
}

async function downloadVideo(url: string, dir: string): Promise<{ file: string; info: VideoInfo }> {
  const cookies = process.env.INSTAGRAM_COOKIES_FILE;
  if (cookies && !fs.existsSync(cookies)) throw new Error(`INSTAGRAM_COOKIES_FILE tidak ditemukan: ${cookies}`);
  const args = [
    "--no-playlist",
    "--no-progress",
    "--no-mtime",
    // Satu file berisi gambar + suara; kalau Instagram memisahkannya, digabung dengan ffmpeg bawaan Remotion.
    "--format",
    "b/bv*+ba",
    "--ffmpeg-location",
    ffmpegDir(),
    "--merge-output-format",
    "mp4",
    "--max-filesize",
    "500M",
    "--write-info-json",
    "--output",
    path.join(dir, "video.%(ext)s"),
    ...(cookies ? ["--cookies", cookies] : []),
    url,
  ];
  try {
    await runYtDlp(args, 5 * 60_000);
  } catch (error) {
    throw new Error(downloadProblem((error as Error).message));
  }
  const name = fs.readdirSync(dir).find((entry) => entry.startsWith("video.") && !entry.endsWith(".json") && !entry.endsWith(".part"));
  if (!name) throw new Error("yt-dlp selesai tapi file videonya tidak ada.");
  const info = InfoSchema.safeParse(readJsonFile<unknown>(path.join(dir, "video.info.json"), {}));
  return { file: path.join(dir, name), info: info.success ? info.data : {} };
}

// ---------- baca isi video ----------

/** Yang dibaca dari video; bagian yang tidak bisa didapat analyzer-nya dibiarkan kosong. */
type Analysis = Pick<Inspiration, "language" | "transcript" | "translation" | "onScreenText" | "scenes" | "summary" | "keyPoints" | "analyzer">;

/** Video yang lebih panjang hanya dibaca bagian awalnya. */
const MAX_ANALYSIS_MS = 3 * 60_000;
/** Batas file yang dikirim langsung di request Gemini (20 MB setelah base64). */
const INLINE_MAX_BYTES = 14 * 1024 * 1024;
const RETRYABLE = new Set([429, 500, 502, 503, 504]);
const FALLBACK_MODEL = "gemini-flash-latest";

const ANALYSIS_LIMITS = { onScreenText: 25, scenes: 25, keyPoints: 15 } as const;

const GeminiAnalysisSchema = z.object({
  language: z.string().describe('ISO 639-1 code of the spoken narration, or "none" if nobody speaks'),
  transcript: z.string().describe("Everything that is said, verbatim, in the original language, as clean sentences"),
  translation: z.string().describe("The transcript translated into the target language; empty if already in that language or no speech"),
  onScreenText: z.array(z.string()).max(ANALYSIS_LIMITS.onScreenText),
  scenes: z.array(SceneSchema).max(ANALYSIS_LIMITS.scenes),
  summary: z.string(),
  keyPoints: z.array(z.string()).max(ANALYSIS_LIMITS.keyPoints),
});

type GenerateResponse = GeminiApiError & {
  candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> }; finishReason?: string }>;
  promptFeedback?: { blockReason?: string };
};

const TARGET_LANGUAGE = {
  id: 'Bahasa Indonesia (casual spoken style, addressing the viewer as "kamu")',
  en: "English (casual spoken style)",
} as const;

function geminiPrompt(config: AppConfig): string {
  const target = TARGET_LANGUAGE[config.account.language];
  return [
    "This is a short vertical video (an Instagram Reel). A creator will use it as research material for their OWN original video on the same topic. Extract what it contains:",
    '- language: ISO 639-1 code of the spoken narration ("none" if nobody speaks).',
    "- transcript: everything that is said, verbatim, in the original language, as clean sentences without timestamps. Empty if nobody speaks.",
    `- translation: the transcript translated into ${target}. Empty if the narration is already in that language or nobody speaks.`,
    `- onScreenText: titles, labels, numbers and other text shown on screen that is NOT just word-by-word subtitles of the narration (max ${ANALYSIS_LIMITS.onScreenText}).`,
    `- scenes: what is shown, one item per visual beat with its start second, written in ${target} (max ${ANALYSIS_LIMITS.scenes}).`,
    `- summary: 2–3 sentences in ${target}: what the video explains and how it explains it.`,
    `- keyPoints: the facts, mechanisms, names and numbers it teaches, in ${target} (max ${ANALYSIS_LIMITS.keyPoints}).`,
    "Only describe what is in the video; do not add outside knowledge or judge whether it is true.",
  ].join("\n");
}

/** Salinan ringan untuk Gemini kalau videonya terlalu besar atau terlalu panjang: 540p, 3 menit pertama. */
async function analysisCopy(file: string, durationMs: number, dir: string): Promise<string> {
  if (fs.statSync(file).size <= INLINE_MAX_BYTES && durationMs <= MAX_ANALYSIS_MS) return file;
  const copy = path.join(dir, "analisis.mp4");
  await ffmpeg([
    "-y",
    "-i",
    file,
    "-t",
    String(MAX_ANALYSIS_MS / 1000),
    "-vf",
    "scale=-2:540",
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "32",
    "-c:a",
    "aac",
    "-b:a",
    "64k",
    "-ac",
    "1",
    copy,
  ]);
  if (fs.statSync(copy).size > INLINE_MAX_BYTES) throw new Error("video terlalu besar untuk dikirim ke Gemini");
  return copy;
}

/** Gemini menonton video: ucapan, terjemahan, isi gambar, teks di layar. Model sibuk → dicoba ulang, lalu model cadangan. */
export async function analyzeWithGemini(file: string, config: AppConfig): Promise<Analysis> {
  const body = JSON.stringify({
    contents: [
      {
        role: "user",
        parts: [{ inline_data: { mime_type: "video/mp4", data: fs.readFileSync(file).toString("base64") } }, { text: geminiPrompt(config) }],
      },
    ],
    generationConfig: {
      responseMimeType: "application/json",
      responseJsonSchema: z.toJSONSchema(GeminiAnalysisSchema),
      temperature: 0.2,
    },
  });
  let problem = "";
  for (const model of [...new Set([config.inspiration.model, FALLBACK_MODEL])]) {
    for (let attempt = 1; attempt <= 2; attempt++) {
      const response = await fetch(`${geminiApiBase()}/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method: "POST",
        headers: { "x-goog-api-key": geminiKey(), "Content-Type": "application/json" },
        body,
        signal: AbortSignal.timeout(240_000),
      });
      const result = await readGeminiBody<GenerateResponse>(response);
      if (response.ok && !result.error) {
        const text = (result.candidates?.[0]?.content?.parts ?? [])
          .filter((part) => !part.thought && part.text)
          .map((part) => part.text)
          .join("");
        if (!text) throw new Error(`Gemini tidak menjawab (${result.promptFeedback?.blockReason ?? result.candidates?.[0]?.finishReason ?? "kosong"}).`);
        const parsed = GeminiAnalysisSchema.parse(JSON.parse(text));
        // "EN", "en-US" → "en"; tanpa transkrip berarti tidak ada narasi.
        const language = parsed.language.trim().toLowerCase().split(/[-_]/)[0];
        const speech = language !== "none" && parsed.transcript.trim() !== "";
        return {
          ...parsed,
          language: speech ? language : null,
          translation: speech && language !== config.account.language && parsed.translation.trim() ? parsed.translation : null,
          analyzer: "gemini",
        };
      }
      problem = `${model}: ${result.error?.message ?? `HTTP ${response.status}`}`;
      if (response.status === 404) break;
      if (!RETRYABLE.has(response.status)) throw new Error(problem);
      if (attempt === 1) await sleep(5_000);
    }
  }
  throw new Error(problem);
}

/** Tanpa Gemini: hanya suaranya, ditranskripsi Whisper lokal setelah bahasanya dideteksi. */
async function analyzeWithWhisper(file: string): Promise<Analysis> {
  log.step("Mentranskripsi suara video referensi (Whisper, lokal)...");
  const language = await detectSpokenLanguage(file);
  const words = language ? await transcribeWords(file, language, MAX_ANALYSIS_MS) : [];
  return {
    language,
    transcript: words.map((word) => word.text).join(" ").replace(/\s+([,.!?])/g, "$1"),
    translation: null,
    onScreenText: [],
    scenes: [],
    summary: "",
    keyPoints: [],
    analyzer: "whisper",
  };
}

/** Unduh Reel Instagram lalu baca isinya (Gemini kalau ada GEMINI_API_KEY, selain itu Whisper). */
export async function fetchInspiration(input: string, config: AppConfig): Promise<Inspiration> {
  const url = parseInstagramUrl(input);
  if (!url) throw new Error(`Bukan link Reel/postingan Instagram: ${input}`);
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "reels-referensi-"));
  try {
    log.step(`Mengunduh video referensi: ${url}`);
    const { file, info } = await downloadVideo(url, work);
    const durationMs = await audioDurationMs(file);
    if (durationMs > MAX_ANALYSIS_MS) log.warn(`Video referensi ${Math.round(durationMs / 1000)} detik: hanya 3 menit pertama yang dibaca.`);

    let analysis: Analysis | null = null;
    if (process.env.GEMINI_API_KEY) {
      log.step(`Gemini menonton video referensi (${config.inspiration.model})...`);
      try {
        analysis = await analyzeWithGemini(await analysisCopy(file, durationMs, work), config);
      } catch (error) {
        log.warn(`Gemini belum bisa membaca videonya (${(error as Error).message}); suaranya ditranskripsi lokal.`);
      }
    }
    analysis ??= await analyzeWithWhisper(file);

    const inspiration = InspirationSchema.parse({
      url,
      author: info.channel ?? null,
      authorName: info.uploader ?? null,
      caption: info.description?.trim() ?? "",
      postedAt: info.timestamp ? new Date(info.timestamp * 1000).toISOString() : null,
      durationSec: Math.round(durationMs / 100) / 10,
      ...analysis,
      fetchedAt: new Date().toISOString(),
    });
    const words = inspiration.transcript.split(/\s+/).filter(Boolean).length;
    log.ok(
      `Video referensi${inspiration.author ? ` @${inspiration.author}` : ""}: ${inspiration.durationSec} detik, ` +
        (inspiration.language ? `narasi ${inspiration.language} (${words} kata)` : "tanpa narasi") +
        (inspiration.translation ? ", sudah diterjemahkan" : ""),
    );
    return inspiration;
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

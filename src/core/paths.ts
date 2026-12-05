import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

export const paths = {
  root: ROOT,
  env: path.join(ROOT, ".env"),
  config: path.join(ROOT, "reels.config.json"),
  data: path.join(ROOT, "data"),
  history: path.join(ROOT, "data", "history.json"),
  instagramAuth: path.join(ROOT, "data", "instagram.json"),
  youtubeAuth: path.join(ROOT, "data", "youtube.json"),
  tiktokAuth: path.join(ROOT, "data", "tiktok.json"),
  autopilotLock: path.join(ROOT, "data", "autopilot.lock"),
  /** Naskah hasil langkah 1 (Claude) yang bisa diedit sebelum dijadikan video: data/drafts/<id>.json. */
  drafts: path.join(ROOT, "data", "drafts"),
  /** Riwayat proses dashboard (status, hasil, log) supaya tetap ada setelah dashboard ditutup: data/jobs/<id>.json(l). */
  jobs: path.join(ROOT, "data", "jobs"),
  /** Cache model Whisper (penyelarasan kata untuk provider suara tanpa timing). */
  models: path.join(ROOT, "data", "models"),
  /** Program bantu yang diunduh otomatis (yt-dlp untuk video referensi Instagram). */
  tools: path.join(ROOT, "data", "tools"),
  output: path.join(ROOT, "output"),
  /** Slogan penutup tetap (ajakan follow yang direkam sekali, dipakai di semua video): data/slogan. */
  slogan: path.join(ROOT, "data", "slogan"),
  logs: path.join(ROOT, "logs"),
  brands: path.join(ROOT, "brands"),
  ideasQueue: path.join(ROOT, "content", "ideas.txt"),
  ideasDone: path.join(ROOT, "content", "ideas-done.txt"),
  musicDir: path.join(ROOT, "assets", "music"),
  /** Potongan suara dari video yang kamu suka, untuk dibandingkan di halaman audisi (npm run voice). */
  voiceRefDir: path.join(ROOT, "assets", "voice-ref"),
  sfxDir: path.join(ROOT, "public", "sfx"),
  remotionEntry: path.join(ROOT, "src", "remotion", "index.ts"),
  cli: path.join(ROOT, "src", "cli", "index.ts"),
  /** File statis dashboard web (npm run ui). */
  uiWeb: path.join(ROOT, "src", "ui", "web"),
} as const;

/** Folder hasil per video: script.json, props.json, video.mp4, cover.jpg, meta.json, public/ (aset render). */
export const videoDir = (id: string) => path.join(paths.output, id);

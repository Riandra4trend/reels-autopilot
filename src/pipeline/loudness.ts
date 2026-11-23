import fs from "node:fs";
import { ffmpeg } from "../core/ffmpeg";
import { log } from "../core/log";

/** Kenyaringan standar platform sosial (Instagram/TikTok/YouTube memutar di sekitar -14 LUFS). */
const TARGET_LUFS = -14;
const TRUE_PEAK_DB = -1.5;
const LOUDNESS_RANGE = 11;

type Measurement = {
  input_i: string;
  input_tp: string;
  input_lra: string;
  input_thresh: string;
  target_offset: string;
};

/** Ambil blok JSON hasil ukur yang dicetak filter loudnorm di akhir stderr ffmpeg. */
export function parseLoudnorm(stderr: string): Measurement | null {
  const start = stderr.lastIndexOf("{");
  const end = stderr.lastIndexOf("}");
  if (start < 0 || end < start) return null;
  try {
    const parsed = JSON.parse(stderr.slice(start, end + 1)) as Partial<Measurement>;
    return parsed.input_i !== undefined && parsed.target_offset !== undefined ? (parsed as Measurement) : null;
  } catch {
    return null;
  }
}

const LOUDNORM = `loudnorm=I=${TARGET_LUFS}:TP=${TRUE_PEAK_DB}:LRA=${LOUDNESS_RANGE}`;

async function measure(file: string): Promise<Measurement | null> {
  const measured = parseLoudnorm(
    await ffmpeg(["-hide_banner", "-i", file, "-vn", "-af", `${LOUDNORM}:print_format=json`, "-f", "null", "-"]),
  );
  return measured && Number.isFinite(Number(measured.input_i)) ? measured : null;
}

/** Kenyaringan terintegrasi (LUFS) sebuah file audio/video; null kalau hening. */
export async function measureLoudness(file: string): Promise<number | null> {
  const measured = await measure(file);
  return measured ? Number(measured.input_i) : null;
}

/**
 * Samakan kenyaringan audio video ke -14 LUFS (dua tahap: ukur lalu koreksi linear) tanpa meng-encode ulang
 * gambar. Narasi TTS + musik + efek hasil render biasanya jauh lebih pelan daripada konten lain di feed.
 */
export async function normalizeLoudness(videoFile: string): Promise<void> {
  const measured = await measure(videoFile);
  if (!measured) {
    log.info("Audio hening: normalisasi kenyaringan dilewati.");
    return;
  }
  const corrected = `${videoFile}.loudnorm.mp4`;
  try {
    await ffmpeg([
      "-hide_banner",
      "-y",
      "-i",
      videoFile,
      "-c:v",
      "copy",
      "-af",
      `${LOUDNORM}:measured_I=${measured.input_i}:measured_TP=${measured.input_tp}:measured_LRA=${measured.input_lra}:measured_thresh=${measured.input_thresh}:offset=${measured.target_offset}:linear=true`,
      // loudnorm bekerja di 192 kHz; kembalikan ke 48 kHz.
      "-ar",
      "48000",
      "-c:a",
      "aac",
      "-b:a",
      "192k",
      "-movflags",
      "+faststart",
      corrected,
    ]);
    fs.renameSync(corrected, videoFile);
  } finally {
    fs.rmSync(corrected, { force: true });
  }
  log.info(`Kenyaringan audio: ${Number(measured.input_i).toFixed(1)} → ${TARGET_LUFS} LUFS`);
}

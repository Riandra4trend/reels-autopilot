import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ALL_FORMATS, FilePathSource, Input } from "mediabunny";
import { ffmpeg } from "../../core/ffmpeg";

/** Sample rate analisis (Whisper dan deteksi hening). */
export const ANALYSIS_RATE = 16_000;

export async function audioDurationMs(file: string): Promise<number> {
  const input = new Input({ formats: ALL_FORMATS, source: new FilePathSource(file) });
  try {
    return Math.round((await input.computeDuration()) * 1000);
  } finally {
    input.dispose();
  }
}

/** Decode ke PCM 16 kHz mono. ffmpeg bawaan Remotion tidak punya muxer PCM mentah, jadi lewat WAV sementara. */
export async function decodeMono16k(file: string): Promise<Float32Array> {
  const wav = path.join(os.tmpdir(), `reels-pcm-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.wav`);
  try {
    await ffmpeg(["-y", "-i", file, "-ac", "1", "-ar", String(ANALYSIS_RATE), "-c:a", "pcm_s16le", wav]);
    const bytes = fs.readFileSync(wav);
    // Chunk RIFF: 4 byte id + 4 byte ukuran; data audio ada di chunk "data".
    let offset = 12;
    while (offset + 8 <= bytes.length && bytes.toString("ascii", offset, offset + 4) !== "data") {
      const size = bytes.readUInt32LE(offset + 4);
      offset += 8 + size + (size % 2);
    }
    if (offset + 8 > bytes.length) throw new Error(`Audio tidak bisa di-decode: ${file}`);
    const start = offset + 8;
    // Ukuran chunk bisa 0xFFFFFFFF saat ffmpeg menulis streaming; pakai sisa file.
    const length = Math.min(bytes.readUInt32LE(offset + 4), bytes.length - start) >> 1;
    const samples = new Float32Array(length);
    for (let i = 0; i < length; i++) samples[i] = bytes.readInt16LE(start + i * 2) / 32768;
    return samples;
  } finally {
    fs.rmSync(wav, { force: true });
  }
}

export type SpeechBounds = { startMs: number; endMs: number };

const BOUNDS_FRAME_MS = 10;
/** Frame dianggap berisi suara kalau lebih keras dari puncak dikurangi sekian dB (napas & dengung TTS di bawahnya). */
const SPEECH_BELOW_PEAK_DB = 40;
/** Lebih pelan dari ini selalu dianggap hening (−70 dBFS). */
const SILENCE_FLOOR = 10 ** (-70 / 20);

/** Per frame BOUNDS_FRAME_MS: true kalau berisi suara (lebih keras dari puncak dikurangi SPEECH_BELOW_PEAK_DB). */
function voicedFrames(samples: Float32Array, sampleRate: number): boolean[] {
  const frame = Math.max(1, Math.round((BOUNDS_FRAME_MS / 1000) * sampleRate));
  const levels: number[] = [];
  for (let start = 0; start < samples.length; start += frame) {
    const end = Math.min(samples.length, start + frame);
    let sum = 0;
    for (let i = start; i < end; i++) sum += samples[i] * samples[i];
    levels.push(Math.sqrt(sum / (end - start)));
  }
  const peak = levels.reduce((max, level) => Math.max(max, level), 0);
  const threshold = Math.max(SILENCE_FLOOR, peak * 10 ** (-SPEECH_BELOW_PEAK_DB / 20));
  return levels.map((level) => level > threshold);
}

/**
 * Rentang yang berisi ucapan (ms): hening di awal dan akhir dibuang, ditambah margin supaya awal konsonan dan ekor
 * suara tidak terpotong. null = seluruh audio hening.
 */
export function speechBoundsFromSamples(
  samples: Float32Array,
  sampleRate: number,
  { leadMs = 30, tailMs = 120 }: { leadMs?: number; tailMs?: number } = {},
): SpeechBounds | null {
  const voiced = voicedFrames(samples, sampleRate);
  const first = voiced.indexOf(true);
  if (first < 0) return null;
  const last = voiced.lastIndexOf(true);
  const durationMs = (samples.length / sampleRate) * 1000;
  return {
    startMs: Math.max(0, Math.round(first * BOUNDS_FRAME_MS - leadMs)),
    endMs: Math.min(Math.round(durationMs), Math.round((last + 1) * BOUNDS_FRAME_MS + tailMs)),
  };
}

export async function speechBounds(file: string, margins?: { leadMs?: number; tailMs?: number }): Promise<SpeechBounds> {
  const bounds = speechBoundsFromSamples(await decodeMono16k(file), ANALYSIS_RATE, margins);
  if (!bounds) throw new Error(`Audio tidak berisi suara: ${path.basename(file)}`);
  return bounds;
}

export type TimeRange = { startMs: number; endMs: number };

/**
 * Rentang audio yang disimpan supaya tiap jeda hening paling lama `maxPauseMs`: hening yang lebih panjang dipotong di
 * tengahnya (separuh jeda disisakan di tiap sisi), ucapan tidak pernah dipotong.
 */
export function pauseKeepRanges(samples: Float32Array, sampleRate: number, maxPauseMs: number): TimeRange[] {
  const voiced = voicedFrames(samples, sampleRate);
  const totalMs = Math.round((samples.length / sampleRate) * 1000);
  const ranges: TimeRange[] = [];
  let keepFrom = 0;
  let silentFrom: number | null = null;
  for (let index = 0; index <= voiced.length; index++) {
    const silent = index < voiced.length && !voiced[index];
    if (silent && silentFrom === null) silentFrom = index;
    if (silent || silentFrom === null) continue;
    const startMs = silentFrom * BOUNDS_FRAME_MS;
    const endMs = Math.min(totalMs, index * BOUNDS_FRAME_MS);
    // Hening di awal/akhir file dibiarkan: speechBounds yang memangkasnya.
    if (endMs - startMs > maxPauseMs && silentFrom > 0 && index < voiced.length) {
      ranges.push({ startMs: keepFrom, endMs: startMs + maxPauseMs / 2 });
      keepFrom = endMs - maxPauseMs / 2;
    }
    silentFrom = null;
  }
  ranges.push({ startMs: keepFrom, endMs: totalMs });
  return ranges;
}

/** Salin `file` ke `outFile` (WAV 48 kHz mono) dengan jeda hening paling lama `maxPauseMs`. Mengembalikan jumlah jeda yang dipendekkan. */
export async function capPauses(file: string, outFile: string, maxPauseMs: number): Promise<number> {
  const ranges = pauseKeepRanges(await decodeMono16k(file), ANALYSIS_RATE, maxPauseMs);
  const chains = ranges.map(
    (range, index) => `[0:a]atrim=start=${seconds(range.startMs)}:end=${seconds(range.endMs)},asetpts=N/SR/TB,aresample=48000[k${index}]`,
  );
  const graph = `${chains.join(";")};${ranges.map((_, index) => `[k${index}]`).join("")}concat=n=${ranges.length}:v=0:a=1[out]`;
  await ffmpeg(["-y", "-i", file, "-filter_complex", graph, "-map", "[out]", "-c:a", "pcm_s16le", outFile]);
  return ranges.length - 1;
}

export type NarrationPart = {
  file: string;
  /** Bagian yang dipakai (ms dari awal file). */
  startMs: number;
  endMs: number;
  gainDb: number;
};

const seconds = (ms: number) => (ms / 1000).toFixed(3);

/**
 * Gabungkan potongan audio jadi satu WAV 48 kHz mono, dengan jeda hening `gapMs` di antara potongan. Hasilnya bisa
 * dipotong per scene dengan timing yang dihitung dari rentang tiap potongan. Mengembalikan durasi file hasil (ms).
 */
export async function joinAudio(parts: NarrationPart[], gapMs: number, outFile: string): Promise<number> {
  if (parts.length === 0) throw new Error("Tidak ada audio untuk digabung.");
  const chains = parts.map((part, index) => {
    const delay = index > 0 && gapMs > 0 ? `,adelay=${Math.round(gapMs)}:all=1` : "";
    return (
      `[${index}:a]atrim=start=${seconds(part.startMs)}:end=${seconds(part.endMs)},asetpts=N/SR/TB,` +
      `volume=${part.gainDb.toFixed(2)}dB,aresample=48000,aformat=sample_fmts=s16:channel_layouts=mono${delay}[p${index}]`
    );
  });
  const inputs = parts.map((_, index) => `[p${index}]`).join("");
  const graph = `${chains.join(";")};${inputs}concat=n=${parts.length}:v=0:a=1[out]`;
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  const tmp = `${outFile}.${process.pid}.tmp.wav`;
  try {
    await ffmpeg(["-y", ...parts.flatMap((part) => ["-i", part.file]), "-filter_complex", graph, "-map", "[out]", "-c:a", "pcm_s16le", tmp]);
    fs.renameSync(tmp, outFile);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
  return audioDurationMs(outFile);
}

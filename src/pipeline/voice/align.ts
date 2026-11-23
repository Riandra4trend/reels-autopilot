import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { type AutomaticSpeechRecognitionPipeline, env, pipeline } from "@huggingface/transformers";
import { ffmpeg } from "../../core/ffmpeg";
import { log } from "../../core/log";
import { paths } from "../../core/paths";
import { normalizeWord } from "../../shared/beats";
import type { NarrationToken, TokenTime } from "./narration";

/**
 * Penyelarasan kata untuk provider suara yang tidak memberi timing (mis. Gemini TTS): audio ditranskripsi Whisper
 * dengan timestamp per kata, lalu kata yang terdengar dicocokkan ke kata naskah. Naskah tetap sumber teks caption;
 * Whisper hanya menyumbang waktu.
 */

export type HeardWord = { text: string; startMs: number; endMs: number };

const MODEL = "onnx-community/whisper-small_timestamped";
const SAMPLE_RATE = 16_000;
const GAP_COST = 0.7;
/**
 * Timestamp kata model ini konsisten terlambat dari ucapan sebenarnya. Diukur terhadap timing asli Edge TTS pada
 * dua suara dan dua tempo berbeda: rata-rata +225 ms (simpangan baku ±56 ms). Setelah dikoreksi, kata muncul
 * tepat sebelum terdengar, sama seperti timing dari provider.
 */
const MODEL_LAG_MS = 230;
/**
 * Whisper membaca jendela 30 detik. Dengan pemotongan bawaan (chunk + stride) narasi ±100 detik sering
 * "terulang" di sambungan potongan (kata dobel, waktu meleset beberapa detik), jadi audio dipotong sendiri di jeda
 * antarkalimat menjadi bagian ≤ MAX_SEGMENT_S detik dan tiap bagian ditranskripsi utuh.
 */
const MAX_SEGMENT_S = 24;
/** Potongan tidak dibuat lebih pendek dari ini kecuali di akhir audio (konteks kalimat tetap cukup untuk Whisper). */
const MIN_SEGMENT_S = 8;
const FRAME_S = 0.02;
/** Jeda terpendek yang boleh jadi titik potong; jeda antar-kata narasi TTS ±50–100 ms, antarkalimat ±300 ms. */
const MIN_PAUSE_S = 0.14;
/** Frame dianggap hening kalau lebih pelan dari puncak audio dikurangi sekian dB. */
const SILENCE_BELOW_PEAK_DB = 35;

let transcriber: Promise<AutomaticSpeechRecognitionPipeline> | null = null;

function loadTranscriber(): Promise<AutomaticSpeechRecognitionPipeline> {
  if (!transcriber) {
    env.cacheDir = paths.models;
    if (!fs.existsSync(path.join(paths.models, MODEL))) {
      log.info("Mengunduh model Whisper untuk timing kata (±500 MB, sekali saja)...");
    }
    transcriber = pipeline("automatic-speech-recognition", MODEL, {
      device: "cpu",
      dtype: { encoder_model: "fp32", decoder_model_merged: "q4" },
    });
  }
  return transcriber;
}

/** Decode ke PCM 16 kHz mono. ffmpeg bawaan Remotion tidak punya muxer PCM mentah, jadi lewat WAV sementara. */
async function decodeMono16k(file: string): Promise<Float32Array> {
  const wav = path.join(os.tmpdir(), `reels-align-${process.pid}-${Date.now()}.wav`);
  try {
    await ffmpeg(["-y", "-i", file, "-ac", "1", "-ar", String(SAMPLE_RATE), "-c:a", "pcm_s16le", wav]);
    const bytes = fs.readFileSync(wav);
    // Chunk RIFF: 4 byte id + 4 byte ukuran; data audio ada di chunk "data".
    let offset = 12;
    while (offset + 8 <= bytes.length && bytes.toString("ascii", offset, offset + 4) !== "data") {
      const size = bytes.readUInt32LE(offset + 4);
      offset += 8 + size + (size % 2);
    }
    if (offset + 8 > bytes.length) throw new Error(`Audio narasi tidak bisa di-decode: ${file}`);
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

/**
 * Titik potong (indeks sampel) di tengah jeda bicara supaya tiap bagian ≤ MAX_SEGMENT_S detik. Di antara
 * MIN_SEGMENT_S dan MAX_SEGMENT_S dipilih jeda terpanjang; tanpa jeda sama sekali dipotong paksa di MAX_SEGMENT_S.
 */
export function pauseCuts(samples: Float32Array, sampleRate: number): number[] {
  const frame = Math.max(1, Math.round(FRAME_S * sampleRate));
  const levels: number[] = [];
  for (let start = 0; start < samples.length; start += frame) {
    let sum = 0;
    const end = Math.min(samples.length, start + frame);
    for (let i = start; i < end; i++) sum += samples[i] * samples[i];
    levels.push(Math.sqrt(sum / (end - start)));
  }
  const peak = Math.max(...levels, 1e-9);
  const quiet = peak * 10 ** (-SILENCE_BELOW_PEAK_DB / 20);

  const pauses: Array<{ mid: number; length: number }> = [];
  for (let i = 0; i < levels.length; ) {
    if (levels[i] > quiet) {
      i++;
      continue;
    }
    let j = i;
    while (j < levels.length && levels[j] <= quiet) j++;
    if ((j - i) * frame >= MIN_PAUSE_S * sampleRate) pauses.push({ mid: Math.round(((i + j) / 2) * frame), length: j - i });
    i = j;
  }

  const cuts: number[] = [];
  const max = MAX_SEGMENT_S * sampleRate;
  const min = MIN_SEGMENT_S * sampleRate;
  let start = 0;
  while (samples.length - start > max) {
    const options = pauses.filter((pause) => pause.mid > start + min && pause.mid <= start + max);
    const best = options.reduce<{ mid: number; length: number } | null>(
      (chosen, pause) => (!chosen || pause.length >= chosen.length ? pause : chosen),
      null,
    );
    start = best ? best.mid : start + max;
    cuts.push(start);
  }
  return cuts;
}

export async function transcribeWords(file: string, language: "id" | "en"): Promise<HeardWord[]> {
  const [asr, audio] = await Promise.all([loadTranscriber(), decodeMono16k(file)]);
  const bounds = [0, ...pauseCuts(audio, SAMPLE_RATE), audio.length];
  const words: HeardWord[] = [];
  for (let index = 0; index + 1 < bounds.length; index++) {
    const offsetMs = (bounds[index] / SAMPLE_RATE) * 1000;
    const segmentMs = ((bounds[index + 1] - bounds[index]) / SAMPLE_RATE) * 1000;
    const output = await asr(audio.subarray(bounds[index], bounds[index + 1]), {
      language: language === "id" ? "indonesian" : "english",
      task: "transcribe",
      return_timestamps: "word",
    });
    const corrected = (seconds: number) => Math.round(offsetMs + Math.max(0, seconds * 1000 - MODEL_LAG_MS));
    for (const chunk of output.chunks ?? []) {
      // Tipe library menyebut [number, number], tapi kata terakhir bisa tanpa waktu akhir (null).
      const end: number | null = chunk.timestamp[1];
      words.push({
        text: chunk.text.trim(),
        startMs: corrected(chunk.timestamp[0]),
        endMs: end === null ? Math.round(offsetMs + segmentMs) : corrected(end),
      });
    }
  }
  return words;
}

function editDistance(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    previous = current;
  }
  return previous[b.length];
}

/** 0 = sama persis, 1 = sama sekali berbeda. */
function mismatch(a: string, b: string): number {
  if (a === b) return 0;
  const longest = Math.max(a.length, b.length);
  return longest === 0 ? 0 : editDistance(a, b) / longest;
}

/**
 * Cocokkan kata naskah dengan kata yang terdengar (urutan dijaga) dan ambil waktunya. Kata naskah yang tidak
 * punya pasangan (ASR melewatkan/menggabung kata) → null; pemanggil mengisinya dari tetangga.
 */
export function alignWords(script: string[], heard: HeardWord[]): Array<TokenTime | null> {
  const a = script.map(normalizeWord);
  const b = heard.map((word) => normalizeWord(word.text));
  const rows = a.length + 1;
  const cols = b.length + 1;
  const cost = new Float64Array(rows * cols);
  // 0 = diagonal (pasangan), 1 = lewati kata naskah, 2 = lewati kata terdengar
  const move = new Uint8Array(rows * cols);
  // Token naskah tanpa huruf/angka (mis. "—") tidak diucapkan: melewatinya gratis.
  const skipScript = (i: number) => (a[i] === "" ? 0 : GAP_COST);
  for (let i = 1; i < rows; i++) {
    cost[i * cols] = cost[(i - 1) * cols] + skipScript(i - 1);
    move[i * cols] = 1;
  }
  for (let j = 1; j < cols; j++) {
    cost[j] = cost[j - 1] + GAP_COST;
    move[j] = 2;
  }
  for (let i = 1; i < rows; i++) {
    for (let j = 1; j < cols; j++) {
      const pair = a[i - 1] === "" ? Number.POSITIVE_INFINITY : cost[(i - 1) * cols + j - 1] + mismatch(a[i - 1], b[j - 1]);
      const dropScript = cost[(i - 1) * cols + j] + skipScript(i - 1);
      const dropHeard = cost[i * cols + j - 1] + GAP_COST;
      const best = Math.min(pair, dropScript, dropHeard);
      cost[i * cols + j] = best;
      move[i * cols + j] = best === pair ? 0 : best === dropScript ? 1 : 2;
    }
  }
  const times: Array<TokenTime | null> = script.map(() => null);
  let i = a.length;
  let j = b.length;
  while (i > 0 || j > 0) {
    const step = move[i * cols + j];
    if (step === 0) {
      times[i - 1] = { startMs: heard[j - 1].startMs, endMs: heard[j - 1].endMs };
      i--;
      j--;
    } else if (step === 1) i--;
    else j--;
  }
  return times;
}

export async function alignNarration(
  file: string,
  tokens: NarrationToken[],
  language: "id" | "en",
): Promise<Array<TokenTime | null>> {
  log.step("Menyelaraskan narasi dengan teks (Whisper, lokal)...");
  const heard = await transcribeWords(file, language);
  return alignWords(
    tokens.map((token) => token.text),
    heard,
  );
}

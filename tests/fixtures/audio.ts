import fs from "node:fs";
import path from "node:path";
import type { VoiceChoice } from "../../src/pipeline/voice/choice";
import type { Synthesizer } from "../../src/pipeline/voice/synthesize";

// Rekaman palsu: hening, satu nada per kata (dipisah jeda pendek), lalu hening panjang di akhir.
const RATE = 24_000;
export const LEAD_MS = 300;
export const WORD_MS = 200;
const PAUSE_MS = 60;
const TAIL_MS = 400;
export const wordStart = (index: number) => LEAD_MS + index * (WORD_MS + PAUSE_MS);

/** WAV 16-bit mono berisi nada 440 Hz untuk setiap kata. */
export function writeToneWav(file: string, words: number, amplitude: number): void {
  const totalMs = wordStart(words - 1) + WORD_MS + TAIL_MS;
  const data = Buffer.alloc(Math.round((totalMs / 1000) * RATE) * 2);
  for (let word = 0; word < words; word++) {
    const from = Math.round((wordStart(word) / 1000) * RATE);
    const to = Math.round(((wordStart(word) + WORD_MS) / 1000) * RATE);
    for (let i = from; i < to; i++) data.writeInt16LE(Math.round(amplitude * 32767 * Math.sin((2 * Math.PI * 440 * i) / RATE)), i * 2);
  }
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + data.length, 4);
  header.write("WAVEfmt ", 8, "ascii");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(RATE, 24);
  header.writeUInt32LE(RATE * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(data.length, 40);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.concat([header, data]));
}

type FakeOptions = {
  amplitude?: (text: string) => number;
  /** Pesan error kalau request ini harus gagal. */
  fail?: (choice: VoiceChoice, text: string) => string | null;
};

/** TTS palsu tanpa jaringan: WAV nada per kata plus timing per kata (seperti Edge/ElevenLabs). */
export function fakeSynth({ amplitude = () => 0.5, fail = () => null }: FakeOptions = {}) {
  const calls: Array<{ choice: VoiceChoice; text: string }> = [];
  const synth: Synthesizer = async (choice, text, dir) => {
    calls.push({ choice, text });
    const failure = fail(choice, text);
    if (failure) throw new Error(failure);
    const words = [...text.matchAll(/\S+/g)];
    writeToneWav(path.join(dir, "audio.wav"), words.length, amplitude(text));
    const spans = words.map((match, index) => ({
      charStart: match.index,
      charEnd: match.index + match[0].length,
      startMs: wordStart(index),
      endMs: wordStart(index) + WORD_MS,
    }));
    return { file: "audio.wav", spans };
  };
  return { synth, calls };
}

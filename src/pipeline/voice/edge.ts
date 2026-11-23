import fs from "node:fs";
import path from "node:path";
import { MsEdgeTTS, OUTPUT_FORMAT } from "msedge-tts";
import type { AppConfig } from "../../core/config";
import { log } from "../../core/log";
import type { TimedSpan } from "./narration";
import type { Synthesis } from "./provider";

type BoundaryEntry = { Type: string; Data: { Offset: number; Duration: number; text: { Text: string } } };

/** Satuan offset Edge TTS = 100 ns. */
const TICKS_PER_MS = 10_000;

function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/**
 * Edge mengembalikan kata yang diucapkan secara berurutan (tanpa tanda baca dan tanpa posisi karakter),
 * jadi tiap kata dicari maju dari posisi kata sebelumnya di teks narasi.
 */
export function spansFromBoundaries(text: string, boundaries: BoundaryEntry[]): TimedSpan[] {
  const haystack = text.toLocaleLowerCase();
  const spans: TimedSpan[] = [];
  let cursor = 0;
  for (const entry of boundaries) {
    if (entry.Type !== "WordBoundary") continue;
    const word = entry.Data.text.Text;
    const at = haystack.indexOf(word.toLocaleLowerCase(), cursor);
    if (at < 0) continue;
    cursor = at + word.length;
    spans.push({
      charStart: at,
      charEnd: cursor,
      startMs: Math.round(entry.Data.Offset / TICKS_PER_MS),
      endMs: Math.round((entry.Data.Offset + entry.Data.Duration) / TICKS_PER_MS),
    });
  }
  return spans;
}

/** Microsoft Edge Read Aloud: gratis, tanpa API key, timing kata dari layanan. */
export async function synthesizeEdge(text: string, dir: string, config: AppConfig): Promise<Synthesis> {
  const { name, rate, pitch } = config.voice.edge;
  // Voice multilingual perlu diberi tahu bahasanya supaya tidak menebak dari teks.
  const voiceLocale = /Multilingual/i.test(name) ? (config.account.language === "id" ? "id-ID" : "en-US") : undefined;
  for (let attempt = 1; ; attempt++) {
    const tts = new MsEdgeTTS({ connectionTimeoutMs: 20_000, synthesisTimeoutMs: 90_000 });
    try {
      await tts.setMetadata(name, OUTPUT_FORMAT.AUDIO_24KHZ_96KBITRATE_MONO_MP3, {
        wordBoundaryEnabled: true,
        ...(voiceLocale ? { voiceLocale } : {}),
      });
      const { audioFilePath, metadataFilePath } = await tts.toFile(dir, escapeXml(text), { rate, pitch });
      if (!metadataFilePath || fs.statSync(audioFilePath).size === 0) throw new Error("audio/timing kosong");
      const { Metadata } = JSON.parse(fs.readFileSync(metadataFilePath, "utf8")) as { Metadata: BoundaryEntry[] };
      fs.rmSync(metadataFilePath, { force: true });
      return { file: path.basename(audioFilePath), spans: spansFromBoundaries(text, Metadata) };
    } catch (error) {
      if (attempt >= 3) throw new Error(`Edge TTS (${name}) gagal: ${(error as Error).message}`);
      log.warn(`Edge TTS gagal (percobaan ${attempt}): ${(error as Error).message} — mencoba ulang...`);
    } finally {
      tts.close();
    }
  }
}

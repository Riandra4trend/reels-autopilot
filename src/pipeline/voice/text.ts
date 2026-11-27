import crypto from "node:crypto";
import type { AppConfig } from "../../core/config";
import type { VideoScript } from "../../shared/script-schema";
import { closingLine, ctaLine } from "../cta";

/** Simbol yang sering terbaca aneh oleh TTS. Claude sudah diminta menghindarinya; ini jaring pengaman. */
export function speakable(text: string, language: "id" | "en"): string {
  return text
    .replace(/(\d)\s*%/g, `$1${language === "id" ? " persen" : " percent"}`)
    .replace(/\s*&\s*/g, language === "id" ? " dan " : " and ")
    .replace(/[#*_~`<>]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Tulis kata/frasa kunci dengan huruf kapital: Gemini TTS memberi tekanan pada kata kapital, jadi nadanya naik di kata
 * penting seperti narator patokan. Hanya kata utuh yang diubah; frasa terpanjang didahulukan.
 */
export function emphasize(text: string, keywords: readonly string[]): string {
  let result = text;
  for (const keyword of [...keywords].sort((a, b) => b.length - a.length)) {
    const phrase = keyword.trim();
    if (!phrase) continue;
    const pattern = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(phrase)}(?![\\p{L}\\p{N}])`, "giu");
    result = result.replace(pattern, (match) => match.toLocaleUpperCase("id"));
  }
  return result;
}

/**
 * Teks yang dibacakan untuk satu video: badan narasi per scene (scene penutup hanya kalimat "Selamat, …") dan ajakan
 * follow dari config yang dibacakan terpisah di akhir (atau diganti slogan tetap).
 */
export type NarrationText = { scenes: string[]; keywords: string[][]; cta: string };

/** Naskah boleh sudah berisi ajakan follow (script.json video) atau belum (naskah tahap 1). */
export function narrationText(script: VideoScript, config: AppConfig): NarrationText {
  const language = config.account.language;
  const lastIndex = script.scenes.length - 1;
  const hasCta = script.scenes[lastIndex]?.type === "cta";
  return {
    scenes: script.scenes.map((scene, index) =>
      speakable(hasCta && index === lastIndex ? closingLine(scene.voiceover, config) : scene.voiceover, language),
    ),
    keywords: script.scenes.map((scene) => scene.keywords),
    cta: hasCta ? speakable(ctaLine(config, true), language) : "",
  };
}

/** Sidik teks yang dibacakan: take yang sidiknya beda dari naskah sekarang sudah basi. */
export function narrationFingerprint(text: NarrationText): string {
  return crypto.createHash("sha256").update(JSON.stringify([text.scenes, text.cta])).digest("hex").slice(0, 16);
}

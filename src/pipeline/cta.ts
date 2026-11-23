import type { AppConfig } from "../core/config";
import type { VideoScript } from "../shared/script-schema";

/** "@fakta.kecil_id" -> "fakta titik kecil id" supaya TTS tidak membaca simbol. */
export function spokenHandle(config: AppConfig): string {
  if (config.account.handleSpoken) return config.account.handleSpoken;
  const dot = config.account.language === "id" ? " titik " : " dot ";
  return config.account.handle.replace(/^@/, "").replace(/\./g, dot).replace(/_/g, " ").replace(/\s+/g, " ").trim();
}

/** Kalimat ajakan follow dari config; versi lisan memakai handle yang bisa diucapkan. */
export function ctaLine(config: AppConfig, spoken: boolean): string {
  return config.account.cta.replaceAll("{handle}", spoken ? spokenHandle(config) : config.account.handle);
}

const comparable = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const countWords = (text: string) => text.split(/\s+/).filter(Boolean).length;

/** Kalimat penutup naskah ("Selamat, kamu udah bikin …") tanpa ajakan follow apa pun yang ikut ditulis model. */
export function closingLine(voiceover: string, config: AppConfig): string {
  const cta = comparable(ctaLine(config, true));
  return voiceover
    .split(/(?<=[.!?])\s+/)
    .filter((sentence) => !/\bfollow\b/i.test(sentence) && !cta.includes(comparable(sentence)))
    .join(" ")
    .trim();
}

/**
 * Scene terakhir = kalimat penutup buatan Claude + ajakan follow standar dari config (voiceover),
 * dan kartu follow menampilkan kalimat pertanyaannya.
 */
export function applyStandardCta(script: VideoScript, config: AppConfig): VideoScript {
  const last = script.scenes.at(-1);
  if (!last || last.type !== "cta") return script;
  const voiceover = [closingLine(last.voiceover, config), ctaLine(config, true)].filter(Boolean).join(" ");
  const question = ctaLine(config, false).split(/(?<=\?)\s+/)[0];
  return {
    ...script,
    scenes: [...script.scenes.slice(0, -1), { ...last, voiceover, text: question.slice(0, 70) }],
  };
}

/**
 * Indeks kata pertama ajakan follow di voiceover scene terakhir (setelah `applyStandardCta`): kartu follow
 * muncul tepat saat kata itu diucapkan, sesudah kalimat penutup.
 */
export function followWordIndex(script: VideoScript, config: AppConfig): number {
  const last = script.scenes.at(-1);
  if (!last || last.type !== "cta") return 0;
  return Math.max(0, countWords(last.voiceover) - countWords(ctaLine(config, true)));
}

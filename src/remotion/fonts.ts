import { loadFont as loadJakarta } from "@remotion/google-fonts/PlusJakartaSans";
import { getInfo as getEmojiInfo, loadFont as loadEmoji } from "@remotion/google-fonts/NotoColorEmoji";

const jakarta = loadJakarta("normal", { weights: ["600", "800"], subsets: ["latin"] });

export const EMOJI_FAMILY = "Noto Color Emoji";
export const FONT_STACK = `"${jakarta.fontFamily}", "${EMOJI_FAMILY}", sans-serif`;
export const EMOJI_STACK = `"${EMOJI_FAMILY}", sans-serif`;

type Range = [number, number];

const emojiInfo = getEmojiInfo();
const emojiChunks: { key: string; ranges: Range[] }[] = Object.entries(emojiInfo.unicodeRanges).map(
  ([key, value]) => ({
    key,
    ranges: value.split(",").map((part): Range => {
      const [lo, hi] = part.trim().replace(/^U\+/i, "").split("-");
      const start = parseInt(lo, 16);
      return [start, hi ? parseInt(hi, 16) : start];
    }),
  }),
);

/** Emoji yang dipakai komponen UI di luar naskah. */
const UI_EMOJI = "🔖📤💬🎉📊";

/**
 * Muat hanya potongan (unicode-range chunk) Noto Color Emoji yang dibutuhkan teks.
 * Angka, `#`, `*`, ZWJ dan variation selector diabaikan: ditangani PlusJakartaSans / bukan penentu chunk.
 */
export const loadEmojiFor = (text: string): void => {
  const needed = new Set<string>();
  for (const ch of text + UI_EMOJI) {
    const cp = ch.codePointAt(0) ?? 0;
    if (cp < 0x2100 || cp === 0xfe0f) continue;
    for (const chunk of emojiChunks) {
      if (chunk.ranges.some(([lo, hi]) => cp >= lo && cp <= hi)) needed.add(chunk.key);
    }
  }
  if (needed.size === 0) return;
  loadEmoji("normal", {
    weights: ["400"],
    // Kunci chunk "[n]" valid di runtime (resolveFontSubsetKeys), tapi tipe paket hanya mengenal "emoji".
    subsets: [...needed] as unknown as "emoji"[],
  });
};

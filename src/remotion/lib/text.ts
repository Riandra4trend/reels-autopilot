/** Perkiraan lebar karakter (dalam em) untuk Plus Jakarta Sans tebal; sengaja sedikit konservatif. */
const charWidth = (ch: string): number => {
  const cp = ch.codePointAt(0) ?? 0;
  if (ch === " ") return 0.28;
  if (cp >= 0x2100) return cp === 0xfe0f || cp === 0x200d ? 0 : 1.2;
  if ("iljI.,:;'!|`".includes(ch)) return 0.3;
  if ("ftr()[]\"-".includes(ch)) return 0.42;
  if ("mwMW%@".includes(ch)) return 0.92;
  if (ch >= "A" && ch <= "Z") return 0.72;
  if (ch >= "0" && ch <= "9") return 0.64;
  return 0.6;
};

export const textWidthEm = (text: string): number => {
  let w = 0;
  for (const ch of text) w += charWidth(ch);
  return w;
};

/** Jumlah baris hasil word-wrap serakah; Infinity bila ada kata yang lebih lebar dari `width`. */
const countLines = (text: string, fontSize: number, width: number): number => {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const space = charWidth(" ") * fontSize;
  let lines = 1;
  let current = 0;
  for (const word of words) {
    const w = textWidthEm(word) * fontSize;
    if (w > width) return Infinity;
    if (current === 0) current = w;
    else if (current + space + w <= width) current += space + w;
    else {
      lines += 1;
      current = w;
    }
  }
  return lines;
};

export type FitOptions = { width: number; maxLines: number; max: number; min: number };

/** Ukuran font terbesar (kelipatan 2px) di [min, max] yang muat dalam `maxLines` baris. */
export const fitFontSize = (text: string, { width, maxLines, max, min }: FitOptions): number => {
  for (let size = max; size > min; size -= 2) {
    if (countLines(text, size, width) <= maxLines) return size;
  }
  return min;
};

export type Segment = { text: string; highlighted: boolean };

/** Rentang karakter yang di-highlight (case-insensitive substring; frasa yang tidak ditemukan diabaikan). */
const highlightMask = (text: string, highlights: readonly string[]): boolean[] => {
  const mask = new Array<boolean>(text.length).fill(false);
  const lower = text.toLocaleLowerCase();
  for (const raw of highlights) {
    const needle = raw.trim().toLocaleLowerCase();
    if (!needle) continue;
    let from = 0;
    for (;;) {
      const idx = lower.indexOf(needle, from);
      if (idx < 0) break;
      for (let i = idx; i < idx + needle.length; i++) mask[i] = true;
      from = idx + needle.length;
    }
  }
  return mask;
};

/** Teks dipecah per kata; tiap kata berisi segmen highlight / biasa. */
export const splitWords = (text: string, highlights: readonly string[] = []): Segment[][] => {
  const mask = highlightMask(text, highlights);
  const words: Segment[][] = [];
  const re = /\S+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const segments: Segment[] = [];
    for (let i = 0; i < m[0].length; i++) {
      const highlighted = mask[m.index + i];
      const last = segments[segments.length - 1];
      if (last && last.highlighted === highlighted) last.text += m[0][i];
      else segments.push({ text: m[0][i], highlighted });
    }
    words.push(segments);
  }
  return words;
};

export type TermSplit = { before: string; term: string; after: string };

/**
 * Letak istilah kunci pada judul header: bila `term` ada di dalam `title` (tanpa beda kapital) bagian itu yang
 * dikotaki, termasuk "!"/"?" yang menempel; kalau tidak, kotak ditempel setelah judul.
 */
export const splitTerm = (title: string, term: string): TermSplit => {
  const needle = term.trim();
  if (!needle) return { before: title, term: "", after: "" };
  const at = title.toLowerCase().indexOf(needle.toLowerCase());
  if (at < 0) return { before: title ? `${title} ` : "", term: needle, after: "" };
  let end = at + needle.length;
  while (end < title.length && "!?".includes(title[end])) end++;
  return { before: title.slice(0, at), term: title.slice(at, end), after: title.slice(end) };
};

export const formatNumber = (value: number, locale: string, decimals: number): string =>
  new Intl.NumberFormat(locale, { minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(value);

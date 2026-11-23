/** Batas judul YouTube (karakter / code point). */
export const YOUTUBE_TITLE_MAX = 100;
/** Batas deskripsi YouTube dalam byte UTF-8. */
export const YOUTUBE_DESCRIPTION_MAX_BYTES = 5000;
/** Batas total tag: jumlah panjang semua tag + koma pemisah. */
export const YOUTUBE_TAGS_MAX = 500;

const FALLBACK_TITLE = "Video baru";
const SHORTS_TAG = "#shorts";
const HAS_SHORTS = /#shorts(?![\p{L}\p{N}_])/iu;
const HASHTAG = /#[\p{L}\p{N}_]+/gu;

function buildTitle(raw: string): string {
  const clean = raw.replace(/[<>]/g, "").replace(/\s+/g, " ").trim();
  const chars = [...clean];
  if (chars.length === 0) return FALLBACK_TITLE;
  if (chars.length <= YOUTUBE_TITLE_MAX) return clean;
  // Sisakan 1 karakter untuk "…"; potong di batas kata kalau kata terakhir terpotong.
  const head = chars.slice(0, YOUTUBE_TITLE_MAX - 1).join("");
  const atWord = chars[YOUTUBE_TITLE_MAX - 1] === " " ? head : head.replace(/\s+\S*$/, "");
  const cut = [...atWord].length >= YOUTUBE_TITLE_MAX / 2 ? atWord : head;
  return `${cut.replace(/[\s,;:.\-–—]+$/u, "") || head}…`;
}

function buildDescription(caption: string): string {
  const body = caption.replace(/[<>]/g, "").trim();
  const suffix = body ? `\n\n${SHORTS_TAG}` : SHORTS_TAG;
  const full = HAS_SHORTS.test(body) ? body : `${body}${suffix}`;
  if (Buffer.byteLength(full, "utf8") <= YOUTUBE_DESCRIPTION_MAX_BYTES) return full;

  // Terlalu panjang: potong isi caption (per code point, tidak memotong karakter multi-byte), baris #shorts tetap ada.
  let budget = YOUTUBE_DESCRIPTION_MAX_BYTES - Buffer.byteLength(`…${suffix}`, "utf8");
  let truncated = "";
  for (const char of body) {
    budget -= Buffer.byteLength(char, "utf8");
    if (budget < 0) break;
    truncated += char;
  }
  const shortened = `${truncated.trimEnd()}…`;
  return HAS_SHORTS.test(shortened) ? shortened : `${shortened}${suffix}`;
}

function buildTags(caption: string): string[] {
  const tags: string[] = [];
  const seen = new Set<string>(["shorts"]);
  let used = 0;
  for (const match of caption.matchAll(HASHTAG)) {
    const tag = match[0].slice(1);
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    // Total = jumlah panjang tag + (jumlah tag - 1) pemisah.
    const cost = [...tag].length + (tags.length > 0 ? 1 : 0);
    if (used + cost > YOUTUBE_TAGS_MAX) break;
    seen.add(key);
    tags.push(tag);
    used += cost;
  }
  return tags;
}

/**
 * Judul, deskripsi, dan tag YouTube Shorts dari judul video + caption (fungsi murni):
 * - judul: spasi dirapikan, tanpa `<` `>`, maks 100 karakter (dipotong di batas kata + "…"), kosong → "Video baru";
 * - deskripsi: caption tanpa `<` `>`, ditambah "#shorts" kalau belum ada, maks 5000 byte UTF-8;
 * - tag: hashtag caption tanpa "#", unik (tanpa beda huruf besar/kecil), tanpa "shorts", total maks 500 karakter.
 */
export function buildYouTubeMetadata(input: { title: string; caption: string }): {
  title: string;
  description: string;
  tags: string[];
} {
  return { title: buildTitle(input.title), description: buildDescription(input.caption), tags: buildTags(input.caption) };
}

import { z } from "zod";

/**
 * Video referensi: Reel Instagram (bahasa apa pun) yang dijadikan bahan naskah. Isinya dibaca sekali saat naskah
 * ditulis (lihat inspiration-fetch.ts), lalu Claude menulis versi kita sendiri dalam format "bikin dari nol".
 */

export const SceneSchema = z.object({ atSec: z.number().min(0), visual: z.string() });

export const InspirationSchema = z.object({
  /** Link baku, mis. https://www.instagram.com/reel/<kode>/ */
  url: z.string(),
  /** Username pembuatnya (tanpa @). */
  author: z.string().nullable(),
  authorName: z.string().nullable(),
  caption: z.string(),
  postedAt: z.string().nullable(),
  durationSec: z.number().nullable(),
  /** Bahasa ucapan (kode ISO 639-1); null = tanpa narasi (mis. hanya musik). */
  language: z.string().nullable(),
  transcript: z.string(),
  /** Transkrip dalam bahasa akun; null kalau bahasanya sudah sama atau tidak tersedia. */
  translation: z.string().nullable(),
  onScreenText: z.array(z.string()),
  scenes: z.array(SceneSchema),
  summary: z.string(),
  keyPoints: z.array(z.string()),
  /** gemini = video ditonton (suara + gambar); whisper = hanya suara, ditranskripsi lokal. */
  analyzer: z.enum(["gemini", "whisper"]),
  fetchedAt: z.string(),
});
export type Inspiration = z.infer<typeof InspirationSchema>;

// ---------- link ----------

const HOSTS = new Set(["instagram.com", "www.instagram.com", "m.instagram.com", "instagr.am", "www.instagr.am"]);
const KINDS: Record<string, string> = { reel: "reel", reels: "reel", p: "p", tv: "tv" };

/**
 * Link Reel/postingan Instagram dalam bentuk baku (tanpa parameter berbagi seperti `igsh`); null kalau bukan link
 * video Instagram yang dikenali. Bentuk yang diterima: /reel/<kode>, /reels/<kode>, /p/<kode>, /tv/<kode>, dan
 * /<username>/reel/<kode>.
 */
export function parseInstagramUrl(input: string): string | null {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return null;
  }
  if (!/^https?:$/.test(url.protocol) || !HOSTS.has(url.hostname.toLowerCase())) return null;
  const parts = url.pathname.split("/").filter(Boolean);
  const at = parts.findIndex((part) => KINDS[part.toLowerCase()] !== undefined);
  const code = parts[at + 1] ?? "";
  if (at < 0 || at > 1 || !/^[A-Za-z0-9_-]{8,}$/.test(code)) return null;
  return `https://www.instagram.com/${KINDS[parts[at].toLowerCase()]}/${code}/`;
}

const URL_IN_TEXT = /https?:\/\/(?:www\.|m\.)?(?:instagram\.com|instagr\.am)\/\S+/i;

/**
 * Pisahkan link Instagram dari teks ide (antrian ide, kolom ide, argumen CLI): sisanya tetap jadi ide/arahan.
 * Teks tanpa link Instagram yang valid dikembalikan apa adanya.
 */
export function splitInspiration(text: string): { idea: string; url: string | null } {
  const match = URL_IN_TEXT.exec(text);
  const url = match ? parseInstagramUrl(match[0].replace(/[),.;!?]+$/, "")) : null;
  if (!match || !url) return { idea: text.trim(), url: null };
  const rest = `${text.slice(0, match.index)} ${text.slice(match.index + match[0].length)}`;
  return { idea: rest.replace(/[ \t]{2,}/g, " ").replace(/[ \t]+$/gm, "").trim(), url };
}

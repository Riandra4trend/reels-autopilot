import fs from "node:fs";
import path from "node:path";
import { type AppConfig, loadConfig, updateConfigFile } from "../core/config";
import { readJsonFile, writeJsonFile } from "../core/files";
import { log } from "../core/log";
import { openInBrowser } from "../core/open";
import { paths } from "../core/paths";
import { synthesizeEdge } from "../pipeline/voice/edge";
import {
  type ElevenLabsVoice,
  findSimilarElevenLabsVoices,
  listElevenLabsVoices,
  type SimilarVoice,
  synthesizeElevenLabs,
} from "../pipeline/voice/elevenlabs";
import { designGeminiVoice, type GeminiVoice, listGeminiVoices, synthesizeGemini } from "../pipeline/voice/gemini";
import { emphasize, speakable } from "../pipeline/voice/index";
import { resolveVoiceProvider, type Synthesis, type VoiceProviderId, voiceLabel } from "../pipeline/voice/provider";

const SAMPLE_TEXT = {
  id: "Kalau kamu gali lubang sampai keluar air, kamu udah punya sumur. Tapi dinding tanahnya longsor, airnya jadi keruh kayak kopi susu. Jadi dindingnya kamu lapisi cincin beton. Ini namanya buis beton. Selamat, kamu udah bikin sumur yang nggak ambruk!",
  en: "If you dig a hole until water shows up, you already have a well. But the dirt walls cave in and your water looks like chocolate milk. So you line the walls with concrete rings. This is called a well casing. Congrats, you just built a well that stays up!",
} as const;
/** Kata kunci naskah contoh: diberi tekanan saat dibacakan Gemini, sama seperti kata kunci naskah video. */
const SAMPLE_KEYWORDS = {
  id: ["sumur", "longsor", "kopi susu", "cincin beton", "buis beton"],
  en: ["well", "cave in", "chocolate milk", "concrete rings", "well casing"],
} as const;

// en-US-AndrewMultilingualNeural sengaja tidak ada: untuk teks Indonesia layanannya sering memutus stream di tengah.
const EDGE_VOICES = [
  { name: "en-AU-WilliamMultilingualNeural", note: "pria, multilingual" },
  { name: "en-US-BrianMultilingualNeural", note: "pria, santai, multilingual" },
  { name: "de-DE-FlorianMultilingualNeural", note: "pria, multilingual" },
  { name: "fr-FR-RemyMultilingualNeural", note: "pria, multilingual" },
  { name: "en-US-AvaMultilingualNeural", note: "wanita, multilingual" },
  { name: "en-US-EmmaMultilingualNeural", note: "wanita, multilingual" },
  { name: "id-ID-ArdiNeural", note: "pria, suara Indonesia standar, default versi awal aplikasi ini" },
  { name: "id-ID-GadisNeural", note: "wanita, suara Indonesia standar" },
];

const GEMINI_VOICES = [
  { name: "Achird", note: "ramah" },
  { name: "Puck", note: "ceria" },
  { name: "Charon", note: "informatif" },
  { name: "Sulafat", note: "hangat" },
];
/** Jumlah suara regional (penutur asli bahasa akun) dari Extended Voice Library yang ikut diaudisi. */
const GEMINI_REGIONAL_VOICES = 4;
/** Batas voice ElevenLabs yang diaudisi sekaligus: tiap contoh memakai ±250 kredit akunmu. */
const ELEVENLABS_AUDITION_LIMIT = 6;
/** Suara Voice Library yang diambil per potongan patokan. */
const SIMILAR_PER_REFERENCE = 5;
const AUDIO_EXTENSIONS = new Set([".mp3", ".m4a", ".aac", ".wav", ".ogg"]);

/**
 * "Sedikit lebih asik" dari patokan: ElevenLabs dibuat lebih ekspresif (stability lebih rendah, style lebih tinggi),
 * Gemini diberi arahan gaya yang lebih ceria. Ikut tersimpan saat suaranya dipilih.
 */
const LIVELY_ELEVENLABS = { stability: 0.3, style: 0.45 };
const LIVELY_GEMINI_STYLE = "upbeat, playful, punchy";
/**
 * Variasi warna suara untuk Voice Design Gemini. Intonasinya sama (voice.target.delivery, ditiru dari patokan),
 * warna suaranya sengaja beda dari patokan. Hasilnya dibandingkan dengan telinga.
 */
const DESIGN_VARIANTS = [
  { label: "hangat", extra: "" },
  { label: "lebih cerah", extra: "Make him sound a little younger and brighter." },
  { label: "lebih berkarakter", extra: "Give his voice a bit more texture, like a fun radio host." },
];

const LINKS = {
  elevenLabsLibrary: "https://elevenlabs.io/app/voice-library",
  elevenLabsPricing: "https://elevenlabs.io/pricing",
  aiStudioSpeech: "https://aistudio.google.com/generate-speech",
  aiStudioKey: "https://aistudio.google.com/apikey",
};

/** Halaman audisi suara (npm run voice); dashboard web menyajikannya di /audisi/. */
export const AUDITION_DIR = path.join(paths.output, "_audisi-suara");
/** Daftar suara di halaman audisi terakhir, untuk `npm run voice -- pakai <nomor>`. */
const CHOICES_FILE = path.join(AUDITION_DIR, "pilihan.json");

const localeOf = (config: AppConfig) => (config.account.language === "id" ? "id-ID" : "en-US");

/** Potongan `voice` di reels.config.json untuk memakai satu suara. */
type VoiceChoice = { provider: VoiceProviderId } & Partial<Record<VoiceProviderId, Record<string, unknown>>>;
type SavedChoice = { number: number; title: string; settings: VoiceChoice };

/** Suara bernomor di halaman audisi terakhir (ditampilkan di dashboard). */
export function savedVoiceChoices(): Array<{ number: number; title: string }> {
  return readJsonFile<SavedChoice[]>(CHOICES_FILE, []).map(({ number, title }) => ({ number, title }));
}

type Candidate = {
  provider: VoiceProviderId;
  title: string;
  settings: VoiceChoice;
  /** Contoh resmi dari penyedia suara: URL (ElevenLabs, diputar dari internet) atau audio WAV (Gemini Voice Design). */
  preview: { url: string } | { wav: Buffer } | null;
  /** Suara yang sedang dipakai untuk video. */
  active: boolean;
  synthesize: (text: string, dir: string) => Promise<Synthesis>;
};

type Row = { number: number; candidate: Candidate; file: string | null; previewFile: string | null; error: string | null };

type Mode = "semua" | "mirip";

/** Suara regional Gemini untuk bahasa akun; daftar kosong (plus peringatan) kalau library tidak bisa dibaca. */
async function regionalGeminiVoices(config: AppConfig): Promise<GeminiVoice[]> {
  try {
    return (await listGeminiVoices(localeOf(config))).slice(0, GEMINI_REGIONAL_VOICES);
  } catch (error) {
    log.warn(`Daftar suara regional Gemini tidak terbaca: ${(error as Error).message}`);
    return [];
  }
}

/**
 * Voice ElevenLabs yang diaudisi: yang dipilih di config dulu, lalu yang tersimpan di My Voices (bahasa akun
 * didahulukan), maksimal ELEVENLABS_AUDITION_LIMIT.
 */
async function savedElevenLabsVoices(config: AppConfig): Promise<ElevenLabsVoice[]> {
  const configured = config.voice.elevenlabs.voiceId;
  let saved: ElevenLabsVoice[] = [];
  try {
    saved = await listElevenLabsVoices();
  } catch (error) {
    log.warn(`Daftar suara ElevenLabs tidak terbaca: ${(error as Error).message}`);
  }
  const rank = (voice: ElevenLabsVoice) =>
    voice.id === configured ? 0 : voice.language.toLowerCase().startsWith(config.account.language) ? 1 : 2;
  const fromConfig: ElevenLabsVoice[] =
    configured && !saved.some((voice) => voice.id === configured)
      ? [{ id: configured, name: configured, category: "", language: "", description: "dari reels.config.json", previewUrl: null }]
      : [];
  return [...fromConfig, ...saved.toSorted((a, b) => rank(a) - rank(b))].slice(0, ELEVENLABS_AUDITION_LIMIT);
}

function elevenLabsCandidate(config: AppConfig, current: VoiceProviderId, voice: ElevenLabsVoice | SimilarVoice, lively: boolean): Candidate {
  const tuning = lively ? LIVELY_ELEVENLABS : {};
  const variant: AppConfig = { ...config, voice: { ...config.voice, elevenlabs: { ...config.voice.elevenlabs, ...tuning } } };
  return {
    provider: "elevenlabs",
    title: `ElevenLabs · ${voice.name}${voice.description ? ` (${voice.description})` : ""}`,
    settings: { provider: "elevenlabs", elevenlabs: { voiceId: voice.id, ...tuning } },
    preview: voice.previewUrl ? { url: voice.previewUrl } : null,
    active: current === "elevenlabs" && config.voice.elevenlabs.voiceId === voice.id,
    synthesize: (text, dir) => synthesizeElevenLabs(text, dir, variant, voice.id),
  };
}

function geminiCandidate(config: AppConfig, current: VoiceProviderId, title: string, voice: string, style: string, preview: Buffer | null): Candidate {
  const variant: AppConfig = { ...config, voice: { ...config.voice, gemini: { ...config.voice.gemini, voice, style } } };
  return {
    provider: "gemini",
    title,
    settings: { provider: "gemini", gemini: style === config.voice.gemini.style ? { voice } : { voice, style } },
    preview: preview ? { wav: preview } : null,
    active: current === "gemini" && config.voice.gemini.voice === voice,
    synthesize: (text, dir) =>
      synthesizeGemini(
        config.voice.gemini.emphasis ? emphasize(text, SAMPLE_KEYWORDS[config.account.language]) : text,
        dir,
        variant,
      ),
  };
}

/** Semua suara yang bisa dipakai sekarang: ElevenLabs (My Voices), Gemini (regional + unggulan), Edge. */
async function allCandidates(config: AppConfig): Promise<Candidate[]> {
  const current = resolveVoiceProvider(config);
  const list: Candidate[] = [];
  if (process.env.ELEVENLABS_API_KEY) {
    for (const voice of await savedElevenLabsVoices(config)) list.push(elevenLabsCandidate(config, current, voice, false));
  }
  if (process.env.GEMINI_API_KEY) {
    const regional = (await regionalGeminiVoices(config)).map((voice) => ({
      name: voice.id,
      note: `${voice.name}, ${voice.description}`.slice(0, 80),
    }));
    for (const voice of [...regional, ...GEMINI_VOICES]) {
      list.push(geminiCandidate(config, current, `Gemini · ${voice.name} (${voice.note})`, voice.name, config.voice.gemini.style, null));
    }
  }
  for (const voice of EDGE_VOICES) {
    const variant: AppConfig = { ...config, voice: { ...config.voice, edge: { ...config.voice.edge, name: voice.name } } };
    list.push({
      provider: "edge",
      title: `Edge · ${voice.name} (${voice.note})`,
      settings: { provider: "edge", edge: { name: voice.name } },
      preview: null,
      active: current === "edge" && config.voice.edge.name === voice.name,
      synthesize: (text, dir) => synthesizeEdge(text, dir, variant),
    });
  }
  return list;
}

const targetFiles = (config: AppConfig) =>
  config.voice.target.references.map((name) => path.join(paths.voiceRefDir, name)).filter((file) => fs.existsSync(file));

/**
 * Suara yang mirip patokan (voice.target), dibuat sedikit lebih ekspresif:
 * - ElevenLabs: suara Voice Library yang warnanya paling mirip tiap potongan patokan;
 * - Gemini: beberapa suara baru hasil Voice Design: intonasi patokan (delivery) dengan warna suara yang beda (timbre).
 * Bukan kloning: rekaman patokan hanya dipakai untuk mencari suara serupa di library.
 */
async function similarCandidates(config: AppConfig, problems: string[]): Promise<Candidate[]> {
  const { delivery, timbre } = config.voice.target;
  const references = targetFiles(config);
  if (!process.env.ELEVENLABS_API_KEY && !process.env.GEMINI_API_KEY) {
    throw new Error(
      `Mencari suara yang mirip patokan butuh GEMINI_API_KEY (gratis, ${LINKS.aiStudioKey}) dan/atau ELEVENLABS_API_KEY di .env. Isi salah satu, lalu jalankan lagi: npm run voice -- mirip`,
    );
  }
  if (references.length === 0 && !delivery && !timbre) {
    throw new Error(
      "Patokan suara belum diisi: voice.target.references (file di assets/voice-ref), voice.target.delivery (intonasi) dan voice.target.timbre (warna suara) di reels.config.json.",
    );
  }
  const current = resolveVoiceProvider(config);
  const list: Candidate[] = [];
  if (process.env.ELEVENLABS_API_KEY && references.length > 0) {
    const found = new Map<string, SimilarVoice>();
    for (const file of references) {
      log.step(`Mencari suara mirip "${path.parse(file).name}" di Voice Library ElevenLabs...`);
      try {
        for (const voice of await findSimilarElevenLabsVoices(file, SIMILAR_PER_REFERENCE)) {
          if (!found.has(voice.id)) found.set(voice.id, voice);
        }
      } catch (error) {
        problems.push(`Pencarian ElevenLabs untuk ${path.basename(file)}: ${(error as Error).message}`);
      }
    }
    for (const voice of [...found.values()].slice(0, ELEVENLABS_AUDITION_LIMIT)) {
      list.push(elevenLabsCandidate(config, current, voice, true));
    }
  }
  if (process.env.GEMINI_API_KEY && (delivery || timbre)) {
    for (const [index, variant] of DESIGN_VARIANTS.entries()) {
      const name = `Narator asik ${index + 1} (${variant.label})`;
      log.step(`Mendesain suara Gemini: ${name}...`);
      try {
        const designed = await designGeminiVoice({
          name,
          description: [timbre, variant.extra, delivery].filter(Boolean).join(" "),
          languageCode: localeOf(config),
          model: config.voice.gemini.model,
        });
        list.push(geminiCandidate(config, current, `Gemini · ${designed.name}`, designed.id, LIVELY_GEMINI_STYLE, designed.sample));
      } catch (error) {
        problems.push(`Voice Design Gemini (${variant.label}): ${(error as Error).message}`);
      }
    }
  }
  return list;
}

/** Salin potongan suara referensi (assets/voice-ref) ke folder halaman; kembalikan nama filenya. */
function stageReferences(dir: string, only: string[] | null): string[] {
  if (!fs.existsSync(paths.voiceRefDir)) return [];
  const files = fs
    .readdirSync(paths.voiceRefDir)
    .filter((file) => AUDIO_EXTENSIONS.has(path.extname(file).toLowerCase()) && (!only || only.includes(file)))
    .sort((a, b) => a.localeCompare(b));
  if (files.length === 0) return [];
  fs.mkdirSync(path.join(dir, "referensi"), { recursive: true });
  for (const file of files) fs.copyFileSync(path.join(paths.voiceRefDir, file), path.join(dir, "referensi", file));
  return files;
}

const escapeHtml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const link = (href: string, label: string) => `<a href="${escapeHtml(href)}" target="_blank" rel="noopener">${escapeHtml(label)}</a>`;

function rowHtml({ number, candidate, file, previewFile, error }: Row): string {
  const preview = candidate.preview
    ? `<p class="label">${"url" in candidate.preview ? "Contoh resmi dari ElevenLabs" : "Contoh dari Gemini saat suara ini dibuat"}:</p>
  <audio controls preload="none" src="${escapeHtml("url" in candidate.preview ? candidate.preview.url : (previewFile ?? ""))}"></audio>`
    : "";
  return `<section class="voice${candidate.active ? " active" : ""}">
  <h3><span class="num">${number}</span> ${escapeHtml(candidate.title)}${candidate.active ? ' <span class="badge">dipakai sekarang</span>' : ""}</h3>
  ${file ? `<p class="label">Membacakan naskah contoh:</p>\n  <audio controls preload="none" src="${escapeHtml(file)}"></audio>` : ""}
  ${preview}
  ${error ? `<p class="error">Gagal membacakan naskah: ${escapeHtml(error)}</p>` : ""}
  <p class="use">Pakai suara ini: <code>npm run voice -- pakai ${number}</code></p>
</section>`;
}

type PageView = {
  mode: Mode;
  text: string;
  current: string;
  /** Nama file referensi yang ditampilkan, dan yang jadi patokan (voice.target.references). */
  references: string[];
  targets: string[];
  rows: Row[];
  failed: string[];
  keys: { elevenlabs: boolean; gemini: boolean };
};

const rowsOf = (view: PageView, provider: VoiceProviderId) => view.rows.filter((row) => row.candidate.provider === provider);

function referencesSection(view: PageView): string {
  if (view.references.length === 0) return "";
  const intro =
    view.mode === "mirip"
      ? `<h2>Patokan</h2>\n<p>Suara yang kamu pilih sebagai patokan (<code>voice.target.references</code>). Yang ditiru dari patokan adalah intonasinya (cara bicara); warna suaranya sengaja dibuat sedikit beda supaya bukan meniru suara orang, dan pembawaannya sedikit lebih asik.</p>`
      : `<h2>Suara di video referensi</h2>\n<p>Potongan dari video yang kamu jadikan contoh (folder <code>assets/voice-ref</code>). Mau mencari suara yang sama atau mirip? Jalankan <code>npm run voice -- mirip</code>, atau buka ${link(LINKS.elevenLabsLibrary, "Voice Library ElevenLabs")} lalu seret salah satu file dari folder itu ke kolom pencariannya.</p>`;
  const clips = view.references
    .map(
      (file) => `<section class="voice ref">
  <h3>${escapeHtml(path.parse(file).name)}${view.targets.includes(file) ? ' <span class="badge target">patokan</span>' : ""}</h3>
  <audio controls preload="none" src="referensi/${encodeURIComponent(file)}"></audio>
</section>`,
    )
    .join("\n");
  return `${intro}\n${clips}`;
}

function elevenLabsSection(view: PageView): string {
  const rows = rowsOf(view, "elevenlabs");
  if (view.mode === "mirip") {
    if (!view.keys.elevenlabs) return "";
    return `<h2>ElevenLabs <small>(suara Voice Library yang warnanya paling mirip patokan)</small></h2>
<p>Suara orang lain yang warnanya mirip patokan, dibuat sedikit lebih ekspresif (stability ${LIVELY_ELEVENLABS.stability}, style ${LIVELY_ELEVENLABS.style}). Kalau ada yang terdengar persis sama dengan patokan, itu kemungkinan suara aslinya: pilih yang lain. Membacakan naskah lewat API perlu ${link(LINKS.elevenLabsPricing, "paket berbayar")}; contoh resminya tetap bisa diputar.</p>
${rows.map(rowHtml).join("\n")}`;
  }
  const intro = view.keys.elevenlabs
    ? rows.length > 0
      ? `<p>Suara yang tersimpan di My Voices akunmu (maks. ${ELEVENLABS_AUDITION_LIMIT}; tiap contoh memakai ±250 kredit). Tambah suara lain dari ${link(LINKS.elevenLabsLibrary, "Voice Library")} dengan tombol <b>+</b>, lalu jalankan <code>npm run voice</code> lagi.</p>`
      : `<p>Belum ada suara tersimpan di My Voices. Buka ${link(LINKS.elevenLabsLibrary, "Voice Library")}, klik <b>+</b> pada suara yang kamu suka, lalu jalankan <code>npm run voice</code> lagi.</p>`
    : `<ol class="howto">
  <li>Daftar, lalu buka ${link(LINKS.elevenLabsLibrary, "Voice Library")}. Pilih filter <b>Language: Indonesian</b> dan klik ▶ untuk mendengar contohnya (gratis). Ribuan suara, termasuk suara orang Indonesia.</li>
  <li>Suka satu suara? Klik <b>+</b> untuk menyimpannya ke My Voices.</li>
  <li>Supaya dipakai otomatis oleh aplikasi ini (lewat API) perlu ${link(LINKS.elevenLabsPricing, "paket berbayar")}: mulai Starter ±US$6/bulan, cukup untuk ±20 video 100 detik. Paket gratis tidak bisa memakai suara Voice Library lewat API dan tidak termasuk lisensi komersial.</li>
  <li>Buat API key di menu API Keys akun ElevenLabs, isi <code>ELEVENLABS_API_KEY</code> di <code>.env</code>, lalu jalankan <code>npm run voice</code> lagi: suara yang kamu simpan ikut membacakan naskah contoh di halaman ini.</li>
</ol>`;
  return `<h2>ElevenLabs <small>(yang dipakai skill Motion Format)</small></h2>\n${intro}\n${rows.map(rowHtml).join("\n")}`;
}

function geminiSection(view: PageView): string {
  const rows = rowsOf(view, "gemini");
  if (view.mode === "mirip") {
    if (!view.keys.gemini) return "";
    return `<h2>Gemini <small>(suara baru: intonasi patokan, warna suara beda)</small></h2>
<p>Tiap suara di bawah adalah suara baru milikmu (disimpan di project Gemini). Intonasinya dari <code>voice.target.delivery</code> (ditiru dari patokan), warna suaranya dari <code>voice.target.timbre</code> (sengaja beda), arahan gaya "${escapeHtml(LIVELY_GEMINI_STYLE)}", dan kata kunci diberi tekanan. Ubah teksnya di reels.config.json kalau kurang pas, lalu jalankan lagi.</p>
${rows.map(rowHtml).join("\n")}`;
  }
  const intro = view.keys.gemini
    ? `<p>Suara penutur asli Indonesia dari Extended Voice Library plus beberapa suara unggulan. Dengarkan suara lainnya di ${link(LINKS.aiStudioSpeech, "Google AI Studio")}, lalu tulis namanya di <code>voice.gemini.voice</code>.</p>`
    : `<ol class="howto">
  <li>Dengarkan semua suaranya di ${link(LINKS.aiStudioSpeech, "Google AI Studio → Generate speech")} (gratis, login akun Google). Ada suara unggulan seperti Achird dan Puck, juga suara penutur asli Indonesia.</li>
  <li>Buat API key gratis di ${link(LINKS.aiStudioKey, "aistudio.google.com/apikey")}, isi <code>GEMINI_API_KEY</code> di <code>.env</code>, lalu jalankan <code>npm run voice</code> lagi: beberapa suara Gemini ikut membacakan naskah contoh di halaman ini.</li>
  <li>Versi gratis punya batas pemakaian harian dan teksnya boleh dipakai Google untuk melatih produknya; versi berbayar ±US$0,02 per video 100 detik.</li>
</ol>`;
  return `<h2>Gemini TTS <small>(Google)</small></h2>\n${intro}\n${rows.map(rowHtml).join("\n")}`;
}

function edgeSection(view: PageView): string {
  if (view.mode === "mirip") return "";
  return `<h2>Edge <small>(Microsoft, gratis tanpa akun)</small></h2>
<p>Pilihannya sedikit dan paling terdengar seperti AI. Voice multilingual membaca Bahasa Indonesia dengan logat yang sedikit asing.</p>
${rowsOf(view, "edge").map(rowHtml).join("\n")}`;
}

function auditionPage(view: PageView): string {
  const problems =
    view.failed.length > 0
      ? `<h2>Gagal dibuat</h2><ul>${view.failed.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>`
      : "";
  const heading = view.mode === "mirip" ? "Suara yang mirip patokanmu" : "Pilih suara narator";
  return `<!doctype html>
<html lang="id">
<meta charset="utf-8">
<title>${heading} — Reels Autopilot</title>
<style>
  body { font: 16px/1.55 system-ui, sans-serif; max-width: 780px; margin: 40px auto; padding: 0 20px; color: #1b1b1b; background: #faf6ee; }
  h1 { font-size: 28px; margin-bottom: 8px; } h2 { font-size: 21px; margin: 34px 0 6px; } h2 small { font-weight: 400; color: #6b6355; font-size: 15px; }
  h3 { font-size: 16px; margin: 0 0 8px; }
  .explain { background: #fff; border: 1px solid #e4dccb; border-left: 5px solid #e8590c; border-radius: 12px; padding: 6px 18px; }
  section.voice { background: #fff; border: 1px solid #e4dccb; border-radius: 14px; padding: 14px 18px; margin: 12px 0; }
  section.voice.active { border: 2px solid #2b8a3e; }
  section.voice.ref { background: #f3f0ff; border-color: #d0c8f5; }
  .num { display: inline-block; min-width: 26px; text-align: center; background: #1b1b1b; color: #fff; border-radius: 8px; padding: 0 6px; margin-right: 4px; }
  .badge { background: #2b8a3e; color: #fff; border-radius: 99px; padding: 1px 10px; font-size: 13px; font-weight: 600; vertical-align: 2px; }
  .badge.target { background: #6741d9; }
  .label { margin: 8px 0 4px; font-size: 14px; color: #6b6355; } .error { color: #c92a2a; font-size: 14px; }
  .use { margin: 10px 0 0; font-size: 14px; } code { background: #f3eee2; padding: 1px 6px; border-radius: 6px; }
  audio { width: 100%; }
  blockquote { margin: 12px 0; padding: 8px 14px; border-left: 4px solid #2f6fed; background: #fff; }
  ol.howto li { margin: 6px 0; }
</style>
<h1>${heading}</h1>
<div class="explain">
  <p><b>Kenapa suaranya beda-beda?</b> Skill seperti Motion Format atau skill Remotion hanya mengajari Claude membuat videonya. Suaranya datang dari layanan pembuat suara (text-to-speech), dan tiap kreator memilih sendiri suara mana yang dipakai. Itu sebabnya nada dan "orangnya" berbeda di tiap video.</p>
  <p>Motion Format dan skill Remotion sama-sama memakai <b>ElevenLabs</b>. Aplikasi ini bisa memakai ElevenLabs, Gemini (Google), atau Edge (Microsoft, gratis).</p>
  <p>Suara untuk video sekarang: <b>${escapeHtml(view.current)}</b>.</p>
</div>
<p>Naskah contoh yang dibacakan:</p>
<blockquote>${escapeHtml(view.text)}</blockquote>
${referencesSection(view)}
${elevenLabsSection(view)}
${geminiSection(view)}
${edgeSection(view)}
${problems}
<h2>Cara memakai suara pilihanmu</h2>
<ol class="howto">
  <li>Jalankan <code>npm run voice -- pakai &lt;nomor&gt;</code> dengan nomor suara pilihanmu. Pengaturan suaranya langsung tersimpan di <code>reels.config.json</code>.</li>
  <li>Video berikutnya otomatis memakai suara itu.</li>
  <li>Video yang sudah jadi bisa dibacakan ulang dengan suara baru: <code>npm run revoice -- &lt;id video&gt;</code> (animasinya ikut menyesuaikan).</li>
</ol>
</html>
`;
}

export type AuditionOptions = { mode: Mode; text: string | undefined; open: boolean };

/**
 * `npm run voice [-- "teks"]`: semua suara yang bisa dipakai membacakan naskah contoh.
 * `npm run voice -- mirip`: suara yang mirip patokan (voice.target), sedikit lebih asik.
 * Hasilnya halaman output/_audisi-suara/index.html (bernomor, dibuka di browser kecuali `open` false) dan
 * pilihan.json untuk `npm run voice -- pakai <nomor>`.
 */
export async function runVoiceAudition({ mode, text: customText, open }: AuditionOptions): Promise<void> {
  const config = loadConfig();
  const text = speakable(customText?.trim() || SAMPLE_TEXT[config.account.language], config.account.language);
  const failed: string[] = [];
  const candidates = mode === "mirip" ? await similarCandidates(config, failed) : await allCandidates(config);

  fs.rmSync(AUDITION_DIR, { recursive: true, force: true });
  fs.mkdirSync(AUDITION_DIR, { recursive: true });
  const rows: Row[] = [];
  for (const [index, candidate] of candidates.entries()) {
    log.step(`Suara ${index + 1}/${candidates.length}: ${candidate.title}`);
    const stem = String(index + 1).padStart(2, "0");
    const previewFile = candidate.preview && "wav" in candidate.preview ? `${stem}-contoh.wav` : null;
    if (previewFile && candidate.preview && "wav" in candidate.preview) {
      fs.writeFileSync(path.join(AUDITION_DIR, previewFile), candidate.preview.wav);
    }
    const workDir = path.join(AUDITION_DIR, `tmp-${index}`);
    fs.mkdirSync(workDir, { recursive: true });
    try {
      const synthesis = await candidate.synthesize(text, workDir);
      const file = `${stem}${path.extname(synthesis.file)}`;
      fs.renameSync(path.join(workDir, synthesis.file), path.join(AUDITION_DIR, file));
      rows.push({ number: rows.length + 1, candidate, file, previewFile, error: null });
    } catch (error) {
      const message = (error as Error).message;
      log.warn(`${candidate.title} gagal: ${message}`);
      // Contoh resmi dari penyedia tetap berguna walau naskahnya gagal dibacakan (mis. paket gratis).
      if (candidate.preview) rows.push({ number: rows.length + 1, candidate, file: null, previewFile, error: message });
      else failed.push(`${candidate.title}: ${message}`);
    } finally {
      fs.rmSync(workDir, { recursive: true, force: true });
    }
  }
  if (rows.length === 0) throw new Error(`Tidak ada suara yang berhasil dibuat.${failed.length > 0 ? `\n${failed.join("\n")}` : ""}`);

  const targets = config.voice.target.references;
  const page = path.join(AUDITION_DIR, "index.html");
  fs.writeFileSync(
    page,
    auditionPage({
      mode,
      text,
      current: voiceLabel(resolveVoiceProvider(config), config),
      references: stageReferences(AUDITION_DIR, mode === "mirip" ? targets : null),
      targets,
      rows,
      failed,
      keys: { elevenlabs: Boolean(process.env.ELEVENLABS_API_KEY), gemini: Boolean(process.env.GEMINI_API_KEY) },
    }),
    "utf8",
  );
  writeJsonFile(
    CHOICES_FILE,
    rows.map(({ number, candidate }): SavedChoice => ({ number, title: candidate.title, settings: candidate.settings })),
  );
  log.ok(`Halaman suara: ${page}`);
  log.info("Pilih dengan: npm run voice -- pakai <nomor>");
  if (mode === "semua" && !process.env.ELEVENLABS_API_KEY && !process.env.GEMINI_API_KEY) {
    log.info("Suara ElevenLabs & Gemini muncul di halaman itu setelah API key-nya diisi di .env (caranya ada di halaman).");
  }
  if (open) openInBrowser(page);
}

/** `npm run voice -- pakai <nomor>`: simpan suara bernomor dari halaman audisi terakhir ke reels.config.json. */
export function chooseVoice(number: number): void {
  const choice = readJsonFile<SavedChoice[]>(CHOICES_FILE, []).find((item) => item.number === number);
  if (!choice) {
    throw new Error(`Nomor ${number} tidak ada di halaman suara terakhir. Buka lagi dengan: npm run voice (atau npm run voice -- mirip)`);
  }
  const { provider, ...perProvider } = choice.settings;
  const withChoice = (voice: Record<string, unknown>) => {
    const merged = { ...voice };
    for (const [key, value] of Object.entries(perProvider)) {
      merged[key] = { ...((merged[key] as Record<string, unknown> | undefined) ?? {}), ...value };
    }
    return merged;
  };
  // Suara cloud tetap lewat "auto" kalau auto memang memilih provider itu: saat layanannya gagal (kuota habis,
  // jaringan), narasi jatuh ke Edge dan videonya ditahan untuk review, bukan video tanpa suara.
  const current = loadConfig();
  const chosen = withChoice(current.voice) as AppConfig["voice"];
  const viaAuto = provider !== "edge" && resolveVoiceProvider({ ...current, voice: { ...chosen, provider: "auto" } }) === provider;
  const config = updateConfigFile((raw) => {
    raw.voice = { ...withChoice((raw.voice as Record<string, unknown> | undefined) ?? {}), provider: viaAuto ? "auto" : provider };
  });
  log.ok(`Suara narator sekarang: ${voiceLabel(resolveVoiceProvider(config), config)} (${choice.title})`);
  const key = provider === "elevenlabs" ? "ELEVENLABS_API_KEY" : provider === "gemini" ? "GEMINI_API_KEY" : null;
  if (key && !process.env[key]) log.warn(`${key} belum ada di .env, jadi suara ini belum bisa dipakai.`);
  log.info("Video berikutnya memakai suara ini. Untuk video yang sudah jadi: npm run revoice -- <id>");
}

/** `npm run voice -- list`: voice yang bisa dipakai dari provider cloud yang key-nya terisi. */
export async function printCloudVoices(): Promise<void> {
  if (!process.env.ELEVENLABS_API_KEY && !process.env.GEMINI_API_KEY) {
    throw new Error("Isi ELEVENLABS_API_KEY atau GEMINI_API_KEY di .env dulu. Voice Edge ada di halaman audisi: npm run voice");
  }
  if (process.env.ELEVENLABS_API_KEY) {
    const voices = await listElevenLabsVoices();
    console.log("ElevenLabs (tersimpan di My Voices):");
    if (voices.length === 0) console.log(`  Belum ada. Simpan dulu suara dari ${LINKS.elevenLabsLibrary} (tombol +).`);
    for (const voice of voices) {
      console.log(`  ${voice.id}  ${voice.name.padEnd(28)} ${[voice.category, voice.language, voice.description].filter(Boolean).join(" · ")}`);
    }
    console.log('  Pakai: "voice": { "provider": "elevenlabs", "elevenlabs": { "voiceId": "<id>" } }\n');
  }
  if (process.env.GEMINI_API_KEY) {
    const config = loadConfig();
    console.log(`Gemini (Extended Voice Library, ${localeOf(config)}):`);
    for (const voice of await listGeminiVoices(localeOf(config))) {
      console.log(`  ${voice.id.padEnd(28)} ${[voice.name, voice.description].filter(Boolean).join(" · ")}`);
    }
    console.log(`  Suara unggulan: ${GEMINI_VOICES.map((voice) => voice.name).join(", ")}, Kore, Zubenelgenubi, ...`);
    console.log('  Pakai: "voice": { "provider": "gemini", "gemini": { "voice": "<id>" } }');
  }
}

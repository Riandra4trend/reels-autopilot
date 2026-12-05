import fs from "node:fs";
import { z } from "zod";
import { writeJsonFile } from "./files";
import { paths } from "./paths";
import { PLATFORMS } from "./platforms";

const ConfigSchema = z.object({
  account: z
    .object({
      /** Watermark + CTA. Isi dengan username IG kamu, mis. "@faktakecil.id". */
      handle: z.string().default("@akunkamu"),
      /** "id" = Bahasa Indonesia santai, "en" = English. */
      language: z.enum(["id", "en"]).default("id"),
      niche: z
        .string()
        .default(
          "Membangun benda, bangunan, dan sistem sehari-hari dari nol, selangkah demi selangkah, supaya kelihatan kenapa tiap bagiannya ada",
        ),
      audience: z.string().default("Anak muda Indonesia 18-35 tahun yang suka konten edukasi ringan"),
      pillars: z
        .array(z.string())
        .default([
          "rumah & isinya (kamar mandi, dapur, listrik, air)",
          "jalan, jembatan & bangunan besar",
          "kendaraan & transportasi",
          "benda & alat sehari-hari",
          "makanan & cara membuatnya",
          "teknologi, HP & internet",
          "alam yang direkayasa manusia (bendungan, sumur, sawah)",
        ]),
      /** Kalimat ajakan follow di akhir SETIAP video (voiceover + kartu CTA). {handle} diganti otomatis. */
      cta: z.string().default("Ingin tahu informasi menarik lainnya? Ayo follow {handle}!"),
      /** Cara TTS mengucapkan handle. null = otomatis ("@fakta.kecil" -> "fakta titik kecil"). */
      handleSpoken: z.string().nullable().default(null),
      /** Hashtag tetap yang selalu ditambahkan ke caption. */
      hashtags: z.array(z.string()).default([]),
    })
    .prefault({}),
  llm: z
    .object({
      /** auto = pakai Claude Code kalau ketemu, kalau tidak pakai omp. */
      provider: z.enum(["auto", "claude", "omp"]).default("auto"),
      claude: z
        .object({
          /** Path claude.exe. null = cari otomatis (PATH, ~/.local/bin, ekstensi VS Code). */
          bin: z.string().nullable().default(null),
          model: z.string().default("opus"),
          effort: z.enum(["low", "medium", "high", "xhigh", "max"]).nullable().default(null),
        })
        .prefault({}),
      omp: z
        .object({
          bin: z.string().nullable().default(null),
          /** null = model default omp kamu. Contoh: "anthropic/claude-opus-5-5". */
          model: z.string().nullable().default(null),
          thinking: z.enum(["off", "minimal", "low", "medium", "high", "xhigh", "max"]).nullable().default("high"),
        })
        .prefault({}),
      /** Izinkan Claude web search untuk verifikasi fakta sebelum menulis naskah. */
      research: z.boolean().default(true),
      timeoutMinutes: z.number().positive().default(20),
      /** Total waktu Claude Code membuat animasi custom (engine "agent"), termasuk putaran perbaikan. */
      agentTimeoutMinutes: z.number().positive().default(75),
      /** Effort Claude Code untuk animasi custom. "high" cukup teliti tanpa memakan waktu/kuota berlebihan. */
      agentEffort: z.enum(["low", "medium", "high", "xhigh", "max"]).default("high"),
    })
    .prefault({}),
  /** Video referensi (link Reel Instagram) yang dijadikan bahan naskah. */
  inspiration: z
    .object({
      /**
       * Model Gemini yang menonton video referensi: transkrip, terjemahan, isi gambar, dan teks di layar. Kalau sibuk
       * atau tidak ada, dicoba gemini-flash-latest; tanpa GEMINI_API_KEY suaranya ditranskripsi Whisper lokal.
       */
      model: z.string().default("gemini-3.5-flash"),
    })
    .prefault({}),
  voice: z
    .object({
      enabled: z.boolean().default(true),
      /**
       * auto       = ElevenLabs kalau ELEVENLABS_API_KEY ada dan voice.elevenlabs.voiceId sudah dipilih, lalu Gemini
       *              kalau GEMINI_API_KEY ada, selain itu Edge.
       * elevenlabs = ribuan suara di Voice Library (dipakai juga oleh skill Motion Format); lewat API butuh paket berbayar.
       * gemini     = Gemini TTS (API key gratis dari Google AI Studio), natural + bisa diarahkan gayanya.
       * edge       = gratis tanpa key (Microsoft Edge Read Aloud).
       */
      provider: z.enum(["auto", "edge", "elevenlabs", "gemini"]).default("auto"),
      edge: z
        .object({
          /**
           * Voice multilingual (William/Brian/Florian/Ava/Emma...) jedanya lebih natural daripada id-ID-ArdiNeural.
           * Coba semua: npm run voice. Rate +12% menyamakan tempo dengan narator video referensi (±2,5 kata/detik).
           */
          name: z.string().default("en-AU-WilliamMultilingualNeural"),
          rate: z.string().default("+12%"),
          pitch: z.string().default("+0Hz"),
        })
        .prefault({}),
      elevenlabs: z
        .object({
          /**
           * Voice pilihanmu dari Voice Library (Voices → ⋯ → Copy voice ID). Tidak ada default: voice bawaan lama
           * ElevenLabs tidak tersedia untuk akun baru dan dihapus 31 Desember 2026. Bandingkan: npm run voice.
           */
          voiceId: z.string().min(1).nullable().default(null),
          /** eleven_v4 / eleven_v3 membaca audio tag [ … ] (intonasi ikut konteks); model lain membacakannya. */
          model: z.string().default("eleven_multilingual_v2"),
          stability: z.number().min(0).max(1).default(0.4),
          similarity: z.number().min(0).max(1).default(0.75),
          /** Eleven v4 tidak punya style (diabaikan) dan speed; speed diterapkan sesudah rekaman (atempo). */
          style: z.number().min(0).max(1).default(0.25),
          speed: z.number().min(0.7).max(1.2).default(1.05),
          /** Intonasi ikut konteks (model v3/v4): Claude menyisipkan audio tag [ … ] sesuai isi tiap babak. */
          contextual: z.boolean().default(false),
        })
        .prefault({}),
      gemini: z
        .object({
          /**
           * Voice unggulan (Achird, Puck, Charon, Kore, Sulafat, ...) atau ID suara regional dari Extended Voice
           * Library (penutur asli Indonesia: npm run voice -- list).
           */
          voice: z.string().default("Achird"),
          model: z.string().default("gemini-3.8-flash-tts"),
          /**
           * Arahan gaya bicara untuk seluruh narasi. Dokumentasi Gemini menyarankan frasa pendek berbahasa Inggris;
           * arahan panjang justru membuat suaranya tidak stabil. String kosong = tanpa arahan.
           */
          style: z.string().default("casual, friendly, lively"),
          /**
           * Kata kunci naskah ditulis kapital saat dikirim ke Gemini supaya diberi tekanan, seperti narator patokan
           * yang nadanya naik di kata penting. Caption tetap memakai ejaan asli.
           */
          emphasis: z.boolean().default(true),
          /**
           * Intonasi ikut konteks: sebelum direkam, Claude memberi arahan intonasi per kalimat sesuai maknanya
           * (mengikuti voice.target), lalu tiap bagian dibacakan dengan arahannya sendiri dalam satu take.
           */
          contextual: z.boolean().default(false),
        })
        .prefault({}),
      /**
       * Patokan narator: potongan suara di assets/voice-ref yang kamu suka. Yang ditiru INTONASI-nya (cara bicara),
       * sedangkan warna suaranya sengaja dibuat sedikit beda supaya bukan meniru suara orang.
       * `npm run voice -- mirip` membuat kandidat suara dari patokan ini.
       */
      target: z
        .object({
          /** Nama file di assets/voice-ref. */
          references: z.array(z.string().min(1)).default([]),
          /** Intonasi & cara bicara yang ditiru dari patokan (tempo, naik-turun nada, tekanan kata, jeda). */
          delivery: z.string().default(""),
          /** Warna suara narator (umur, logat, karakter suara): sengaja berbeda dari suara di patokan. */
          timbre: z.string().default(""),
          /**
           * Cara narator patokan mengubah intonasi sesuai isi kalimat (pembuka, mengeluh, solusi, menyebut istilah,
           * angka, penutup). Dipakai sutradara intonasi saat voice.gemini.contextual aktif.
           */
          intonation: z.string().default(""),
        })
        .prefault({}),
    })
    .prefault({}),
  video: z
    .object({
      /**
       * agent    = Claude Code menulis animasi custom (diorama 3D + karakter) khusus untuk tiap video.
       * template = scene siap pakai (cepat, ±5 menit).
       */
      engine: z.enum(["agent", "template"]).default("agent"),
      /**
       * Kalau animasi 3D gagal (mis. kuota Claude habis), video tetap dibuat dengan tampilan template supaya naskah &
       * narasi tidak hilang. Video cadangan ini ditahan untuk review, tidak diposting otomatis.
       */
      fallbackToTemplate: z.boolean().default(true),
      /** Target durasi narasi (detik). Video referensi gaya "bikin dari nol" ±110–140 detik. */
      targetSeconds: z.number().min(30).max(170).default(100),
      captions: z.boolean().default(true),
      sfx: z.boolean().default(true),
      /**
       * Musik latar dari assets/music (acak per video; folder kosong = tanpa musik). Angka ini = berapa dB musik
       * di bawah narasi (-18 = bed pelan, -12 = lebih terasa). Dihitung dari kenyaringan terukur tiap track.
       */
      musicLevelDb: z.number().min(-40).max(-6).default(-18),
      /** Video lebih panjang dari ini tidak di-autopublish (perlu review). */
      maxSeconds: z.number().positive().default(180),
      crf: z.number().int().min(1).max(51).default(18),
    })
    .prefault({}),
  publish: z
    .object({
      /**
       * Tujuan posting default: autopilot, `npm run upload` tanpa --to, dan centang awal di dashboard. Platform yang
       * belum terhubung dilewati.
       */
      platforms: z.array(z.enum(PLATFORMS)).default([...PLATFORMS]),
      /**
       * Tandai konten AI: label "AI info" di Instagram dan "konten sintetis/diubah" di YouTube. Wajib untuk audio
       * realistis buatan AI (voiceover TTS).
       */
      markAiGenerated: z.boolean().default(true),
    })
    .prefault({}),
  instagram: z
    .object({
      /** Label "Paid partnership" untuk video brand (butuh akun yang eligible branded content). */
      paidPartnershipLabel: z.boolean().default(true),
      /** Undang akun IG brand sebagai collaborator post. */
      inviteBrandAsCollaborator: z.boolean().default(false),
    })
    .prefault({}),
  youtube: z
    .object({
      privacy: z.enum(["public", "unlisted", "private"]).default("public"),
      /** Kategori YouTube: 27 Education, 28 Science & Technology, 22 People & Blogs, 24 Entertainment. */
      categoryId: z.string().regex(/^\d+$/).default("27"),
      /** Konten untuk anak-anak (aturan COPPA). Edukasi umum untuk penonton dewasa muda = false. */
      madeForKids: z.boolean().default(false),
      /** Kirim notifikasi ke subscriber setiap Shorts baru terbit. */
      notifySubscribers: z.boolean().default(true),
    })
    .prefault({}),
  autopilot: z
    .object({
      publish: z.boolean().default(true),
      brainstormCount: z.number().int().min(3).max(20).default(8),
      /** Naskah dengan confidence di bawah ini tidak diposting otomatis. */
      minConfidence: z.enum(["high", "medium", "low"]).default("medium"),
    })
    .prefault({}),
  schedule: z
    .object({
      /** Jam posting harian (24 jam, waktu lokal) untuk Windows Task Scheduler. */
      times: z.array(z.string().regex(/^\d{2}:\d{2}$/)).default(["11:30", "19:00"]),
    })
    .prefault({}),
  ui: z
    .object({
      /** Port dashboard web (http://localhost:<port>). Redirect URI TikTok didaftarkan dengan port ini. */
      port: z.number().int().min(1024).max(65535).default(4400),
    })
    .prefault({}),
});

export type AppConfig = z.infer<typeof ConfigSchema>;

/** Config + waktu ubah file-nya: proses yang lama hidup (dashboard web) membaca ulang kalau file diedit. */
let cached: { config: AppConfig; mtimeMs: number } | null = null;

function parseConfig(raw: unknown): AppConfig {
  const parsed = ConfigSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(`reels.config.json tidak valid:\n${z.prettifyError(parsed.error)}`);
  }
  return parsed.data;
}

const readRawConfig = (): Record<string, unknown> =>
  fs.existsSync(paths.config) ? (JSON.parse(fs.readFileSync(paths.config, "utf8")) as Record<string, unknown>) : {};

export function loadConfig(): AppConfig {
  const mtimeMs = fs.existsSync(paths.config) ? fs.statSync(paths.config).mtimeMs : -1;
  if (cached?.mtimeMs !== mtimeMs) cached = { config: parseConfig(readRawConfig()), mtimeMs };
  return cached.config;
}

/**
 * Ubah reels.config.json lewat kode (mis. memilih suara dari halaman audisi). Hasilnya divalidasi dulu; file lama
 * tidak tersentuh kalau hasilnya tidak valid.
 */
export function updateConfigFile(change: (raw: Record<string, unknown>) => void): AppConfig {
  const raw = readRawConfig();
  change(raw);
  const next = parseConfig(raw);
  writeJsonFile(paths.config, raw);
  cached = null;
  return next;
}

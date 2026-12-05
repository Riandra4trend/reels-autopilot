import fs from "node:fs";
import path from "node:path";
import spawn from "cross-spawn";
import type { AppConfig } from "../core/config";
import { readJsonFile, writeJsonFile } from "../core/files";
import { log } from "../core/log";
import { paths } from "../core/paths";
import { type Beat, buildBeats } from "../shared/beats";
import { REEL_FPS } from "../shared/constants";
import type { ReelProps } from "../shared/script-schema";
import { runAgentTask } from "./llm";
import { renderFrames } from "./render";
import { coverFrame } from "./timeline";

/** Putaran perbaikan otomatis kalau kode Visual gagal typecheck / render. */
const MAX_REPAIRS = 2;
/** Sisa waktu minimum supaya putaran perbaikan masih masuk akal. */
const MIN_REPAIR_MS = 4 * 60_000;

/** `direction`: arahan visual baru dari user (tuning); kalau Visual.tsx sudah ada, animasinya direvisi, bukan dibuat ulang. */
export type AgentVisualJob = { id: string; dir: string; props: ReelProps; config: AppConfig; direction?: string | null };

/** Arahan visual yang pernah diterapkan ke video ini; tetap mengikat setiap kali agent mengerjakan animasinya lagi. */
export type VisualDirection = { at: string; text: string };

export const DIRECTION_MAX_CHARS = 2000;

export function visualDir(dir: string): string {
  return path.join(dir, "visual");
}

export function agentEntry(dir: string): string {
  return path.join(visualDir(dir), "entry.tsx");
}

/** Arahan tersimpan di <video>/visual/directions.json, urut dari yang paling lama. */
export function loadDirections(dir: string): VisualDirection[] {
  const raw = readJsonFile<Partial<VisualDirection>[]>(path.join(visualDir(dir), "directions.json"), []);
  return (Array.isArray(raw) ? raw : []).filter(
    (item): item is VisualDirection => typeof item?.at === "string" && typeof item.text === "string",
  );
}

/**
 * Bagian brief berisi arahan user: arahan baru (kalau ada) + semua arahan sebelumnya yang tetap berlaku.
 * String kosong kalau belum pernah ada arahan.
 */
export function directionsSection(earlier: VisualDirection[], next: string | null): string {
  const lines: string[] = [];
  if (next) {
    lines.push("### Arahan baru (kerjakan sekarang)", ...next.split(/\r?\n/).map((line) => `> ${line}`.trimEnd()));
  }
  if (earlier.length > 0) {
    if (lines.length > 0) lines.push("");
    lines.push(
      next
        ? "### Arahan sebelumnya (sudah diterapkan dan TETAP berlaku; jangan dibatalkan kecuali arahan baru jelas menggantinya)"
        : "### Arahan dari user (TETAP berlaku)",
      ...earlier.map((item, i) => `${i + 1}. (${item.at.slice(0, 10)}) ${item.text.trim().replace(/\s*\n\s*/g, " ")}`),
    );
  }
  return lines.join("\n");
}

/** Path relatif root proyek dengan slash maju (format aturan izin Claude Code & perintah di BRIEF). */
const rel = (file: string) => path.relative(paths.root, file).split(path.sep).join("/");

function writeScaffold(job: AgentVisualJob, beats: Beat[]) {
  const dir = visualDir(job.dir);
  fs.mkdirSync(path.join(dir, "stills"), { recursive: true });
  fs.writeFileSync(
    agentEntry(job.dir),
    [
      "// Dibuat otomatis oleh pipeline — jangan diedit. Visual.tsx ditulis oleh Claude.",
      'import { registerRoot } from "remotion";',
      'import { makeAgentRoot } from "../../../src/remotion/agent/AgentRoot";',
      'import { Visual } from "./Visual";',
      "",
      "registerRoot(makeAgentRoot(Visual));",
      "",
    ].join("\n"),
  );
  fs.writeFileSync(
    path.join(dir, "tsconfig.json"),
    `${JSON.stringify(
      {
        extends: "../../../tsconfig.json",
        include: ["./**/*.ts", "./**/*.tsx", "../../../src/remotion/**/*", "../../../src/shared/**/*"],
      },
      null,
      2,
    )}\n`,
  );
  writeAgentTimeline(job.dir, beats);
}

/**
 * Salinan timing beat untuk dibaca agent (`visual/timeline.json`). Ditulis ulang setiap narasi berubah; Visual.tsx
 * sendiri membaca `props.beats` saat render, jadi animasinya otomatis ikut timing baru.
 */
export function writeAgentTimeline(dir: string, beats: Beat[]): void {
  fs.writeFileSync(path.join(visualDir(dir), "timeline.json"), `${JSON.stringify(beats, null, 1)}\n`);
}

function beatTable(beats: Beat[]): string {
  const rows = beats.map((beat) => {
    const end = beat.from + beat.durationInFrames - 1;
    const words = beat.words.map((word) => `${word.text}@${word.frame}`).join(" ");
    const sfx = beat.sfx.map((cue) => `${cue.sound}@${cue.frame}`).join(", ");
    return [
      `### Beat ${beat.index} · ${beat.type} · frame ${beat.from}–${end} (${(beat.durationInFrames / REEL_FPS).toFixed(1)} dtk)`,
      `- Header: ${beat.kicker} / ${beat.title}${beat.term ? ` [${beat.term}]` : ""}`,
      `- Narasi: ${beat.voiceover}`,
      `- Arahan visual: ${beat.visual}`,
      beat.keywords.length > 0 ? `- Kata kunci (masing-masing butuh perubahan visual tepat saat diucapkan): ${beat.keywords.join(", ")}` : "",
      sfx ? `- Efek suara (kejadiannya harus terlihat TEPAT di frame ini): ${sfx}` : "",
      words ? `- Frame kata: ${words}` : "",
    ]
      .filter(Boolean)
      .join("\n");
  });
  return rows.join("\n\n");
}

/** Penamaan beat yang dipakai user (dashboard/naskah) saat menulis arahan, mis. "babak 2". */
const BEAT_NAMES = "Penamaan di dashboard: Beat 0 = Pembuka, Beat N = Babak N, beat terakhir = Penutup.";

/** `directions`: hasil `directionsSection` (kosong = belum ada arahan user). */
export function buildBrief(job: AgentVisualJob, beats: Beat[], directions = ""): string {
  const { id, props } = job;
  const totalFrames = beats.reduce((sum, beat) => sum + beat.durationInFrames, 0);
  const dir = rel(visualDir(job.dir));
  const minutes = Math.max(10, job.config.llm.agentTimeoutMinutes - 10);
  return `# Tugas: animasi 3D untuk 1 video Reels gaya "bikin dari nol"

Kamu animator sekaligus developer Remotion senior. Buat komponen **Visual** full-screen
(1080×1920, ${REEL_FPS} fps, ${totalFrames} frame ≈ ${(totalFrames / REEL_FPS).toFixed(1)} detik) untuk video
**"${props.script.title}"** (tema ${props.script.theme}).

Formatnya: penonton ("kamu") membangun sesuatu dari nol. Tiap beat = satu babak: muncul masalah → dipasang solusinya.
Gambarnya SATU diorama 3D low-poly yang terus di-upgrade, dengan satu karakter kecil (maskot dari kit) yang mengerjakan
setiap aksi dan bereaksi pada setiap masalah.

Wrapper SUDAH menangani dan menimpa di atas Visual: narasi, caption kata-per-kata (y 1230–1480), header babak
(kicker + judul, y 220–400), kartu Follow (frame ${props.followCardFrom} sampai akhir, menutupi tengah layar), musik, dan efek suara.
Kamu HANYA membuat gambar/animasi di bawahnya.

## File
- Tulis \`${dir}/Visual.tsx\` dengan \`export const Visual: React.FC<VisualProps> = (props) => ...\`.
  Pecah per babak ke file pendukung (lihat alur kerja di KIT.md), tapi HANYA di folder \`${dir}/\`.
- Import dari \`"../../../src/remotion/agent/kit"\`. WAJIB BACA dulu \`src/remotion/agent/KIT.md\` (aturan gaya + semua
  helper) dan contoh lengkap \`src/remotion/agent/examples/JalanRaya.tsx\`: tiru struktur dan tingkat kehidupannya.
- Jangan ubah \`entry.tsx\`, \`tsconfig.json\`, \`timeline.json\`, atau file apa pun di luar folder itu.

## Naskah & timing (frame absolut; sama dengan \`props.beats\` dan \`${dir}/timeline.json\`)
${beatTable(beats)}

## Aturan sutradara (wajib)
1. Satu dunia yang berkembang: benda yang sama di tempat yang sama di-upgrade tiap babak. Bukan slide yang berganti.
2. Maskot = "kamu": di SETIAP babak dia mengerjakan aksinya (pasang, dorong, gali, naik) dan bereaksi pada masalahnya
   (kaget, tutup hidung, kepeleset, ngotot, sorak). Pose dan ekspresinya berganti mengikuti kalimat.
3. Masalah DITUNJUKKAN, bukan cuma disebut: bendanya terlihat patah/bocor/ambles/bau, baru solusinya dipasang.
4. Setiap kata kunci dan setiap efek suara punya perubahan yang terlihat tepat di frame-nya: ikat ke \`wordFrame(...)\`
   dan \`sfxFrame(...)\`, bukan angka frame mati. \`wordFrame\` mengambil kemunculan PERTAMA di beat, jadi untuk kata
   yang berulang ("Jadi", "kamu", "air") pakai frasa ("Jadi kamu tekuk").
5. Kamera tidak pernah diam: push-in, pull-back, close-up ke detail, cutaway bawah tanah/dinding; ganti shot minimal
   sekali per kalimat. Tidak ada rentang lebih dari 1,5 detik tanpa perubahan yang terlihat.
6. Gerak tidak kaku: ancang-ancang sebelum bergerak, overshoot saat muncul, squash saat mendarat, benda kecil ikut goyang.
7. Anotasi seperlunya: label huruf kapital + garis penunjuk untuk bagian baru, chip status (✓/✗/⚠), burst komik saat
   benturan (KREK!, BYUR!), panah merah = beban/masalah, panah biru = solusi/aliran. Maksimal 2–3 sekaligus; jangan
   menulis kalimat (caption sudah ada) dan jangan menimpa wajah maskot.
8. Frame 0 sudah menampilkan maskot sedang beraksi (jangan mulai dari layar kosong). Frame ${coverFrame(props.timings)} dipakai sebagai
   COVER video: di frame itu maskot menghadap kamera dan versi pertama bendanya terlihat jelas.
9. Beat terakhir: maskot bersorak + burst, kamera mundur memperlihatkan seluruh hasil. Sejak frame ${props.followCardFrom}
   kartu Follow menutupi tengah layar: biarkan dunia tetap hidup pelan di belakangnya.
10. Zona layar: objek utama di y 420–1200. y 220–400 milik header, y 1230–1480 milik caption, y > 1500 tertutup UI Instagram.${
    props.brand
      ? `
11. Video sponsor **${props.brand.name}**: di beat bertipe "brand" wrapper menimpa badge brand (logo/nama + label disclosure)
    di y 420–640. Di bawahnya tunjukkan maskot memakai produknya secara natural dengan warna brand
    (${[props.brand.primary, props.brand.secondary].filter(Boolean).join(", ") || "palette accent"}). Jangan menggambar logo sendiri.`
      : ""
  }${
    directions
      ? `

## Arahan visual dari user (wajib)
Kalau bertentangan dengan aturan sutradara di atas, arahan user yang menang; aturan teknis di bawah tetap wajib.
${BEAT_NAMES}

${directions}`
      : ""
  }

## Teknis (wajib)
- Pakai panggung, kamera, maskot, bagian dunia, anotasi, dan helper gerak dari kit; geometri khusus topik ini kamu buat
  sendiri dari primitive three.js dengan gaya yang sama (low-poly, matte, palet kit).
- Semua animasi dihitung dari \`useCurrentFrame()\` + \`interpolate\`/\`spring\`/helper kit. DILARANG: Math.random, Date,
  setTimeout, useEffect untuk animasi, CSS transition/animation, \`useFrame\` dari R3F. Acak pakai \`random("seed")\` dari remotion.
- Tanpa aset eksternal/URL/gambar/font tambahan; semua digambar dengan kode. Paket yang tersedia: remotion,
  @remotion/three, three, @react-three/fiber (TIDAK ada @react-three/drei).
- Performa: ikuti anggaran di KIT.md (jumlah mesh, satu lampu ber-shadow, tanpa postprocessing).
- TypeScript strict harus lolos.

## Waktu
Kamu punya sekitar **${minutes} menit**; setelah itu proses dihentikan dan \`Visual.tsx\` apa adanya yang dipakai. Jadi
selalu jaga Visual.tsx dalam keadaan lolos typecheck & bisa dirender. Urutan prioritas: semua babak ada dan sinkron →
maskot hidup → kamera → anotasi → detail hiasan.

## Proses (wajib, jangan dilewati)
1. Tulis storyboard singkat sebagai komentar di atas Visual.tsx: tata letak dunia (koordinat), upgrade per babak,
   aksi + ekspresi maskot per kalimat, shot kamera per kalimat.
2. Ikuti susunan file & alur kerja di KIT.md bagian 9. Bangun dulu dunia + maskot + kamera untuk SEMUA babak dalam
   versi sederhana (target ≤ ${Math.round(minutes / 3)} menit), lalu cek tipe:
   \`npx tsc --noEmit -p ${dir}/tsconfig.json\` → perbaiki sampai bersih.
3. Review visual: \`npx tsx src/cli/index.ts stills ${id} <frame1,frame2,...>\` (maks. 8 frame per panggilan; satu bundle;
   hasil 540×960 di \`${dir}/stills/f<frame>.png\`, sudah termasuk header & caption). Pilih frame aksi penting (frame kata
   kunci / efek suara), bukan cuma tengah beat, lalu LIHAT setiap PNG dengan Read.
4. Perbaiki yang terlalu kecil/kosong, tertutup header/caption, warna tenggelam, tidak sinkron, kaku, atau tampak generik.
   Tambah anotasi & detail bertahap per babak; cek tipe setelah tiap perubahan besar. Maksimal 3 putaran review.
5. Selesai: balas ringkasan 3 baris (dunia, upgrade per babak, catatan).

Izin shell hanya untuk dua perintah di atas. Jalankan PERSIS seperti tertulis dari folder kerja saat ini:
tanpa \`cd\`, tanpa \`&&\`/\`;\`, tanpa path absolut, tanpa pipe. Perintah lain otomatis ditolak.
`;
}

/**
 * Prompt tuning: revisi Visual.tsx yang sudah ada mengikuti arahan user, tanpa membuat ulang dari nol.
 * Brief lengkap (BRIEF.md, sudah berisi arahan) tetap jadi acuan aturan & timing.
 */
function buildRevisionBrief(job: AgentVisualJob, directions: string): string {
  const dir = rel(visualDir(job.dir));
  const minutes = Math.max(10, job.config.llm.agentTimeoutMinutes - 10);
  return `# Tugas: revisi animasi video "${job.props.script.title}" sesuai arahan user

Animasi video ini SUDAH ADA di \`${dir}/Visual.tsx\` (+ file pendukung di folder yang sama). Ubah sesuai arahan baru
di bawah. Pertahankan semua yang tidak disebut arahan: dunia, maskot, kamera, sinkron kata & efek suara, dan babak
lain tetap seperti sekarang. Jangan menulis ulang dari nol; ubah seperlunya.

## Arahan
${BEAT_NAMES}

${directions}

## Acuan (wajib dipatuhi)
- Brief lengkap: \`${dir}/BRIEF.md\` (aturan sutradara, teknis, zona layar, frame cover, kartu Follow, timing per beat).
  Semua aturannya tetap berlaku; arahan user menang kalau bertentangan dengan aturan sutradara, aturan teknis tetap wajib.
- Kit: \`src/remotion/agent/KIT.md\`. Timing: \`${dir}/timeline.json\` (sama dengan \`props.beats\`).
- Hanya ubah file di \`${dir}/\`; jangan ubah \`entry.tsx\`, \`tsconfig.json\`, \`timeline.json\`, \`BRIEF.md\`, \`directions.json\`.

## Waktu
Kamu punya sekitar **${minutes} menit**; setelah itu proses dihentikan dan \`Visual.tsx\` apa adanya yang dipakai. Jadi
selalu jaga Visual.tsx dalam keadaan lolos typecheck & bisa dirender.

## Proses (wajib, jangan dilewati)
1. Baca Visual.tsx (storyboard di komentar atasnya) dan file pendukung yang relevan; tentukan bagian mana yang berubah.
2. Ubah seperlunya dan perbarui komentar storyboard. Cek tipe: \`npx tsc --noEmit -p ${dir}/tsconfig.json\` → perbaiki sampai bersih.
3. Review visual: \`npx tsx src/cli/index.ts stills ${job.id} <frame1,frame2,...>\` (maks. 8 frame per panggilan; hasil
   540×960 di \`${dir}/stills/f<frame>.png\`). Pilih frame yang disentuh arahan, lalu LIHAT setiap PNG dengan Read:
   arahannya harus terlihat jelas dan bagian lain tidak rusak. Maksimal 2 putaran review.
4. Selesai: balas ringkasan 3 baris (apa yang diubah untuk tiap poin arahan, catatan).

Izin shell hanya untuk dua perintah di atas. Jalankan PERSIS seperti tertulis dari folder kerja saat ini:
tanpa \`cd\`, tanpa \`&&\`/\`;\`, tanpa path absolut, tanpa pipe. Perintah lain otomatis ditolak.
`;
}

function allowedTools(job: AgentVisualJob): string[] {
  const dir = rel(visualDir(job.dir));
  // Pola wildcard: variasi kecil (path dengan backslash, urutan flag) tetap cocok. Keduanya hanya membaca/merender
  // (tsconfig mewarisi noEmit; stills menulis PNG ke folder stills).
  const commands = ["npx tsc *", "npx tsx src/cli/index.ts stills *"];
  return [
    "Read",
    "Glob",
    "Grep",
    "WebSearch",
    "WebFetch",
    `Write(${dir}/**)`,
    `Edit(${dir}/**)`,
    ...commands.flatMap((command) => [`Bash(${command})`, `PowerShell(${command})`]),
  ];
}

/** Typecheck folder Visual; kembalikan output error (null = bersih). */
function typecheck(dir: string): Promise<string | null> {
  const { promise, resolve } = Promise.withResolvers<string | null>();
  const child = spawn("npx", ["tsc", "--noEmit", "-p", path.join(visualDir(dir), "tsconfig.json")], {
    cwd: paths.root,
    windowsHide: true,
  });
  let output = "";
  child.stdout?.on("data", (chunk) => {
    output += chunk;
  });
  child.stderr?.on("data", (chunk) => {
    output += chunk;
  });
  child.on("error", (error) => resolve(error.message));
  child.on("close", (code) => resolve(code === 0 ? null : output.trim().slice(0, 6000) || `tsc exit ${code}`));
  return promise;
}

/** Frame uji: tengah setiap beat — menangkap error runtime/WebGL sebelum render penuh. */
function probeFrames(beats: Beat[]): number[] {
  return beats.map((beat) => beat.from + Math.floor(beat.durationInFrames / 2));
}

async function validate(job: AgentVisualJob, beats: Beat[]): Promise<string | null> {
  if (!fs.existsSync(path.join(visualDir(job.dir), "Visual.tsx"))) {
    return `File ${rel(path.join(visualDir(job.dir), "Visual.tsx"))} belum dibuat.`;
  }
  const typeErrors = await typecheck(job.dir);
  if (typeErrors) return `Typecheck gagal:\n${typeErrors}`;
  try {
    // Seperempat resolusi: yang dicari error runtime/WebGL, bukan kualitas gambar.
    await renderFrames(
      { entryPoint: agentEntry(job.dir), props: job.props, publicDir: path.join(job.dir, "public"), webgl: true },
      probeFrames(beats),
      path.join(visualDir(job.dir), "stills", "check"),
      0.25,
    );
  } catch (error) {
    return `Render still gagal:\n${(error as Error).message.slice(0, 4000)}`;
  }
  return null;
}

/** Isi folder visual (tanpa stills) sebelum revisi, supaya bisa dikembalikan kalau revisinya gagal. */
function snapshotVisual(dir: string): Map<string, Buffer> {
  const root = visualDir(dir);
  const files = fs.readdirSync(root, { recursive: true, encoding: "utf8" }).filter(
    (file) => file.split(path.sep)[0] !== "stills" && fs.statSync(path.join(root, file)).isFile(),
  );
  return new Map(files.map((file) => [file, fs.readFileSync(path.join(root, file))]));
}

function restoreVisual(dir: string, snapshot: Map<string, Buffer>): void {
  const root = visualDir(dir);
  for (const file of fs.readdirSync(root, { recursive: true, encoding: "utf8" })) {
    const full = path.join(root, file);
    if (file.split(path.sep)[0] !== "stills" && !snapshot.has(file) && fs.statSync(full).isFile()) fs.rmSync(full);
  }
  for (const [file, content] of snapshot) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), content);
  }
}

/**
 * Engine "agent": Claude Code menulis output/<id>/visual/Visual.tsx (animasi custom 2D/3D) berdasarkan naskah
 * dan timing kata, mengecek hasilnya sendiri lewat still, lalu pipeline memvalidasi (typecheck + render uji).
 * Mengembalikan entry point Remotion untuk render final; melempar error kalau tetap gagal setelah perbaikan.
 *
 * Tuning (`job.direction`): kalau Visual.tsx sudah ada, agent merevisinya sesuai arahan (bagian lain dipertahankan);
 * kalau revisi gagal, folder visual dikembalikan seperti sebelumnya. Arahan yang berhasil diterapkan disimpan di
 * visual/directions.json dan ikut di setiap brief berikutnya supaya tuning lama tidak hilang diam-diam.
 */
export async function createAgentVisual(job: AgentVisualJob): Promise<string> {
  const beats = buildBeats(job.props.script, job.props.timings);
  const direction = job.direction?.trim() || null;
  const earlier = loadDirections(job.dir);
  const snapshot = direction && fs.existsSync(path.join(visualDir(job.dir), "Visual.tsx")) ? snapshotVisual(job.dir) : null;
  writeScaffold(job, beats);
  const directions = directionsSection(earlier, direction);
  const brief = buildBrief(job, beats, directions);
  fs.writeFileSync(path.join(visualDir(job.dir), "BRIEF.md"), brief, "utf8");
  try {
    const entry = snapshot
      ? await runAgentRounds(job, beats, buildRevisionBrief(job, directions), "revisi animasi sesuai arahan")
      : await runAgentRounds(job, beats, brief, "animasi custom (Visual.tsx)");
    if (direction) {
      writeJsonFile(path.join(visualDir(job.dir), "directions.json"), [...earlier, { at: new Date().toISOString(), text: direction }]);
    }
    return entry;
  } catch (error) {
    if (snapshot) {
      restoreVisual(job.dir, snapshot);
      log.warn("Revisi animasi gagal: Visual.tsx dikembalikan ke versi sebelum arahan ini.");
    }
    throw error;
  }
}

/** Putaran agent + validasi otomatis + perbaikan; `brief` = prompt awal (juga konteks ulang kalau sesi tidak bisa dilanjutkan). */
async function runAgentRounds(job: AgentVisualJob, beats: Beat[], brief: string, label: string): Promise<string> {
  let prompt = brief;
  let sessionId: string | null = null;
  // Satu anggaran waktu untuk semua putaran, supaya siklus autopilot terjadwal tetap selesai tepat waktu.
  const deadline = Date.now() + job.config.llm.agentTimeoutMinutes * 60_000;
  for (let round = 0; ; round++) {
    try {
      const result = await runAgentTask(
        {
          label: round === 0 ? label : `perbaikan animasi #${round}`,
          prompt,
          cwd: paths.root,
          allowedTools: allowedTools(job),
          // Token Instagram & kredensial Meta tidak boleh ikut terbaca ke konteks model.
          deniedTools: ["Read(.env)", "Read(data/**)"],
          resumeSessionId: sessionId,
          timeoutMs: deadline - Date.now(),
        },
        job.config,
      );
      sessionId = result.sessionId;
      if (result.text) log.info(`Catatan Claude: ${result.text.replace(/\s+/g, " ").slice(0, 300)}`);
    } catch (error) {
      // Timeout / limit kuota: hasil kerja agent sejauh ini tetap dipakai kalau sudah valid.
      log.warn(`Agent berhenti: ${(error as Error).message} — mengecek Visual.tsx yang sudah ada...`);
      const problem = await validate(job, beats);
      if (problem) throw new Error(`${(error as Error).message}; ${problem.split("\n")[0]}`);
      log.ok("Visual.tsx terakhir lolos typecheck & render uji, dipakai");
      return agentEntry(job.dir);
    }

    const problem = await validate(job, beats);
    if (!problem) {
      log.ok("Animasi custom lolos typecheck & render uji");
      return agentEntry(job.dir);
    }
    log.warn(`Animasi custom belum valid (putaran ${round + 1}): ${problem.split("\n")[0]}`);
    if (round === MAX_REPAIRS || deadline - Date.now() < MIN_REPAIR_MS) throw new Error(problem);
    const repair = `Validasi otomatis gagal. Perbaiki lalu cek ulang (typecheck + stills) sebelum selesai.\n\n${problem}`;
    // Tanpa sesi (omp) agent perlu konteks lengkap lagi.
    prompt = sessionId ? repair : `${brief}\n\n# PERBAIKAN\n${repair}`;
  }
}

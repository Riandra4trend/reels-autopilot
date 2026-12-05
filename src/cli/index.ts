import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { config as loadEnv } from "dotenv";
import { type AppConfig, loadConfig } from "../core/config";
import { writeJsonFile } from "../core/files";
import { log } from "../core/log";
import { paths, videoDir } from "../core/paths";
import { PLATFORMS, parsePlatforms } from "../core/platforms";
import { runInstagramSetup } from "../instagram";
import { checkConnection } from "../pipeline/accounts";
import { agentEntry, visualDir } from "../pipeline/agent-visual";
import { runAutopilot } from "../pipeline/autopilot";
import { type BrandProfile, listBrands, loadBrand } from "../pipeline/brands";
import type { ScriptDraft } from "../pipeline/drafts";
import type { VideoRecord } from "../pipeline/history";
import { parseInstagramUrl, splitInspiration } from "../pipeline/inspiration";
import { loadProps, produceFromDraft, produceVideo, rerenderVideo, reviseDraft, revoiceVideo, writeDraft } from "../pipeline/produce";
import { publishVideo } from "../pipeline/publish";
import { renderFrames } from "../pipeline/render";
import { brandAngleToIdea, checkScript, proposeBrandAngles } from "../pipeline/script";
import { ThemeIdSchema } from "../shared/script-schema";
import { startUiServer } from "../ui/server";
import { createBrandInteractive, runMenu } from "./interactive";
import { cmdSlogan, cmdTake } from "./narration";
import { openStudio, printConnections, printHistory, printRecord } from "./ui";
import { chooseVoice, printCloudVoices, runVoiceAudition } from "./voice";

loadEnv({ path: paths.env, quiet: true });

const HELP = `Reels Autopilot — Claude + Remotion → Instagram Reels · YouTube Shorts · TikTok

  npm run ui                                 Dashboard web di browser (bikin video, posting, hubungkan akun)
  npm start                                  Menu interaktif di terminal
  npm run script -- "ide video" [opsi]       Tahap 1 Naskah: Claude tulis naskah ke data/drafts/<id>.json (edit di dashboard → Naskah)
      --url <link>       video referensi: Reel Instagram (bahasa apa pun) yang isinya jadi bahan naskah; ide boleh kosong
                         (link Reel yang ditempel di ide juga otomatis jadi video referensi)
      --brand <slug>     video brand (profil di brands/<slug>.json); tanpa ide = Claude pilih angle
      --ref <id>         tiru format video lama
      --theme <tema>     midnight | sunset | ocean | forest | paper | neon
      --no-research      tanpa web search (lebih cepat)
  npm run revise -- <id> "arahan" [--no-research]  Tuning naskah: Claude merevisi naskah sesuai arahan (alur, pembuka, gaya …);
                         naskah lama masuk riwayat dan bisa dikembalikan di dashboard
  npm run take -- <id> [opsi suara]          Tahap 2 Suara: rekam narasi (take) naskah; bandingkan, lalu pilih satu
      --voice <id>       suara (voice Gemini, nama Edge, atau voiceId ElevenLabs); default = suara di Pengaturan
      --provider <p>     gemini | edge | elevenlabs
      --style "gaya"     arahan gaya bicara Gemini, mis. "warm and enthusiastic, smiling"
      --no-emphasis      kata kunci tidak ditekan (Gemini) · --rate +10% / --pitch +2Hz (Edge)
      --contextual       intonasi ikut konteks: Claude mengarahkan intonasi tiap babak sesuai isinya
                         (Gemini: arahan per babak; ElevenLabs eleven_v4/eleven_v3: audio tag [ … ])
      --model <m>        model TTS, mis. gemini-3.8-flash-lite-tts (kuota terpisah) atau eleven_v4
  npm run take -- <id> --preview [--style "…" …]  Cuplikan pembuka dengan beberapa gaya bicara (Gemini), murah & cepat
  npm run take -- <id> --use <n> | --list   Pakai take nomor n untuk video (--use none = batal) / daftar take
  npm run slogan [-- opsi suara] [--count 4] Rekam kandidat slogan penutup (ajakan follow) dengan suara ini
  npm run slogan -- --lock <id> | --unlock <voiceKey> | --list   Kunci slogan: penutup sama persis di semua video
  npm run make -- --draft <id> [opsi]        Tahap 3 Video: animasi + render dari naskah dan take terpilih (opsi: --engine, --no-voice, --upload, --to)
  npm run make -- "ide video" [opsi]         Ketiga tahap sekali jalan tanpa berhenti (narasi dengan suara default)
      --engine <mode>    agent (animasi custom buatan Claude, default config) | template (cepat)
      --url <link>       video referensi Reel Instagram (isinya jadi bahan naskah)
      --brand <slug>     video brand (profil di brands/<slug>.json); tanpa ide = Claude pilih angle
      --ref <id>         tiru format video lama
      --theme <tema>     midnight | sunset | ocean | forest | paper | neon
      --upload           langsung posting setelah render
      --to <platform>    tujuan posting, mis. instagram,youtube,tiktok (default: publish.platforms yang terhubung)
      --no-research      tanpa web search (lebih cepat)
      --no-voice         tanpa voiceover
  npm run brand -- add | list                Kelola profil brand
  npm run brand -- angles <slug> [--hint "arahan"]   Minta Claude 5 angle video untuk brand
  npm run autopilot [-- --no-publish] [--engine template]  1 siklus otomatis: ide → video → posting
  npm run upload -- <id> [--to instagram,youtube,tiktok]   Posting video yang sudah jadi
  npm run list                               Riwayat video
  npm run preview -- <id>                    Buka video di Remotion Studio
  npm run rerender -- <id> [--engine ...]    Render ulang setelah Visual.tsx / props.json diedit (--engine agent: bikin animasinya kalau belum ada)
      --direction "arahan"  tuning: Claude merevisi animasinya sesuai arahan visual dulu (engine agent), lalu render ulang
  npm run revoice -- <id>                    Bacakan ulang narasi video dengan suara yang sekarang dipilih, lalu render ulang
  npm run voice [-- "teks"]                  Halaman pilih suara: semua suara yang bisa dipakai membacakan naskah contoh
  npm run voice -- mirip                     Cari & desain suara yang mirip patokan (voice.target), sedikit lebih asik
  npm run voice -- pakai <nomor>             Pakai suara bernomor dari halaman suara terakhir
  npm run voice -- list                      Daftar voice ElevenLabs (My Voices) & suara regional Gemini
  npm run check                              Cek koneksi Instagram, YouTube, TikTok
  npm run ig:setup                           Hubungkan Instagram lewat terminal (bisa juga di dashboard)
  npm run schedule:install | schedule:remove Jadwal autopilot harian (Windows Task Scheduler)
  npx tsx src/cli/index.ts stills <id> 30,120  Render frame tertentu jadi PNG (dipakai agent untuk review)`;

type IdeaInput = { idea: string; inspirationUrl: string | null };

/**
 * Ide dari argumen; link Reel Instagram di dalamnya (atau `--url`) jadi video referensi. Video brand tanpa ide dan
 * tanpa video referensi = angle pertama yang diusulkan Claude.
 */
async function resolveIdea(positionals: string[], url: string | undefined, brand: BrandProfile | null, example: string): Promise<IdeaInput> {
  const text = positionals.join(" ");
  const { idea, url: found } = url === undefined ? splitInspiration(text) : { idea: text.trim(), url: parseInstagramUrl(url) };
  if (url !== undefined && !found) throw new Error("--url harus link Reel/postingan Instagram, mis. https://www.instagram.com/reel/ABC123xyz/");
  if (idea || found) return { idea, inspirationUrl: found };
  if (!brand) throw new Error(`Tulis idenya atau tempel link Reel Instagram, contoh: ${example}`);
  const [angle] = await proposeBrandAngles(loadConfig(), brand, "");
  log.info(`Angle dipilih otomatis: ${angle.title}`);
  return { idea: brandAngleToIdea(angle), inspirationUrl: null };
}

async function cmdScript(args: string[]) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    allowNegative: true,
    options: {
      url: { type: "string" },
      brand: { type: "string" },
      ref: { type: "string" },
      theme: { type: "string" },
      research: { type: "boolean" },
    },
  });
  const config = loadConfig();
  const brand = values.brand ? loadBrand(values.brand) : null;
  const { idea, inspirationUrl } = await resolveIdea(positionals, values.url, brand, 'npm run script -- "kenapa tutup botol punya 21 gerigi"');
  const draft = await writeDraft(
    {
      idea,
      brand,
      refId: values.ref ?? null,
      inspirationUrl,
      theme: values.theme ? ThemeIdSchema.parse(values.theme) : null,
      research: values.research ?? null,
    },
    config,
  );
  reportDraft(draft, config);
  return { draftId: draft.id };
}

function reportDraft(draft: ScriptDraft, config: AppConfig) {
  const { errors, warnings } = checkScript(draft.script, draft.brand !== null, config);
  log.ok(`Naskah tersimpan: ${path.join(paths.drafts, `${draft.id}.json`)}`);
  for (const issue of errors) log.warn(`Harus diperbaiki: ${issue.message}`);
  for (const issue of warnings) log.warn(`Catatan: ${issue.message}`);
  if (errors.length === 0 && warnings.length === 0) log.info("Pemeriksaan naskah: aman.");
  log.info(`Edit dulu kalau perlu (dashboard: halaman Naskah), lalu lanjutkan: npm run make -- --draft ${draft.id}`);
}

async function cmdRevise(args: string[]) {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, allowNegative: true, options: { research: { type: "boolean" } } });
  const [draftId, ...words] = positionals;
  const direction = words.join(" ").trim();
  if (!draftId || !direction) throw new Error('Pakai: npm run revise -- <id naskah> "arahan revisi"');
  const config = loadConfig();
  const draft = await reviseDraft(draftId, direction, values.research ?? null, config);
  reportDraft(draft, config);
  return { draftId: draft.id };
}

async function cmdMake(args: string[]) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    allowNegative: true,
    options: {
      draft: { type: "string" },
      url: { type: "string" },
      brand: { type: "string" },
      ref: { type: "string" },
      theme: { type: "string" },
      engine: { type: "string" },
      upload: { type: "boolean", default: false },
      to: { type: "string" },
      research: { type: "boolean" },
      voice: { type: "boolean" },
    },
  });
  const targets = values.to ? parsePlatforms(values.to) : null;
  const engine = parseEngine(values.engine);
  let record: VideoRecord;
  if (values.draft) {
    if (positionals.length > 0 || values.url || values.brand || values.ref || values.theme || values.research !== undefined) {
      throw new Error(
        "--draft tidak bisa digabung dengan ide, --url, --brand, --ref, --theme, atau --research/--no-research: semuanya sudah ada di naskah.",
      );
    }
    record = await produceFromDraft(values.draft, { engine, voice: values.voice ?? null });
  } else {
    const brand = values.brand ? loadBrand(values.brand) : null;
    const { idea, inspirationUrl } = await resolveIdea(positionals, values.url, brand, 'npm run make -- "kenapa tutup botol punya 21 gerigi"');
    record = await produceVideo({
      idea,
      brand,
      refId: values.ref ?? null,
      inspirationUrl,
      theme: values.theme ? ThemeIdSchema.parse(values.theme) : null,
      research: values.research ?? null,
      voice: values.voice ?? null,
      engine,
      source: "manual",
    });
  }
  printRecord(record);
  if (values.upload) {
    const { record: posted, outcomes } = await publishVideo(record.id, targets);
    printRecord(posted);
    if (outcomes.some((outcome) => outcome.result === "failed")) process.exitCode = 1;
  }
  return { videoId: record.id };
}

async function cmdBrand(args: string[]) {
  const [action = "list", ...rest] = args;
  if (action === "add") {
    await createBrandInteractive();
    return;
  }
  if (action === "angles") {
    const { values, positionals } = parseArgs({ args: rest, allowPositionals: true, options: { hint: { type: "string" } } });
    const [slug] = positionals;
    if (!slug) throw new Error('Sebutkan brand-nya: npm run brand -- angles <slug> [--hint "arahan"]');
    const angles = await proposeBrandAngles(loadConfig(), loadBrand(slug), values.hint ?? "");
    for (const [index, angle] of angles.entries()) {
      console.log(`${index + 1}. ${angle.title}\n   Hook : ${angle.hook}\n   Brand: ${angle.brandTieIn}`);
    }
    return { angles: angles.map((angle) => ({ ...angle, idea: brandAngleToIdea(angle) })) };
  }
  if (action !== "list") throw new Error(`Perintah brand tidak dikenal: ${action} (pakai: add | list | angles)`);
  const brands = listBrands();
  if (brands.length === 0) console.log("Belum ada brand. Tambah dengan: npm run brand -- add");
  for (const { slug, profile } of brands) {
    console.log(`${slug.padEnd(24)} ${profile.name}${profile.instagram ? ` (${profile.instagram})` : ""}`);
  }
}

async function cmdAutopilot(args: string[]) {
  const { values } = parseArgs({
    args,
    allowNegative: true,
    options: { publish: { type: "boolean" }, engine: { type: "string" } },
  });
  const record = await runAutopilot({ publish: values.publish ?? null, engine: parseEngine(values.engine) });
  if (record) printRecord(record);
  return { videoId: record?.id ?? null };
}

async function cmdUpload(args: string[]) {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { to: { type: "string" } } });
  const id = requireId(positionals, "npm run upload -- <id> [--to instagram,youtube,tiktok]");
  const { record, outcomes } = await publishVideo(id, values.to ? parsePlatforms(values.to) : null);
  printRecord(record);
  if (outcomes.some((outcome) => outcome.result === "failed")) process.exitCode = 1;
  return { videoId: record.id, outcomes };
}

function requireId(args: string[], usage: string): string {
  const [id] = args;
  if (!id) throw new Error(`Sebutkan id video: ${usage} (lihat id dengan: npm run list)`);
  return id;
}

function parseEngine(value: string | undefined): VideoRecord["engine"] | null {
  if (value === undefined) return null;
  if (value === "agent" || value === "template") return value;
  throw new Error(`--engine harus "agent" atau "template" (diberikan: ${value})`);
}

async function cmdRerender(args: string[]) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: { engine: { type: "string" }, direction: { type: "string" } },
  });
  const id = requireId(positionals, 'npm run rerender -- <id> [--engine agent|template] [--direction "arahan visual"]');
  const record = await rerenderVideo(id, parseEngine(values.engine), loadConfig(), values.direction ?? null);
  printRecord(record);
  return { videoId: record.id };
}

async function cmdVoice(args: string[]) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    allowNegative: true,
    options: { open: { type: "boolean", default: true } },
  });
  const [action, value] = positionals;
  if (action === "list") return printCloudVoices();
  if (action === "pakai") {
    const number = Number(value);
    if (!Number.isInteger(number) || number < 1) throw new Error("Pakai: npm run voice -- pakai <nomor> (nomor dari halaman suara)");
    return chooseVoice(number);
  }
  if (action === "mirip") return runVoiceAudition({ mode: "mirip", text: value, open: values.open });
  return runVoiceAudition({ mode: "semua", text: action, open: values.open });
}

async function cmdRevoice(args: string[]) {
  const record = await revoiceVideo(requireId(args, "npm run revoice -- <id>"));
  printRecord(record);
  return { videoId: record.id };
}

/** Ukuran still review: setengah resolusi (540×960) cukup untuk menilai komposisi, dan jauh lebih cepat. */
const STILL_SCALE = 0.5;

/** Render frame tertentu dari output/<id> jadi PNG (engine agent kalau visual/entry.tsx ada). */
async function cmdStills(args: string[]) {
  const id = requireId(args, "npx tsx src/cli/index.ts stills <id> 30,120,240");
  // PowerShell bisa memecah "30,120" jadi beberapa argumen; gabungkan lagi.
  const frames = args.slice(1).join(",").split(",").filter(Boolean).map(Number);
  if (frames.length === 0 || frames.some((frame) => !Number.isFinite(frame))) {
    throw new Error("Sebutkan frame, mis.: stills <id> 30,120,240");
  }
  const dir = videoDir(id);
  const props = loadProps(dir);
  const agent = fs.existsSync(agentEntry(dir));
  const files = await renderFrames(
    { entryPoint: agent ? agentEntry(dir) : paths.remotionEntry, props, publicDir: path.join(dir, "public"), webgl: agent },
    frames,
    path.join(agent ? visualDir(dir) : dir, "stills"),
    STILL_SCALE,
  );
  for (const file of files) console.log(file);
}

async function cmdCheck() {
  const statuses = await Promise.all(PLATFORMS.map(checkConnection));
  printConnections(statuses);
  if (!statuses.some((status) => status.ok) || statuses.some((status) => status.connected && !status.ok)) {
    process.exitCode = 1;
  }
}

async function cmdUi(args: string[]) {
  const { values } = parseArgs({
    args,
    allowNegative: true,
    options: { port: { type: "string" }, open: { type: "boolean", default: true } },
  });
  const port = values.port === undefined ? loadConfig().ui.port : Number(values.port);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error("--port harus angka 1024–65535.");
  await startUiServer({ port, open: values.open });
}

/** Hasil perintah (mis. id video baru) untuk dashboard web yang menjalankan CLI ini sebagai proses anak. */
async function run(command: string, args: string[]): Promise<unknown> {
  switch (command) {
    case "menu":
      return runMenu();
    case "ui":
      return cmdUi(args);
    case "script":
      return cmdScript(args);
    case "revise":
      return cmdRevise(args);
    case "take":
      return cmdTake(args);
    case "slogan":
      return cmdSlogan(args);
    case "make":
      return cmdMake(args);
    case "brand":
      return cmdBrand(args);
    case "autopilot":
      return cmdAutopilot(args);
    case "upload":
      return cmdUpload(args);
    case "list":
      printHistory(Number(args[0]) || 30);
      return;
    case "preview":
      return openStudio(requireId(args, "npm run preview -- <id>"));
    case "ig-setup":
      return runInstagramSetup();
    case "check":
      return cmdCheck();
    case "rerender":
      return cmdRerender(args);
    case "stills":
      return cmdStills(args);
    case "voice":
      return cmdVoice(args);
    case "revoice":
      return cmdRevoice(args);
    case "help":
    case "--help":
    case "-h":
      console.log(HELP);
      return;
    default:
      console.log(HELP);
      throw new Error(`Perintah tidak dikenal: ${command}`);
  }
}

async function main() {
  const [command = "menu", ...args] = process.argv.slice(2);
  // Hanya proses ini yang melapor ke dashboard; perintah CLI yang dijalankan Claude di dalamnya (stills) tidak.
  const resultFile = process.env.REELS_JOB_RESULT;
  delete process.env.REELS_JOB_RESULT;
  const result = await run(command, args);
  if (resultFile && result !== undefined) writeJsonFile(resultFile, result);
}

main().catch((error: Error) => {
  if (error.name === "ExitPromptError") return;
  log.error(error.message);
  process.exitCode = 1;
});

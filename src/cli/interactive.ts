import fs from "node:fs";
import path from "node:path";
import { checkbox, confirm, input, select } from "@inquirer/prompts";
import { loadConfig } from "../core/config";
import { slugify } from "../core/files";
import { log } from "../core/log";
import { paths } from "../core/paths";
import { PLATFORM_LABEL, PLATFORMS, type Platform } from "../core/platforms";
import { runInstagramSetup } from "../instagram";
import { checkConnection, connectedPlatforms } from "../pipeline/accounts";
import { runAutopilot } from "../pipeline/autopilot";
import { type BrandProfile, BrandProfileSchema, listBrands, saveBrand } from "../pipeline/brands";
import { isDelivered, loadHistory, type VideoRecord } from "../pipeline/history";
import { splitInspiration } from "../pipeline/inspiration";
import { findReferenceScript, produceVideo } from "../pipeline/produce";
import { publishVideo } from "../pipeline/publish";
import { brandAngleToIdea, proposeBrandAngles } from "../pipeline/script";
import { startUiServer } from "../ui/server";
import { openStudio, printConnections, printHistory, printRecord } from "./ui";

const HEX = /^#[0-9a-fA-F]{6}$/;
const stripQuotes = (value: string) => value.trim().replace(/^["']|["']$/g, "");

/** Brief brand diketik bebas, disimpan ke brands/<slug>.json supaya bisa dipakai ulang. */
export async function createBrandInteractive(): Promise<BrandProfile> {
  console.log("\nBuat profil brand baru (cukup isi nama + brief; sisanya opsional).\n");
  const name = await input({ message: "Nama brand:", required: true });
  const instagram = await input({ message: "Username IG brand (opsional, mis. @rucika_official):" });
  const brief = await input({
    message: "Brief brand — ketik bebas (produk, keunggulan, target audiens, CTA, hal yang dihindari):",
    required: true,
  });
  const primary = await input({
    message: "Warna utama brand #RRGGBB (opsional):",
    validate: (value) => value === "" || HEX.test(value) || "Format harus #RRGGBB",
  });
  const secondary = await input({
    message: "Warna kedua #RRGGBB (opsional):",
    validate: (value) => value === "" || HEX.test(value) || "Format harus #RRGGBB",
  });
  const logoInput = await input({
    message: "Path file logo PNG/JPG/SVG (opsional, boleh drag file ke terminal):",
    validate: (value) => value === "" || fs.existsSync(stripQuotes(value)) || "File tidak ditemukan",
  });

  let logo: string | undefined;
  if (logoInput) {
    const source = stripQuotes(logoInput);
    logo = path.join("brands", `${slugify(name)}-logo${path.extname(source).toLowerCase()}`);
    fs.mkdirSync(paths.brands, { recursive: true });
    fs.copyFileSync(source, path.join(paths.root, logo));
  }
  const profile = BrandProfileSchema.parse({
    name: name.trim(),
    instagram: instagram.trim() ? `@${instagram.trim().replace(/^@/, "")}` : undefined,
    brief: brief.trim(),
    colors: primary || secondary ? { primary: primary || undefined, secondary: secondary || undefined } : undefined,
    logo,
  });
  const slug = saveBrand(profile);
  log.ok(`Profil brand tersimpan: brands/${slug}.json (bisa diedit kapan saja)`);
  return profile;
}

async function pickBrand(): Promise<BrandProfile> {
  const brands = listBrands();
  const choice = await select<BrandProfile | "new">({
    message: "Brand mana?",
    choices: [
      ...brands.map(({ slug, profile }) => ({ name: profile.name, value: profile, description: `brands/${slug}.json` })),
      { name: "➕ Brand baru (ketik brief)", value: "new" as const },
    ],
  });
  return choice === "new" ? createBrandInteractive() : choice;
}

async function pickReference(): Promise<string | null> {
  const candidates = loadHistory()
    .filter((record) => findReferenceScript(record.id) !== null)
    .slice(-15)
    .reverse();
  if (candidates.length === 0) return null;
  return select<string | null>({
    message: "Tiru format video yang sudah ada?",
    choices: [
      { name: "Tidak, bebas", value: null },
      ...candidates.map((record) => ({ name: record.title, value: record.id, description: record.id })),
    ],
  });
}

async function pickEngine(): Promise<VideoRecord["engine"]> {
  const fallback = loadConfig().video.engine;
  return select<VideoRecord["engine"]>({
    message: "Gaya visual?",
    default: fallback,
    choices: [
      {
        name: "Animasi 3D custom (Claude membuat diorama + karakter khusus video ini, ±40–70 menit)",
        value: "agent",
        description: "Dunia 3D yang terus berkembang; karakter beraksi mengikuti setiap kalimat narasi.",
      },
      {
        name: "Template sederhana (±5–8 menit, tanpa animasi 3D)",
        value: "template",
        description:
          "Header babak + caption + ilustrasi emoji. Juga jadi cadangan kalau animasi 3D gagal; video cadangan tidak diposting otomatis.",
      },
    ],
  });
}

/** Platform terhubung yang belum menerima video ini. */
function pendingPlatforms(record: VideoRecord): Platform[] {
  return connectedPlatforms().filter((platform) => !isDelivered(record.posts[platform]));
}

async function postWithChoice(record: VideoRecord, pending: Platform[]): Promise<void> {
  const defaults = loadConfig().publish.platforms;
  const targets = await checkbox<Platform>({
    message: "Posting ke mana? (spasi = pilih, enter = lanjut)",
    choices: pending.map((platform) => ({
      name: PLATFORM_LABEL[platform],
      value: platform,
      checked: defaults.includes(platform),
      description: platform === "tiktok" ? "Masuk sebagai draft di inbox TikTok; selesaikan posting di aplikasi." : undefined,
    })),
  });
  if (targets.length === 0) return;
  printRecord((await publishVideo(record.id, targets)).record);
}

async function offerUpload(record: VideoRecord): Promise<void> {
  const pending = pendingPlatforms(record);
  if (pending.length === 0) {
    log.info("Belum ada akun yang terhubung, jadi belum bisa posting. Hubungkan lewat dashboard: npm run ui → Akun");
    return;
  }
  const message =
    record.status === "needs_review"
      ? "Video ditandai perlu review. Tetap posting sekarang?"
      : "Posting sekarang? (pilih No kalau mau cek videonya dulu)";
  if (await confirm({ message, default: false })) await postWithChoice(record, pending);
}

async function makeFromIdea(): Promise<void> {
  const answer = await input({
    message:
      'Mau bikin apa dari nol? (cukup nama bendanya, mis. "kamar mandi"; boleh tambah poin wajib, atau tempel link Reel Instagram sebagai video referensi):',
    required: true,
  });
  const { idea, url } = splitInspiration(answer);
  const refId = await pickReference();
  const engine = await pickEngine();
  const record = await produceVideo({
    idea,
    brand: null,
    refId,
    inspirationUrl: url,
    theme: null,
    research: null,
    voice: null,
    engine,
    source: "manual",
  });
  printRecord(record);
  await offerUpload(record);
}

async function makeBrandVideo(): Promise<void> {
  const config = loadConfig();
  const brand = await pickBrand();
  let idea = await input({ message: "Ide video untuk brand ini (kosongkan biar Claude kasih 5 opsi):" });
  if (!idea.trim()) {
    const hint = await input({ message: "Arahan tambahan untuk Claude (opsional, mis. 'fokus anti bocor'):" });
    const angles = await proposeBrandAngles(config, brand, hint);
    const angle = await select({
      message: "Pilih angle video:",
      choices: angles.map((option) => ({
        name: `${option.title} — "${option.hook}"`,
        value: option,
        description: `Brand: ${option.brandTieIn}`,
      })),
    });
    idea = brandAngleToIdea(angle);
  }
  const refId = await pickReference();
  const engine = await pickEngine();
  const record = await produceVideo({
    idea,
    brand,
    refId,
    inspirationUrl: null,
    theme: null,
    research: null,
    voice: null,
    engine,
    source: "manual",
  });
  printRecord(record);
  await offerUpload(record);
}

async function uploadExisting(): Promise<void> {
  if (connectedPlatforms().length === 0) {
    log.info("Belum ada akun yang terhubung. Hubungkan lewat dashboard: npm run ui → Akun");
    return;
  }
  const pending = loadHistory()
    .filter((record) => pendingPlatforms(record).length > 0)
    .reverse();
  if (pending.length === 0) {
    log.info("Semua video sudah diposting ke akun yang terhubung.");
    return;
  }
  const record = await select({
    message: "Video mana yang mau diposting?",
    choices: pending.map((item) => ({ name: `${item.title} (${item.status})`, value: item, description: item.id })),
  });
  await postWithChoice(record, pendingPlatforms(record));
}

async function previewVideo(): Promise<void> {
  const records = loadHistory().slice(-20).reverse();
  if (records.length === 0) {
    log.info("Belum ada video.");
    return;
  }
  const id = await select({
    message: "Preview video mana?",
    choices: records.map((record) => ({ name: record.title, value: record.id, description: record.id })),
  });
  await openStudio(id);
}

type MenuAction =
  | "ui"
  | "idea"
  | "brand"
  | "autopilot"
  | "upload"
  | "history"
  | "preview"
  | "ig-setup"
  | "check"
  | "exit";

export async function runMenu(): Promise<void> {
  console.log("\n🎬  Reels Autopilot — Claude + Remotion → Instagram · YouTube Shorts · TikTok\n");
  for (;;) {
    const action = await select<MenuAction>({
      message: "Mau ngapain?",
      choices: [
        { name: "Buka dashboard web (semua fitur di browser)", value: "ui" },
        { name: "Bikin video dari ide", value: "idea" },
        { name: "Bikin video brand / endorse", value: "brand" },
        { name: "Jalankan autopilot sekali (cari ide → video → posting)", value: "autopilot" },
        { name: "Posting video yang sudah jadi", value: "upload" },
        { name: "Riwayat video", value: "history" },
        { name: "Preview video di Remotion Studio", value: "preview" },
        { name: "Setup koneksi Instagram (token)", value: "ig-setup" },
        { name: "Cek koneksi Instagram, YouTube, TikTok", value: "check" },
        { name: "Keluar", value: "exit" },
      ],
    });
    if (action === "exit") return;
    try {
      switch (action) {
        case "ui":
          await startUiServer({ port: loadConfig().ui.port, open: true });
          return;
        case "idea":
          await makeFromIdea();
          break;
        case "brand":
          await makeBrandVideo();
          break;
        case "autopilot": {
          const record = await runAutopilot({ publish: null, engine: null });
          if (record) printRecord(record);
          break;
        }
        case "upload":
          await uploadExisting();
          break;
        case "history":
          printHistory(30);
          break;
        case "preview":
          await previewVideo();
          break;
        case "ig-setup":
          await runInstagramSetup();
          break;
        case "check":
          printConnections(await Promise.all(PLATFORMS.map(checkConnection)));
          break;
      }
    } catch (error) {
      if ((error as Error).name === "ExitPromptError") throw error;
      log.error((error as Error).message);
    }
  }
}

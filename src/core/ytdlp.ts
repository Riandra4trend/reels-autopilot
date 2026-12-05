import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { findOnPath } from "./files";
import { log } from "./log";
import { paths } from "./paths";

/**
 * yt-dlp mengunduh video dari Instagram (dan situs lain). Urutan: YTDLP_BIN, yt-dlp di PATH, lalu salinan resmi di
 * data/tools yang diunduh otomatis dari rilis GitHub-nya (checksum SHA-256 dicocokkan) dan diperbarui tiap minggu,
 * karena Instagram sering berubah dan yt-dlp lama berhenti bekerja.
 */

const RELEASES = "https://github.com/yt-dlp/yt-dlp/releases/latest/download";
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const run = promisify(execFile);

/** Biner mandiri resmi (tanpa Python) untuk platform ini. */
function releaseAsset(): string | null {
  const { platform, arch } = process;
  if (platform === "win32") return arch === "arm64" ? "yt-dlp_arm64.exe" : arch === "ia32" ? "yt-dlp_x86.exe" : "yt-dlp.exe";
  if (platform === "darwin") return "yt-dlp_macos";
  if (platform === "linux") return arch === "arm64" ? "yt-dlp_linux_aarch64" : arch === "x64" ? "yt-dlp_linux" : null;
  return null;
}

/** Hash SHA-256 `asset` dari isi SHA2-256SUMS rilis ("<hash>  <nama file>" per baris). */
export function releaseChecksum(sums: string, asset: string): string | null {
  for (const line of sums.split(/\r?\n/)) {
    const [hash, name] = line.trim().split(/\s+/);
    if (name === asset && /^[a-f0-9]{64}$/i.test(hash ?? "")) return hash.toLowerCase();
  }
  return null;
}

async function download(url: string): Promise<Buffer> {
  const response = await fetch(url, { signal: AbortSignal.timeout(180_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status} saat mengunduh ${url}`);
  return Buffer.from(await response.arrayBuffer());
}

async function installRelease(file: string, asset: string): Promise<void> {
  log.info("Mengunduh yt-dlp (pengunduh video referensi, ±25 MB)...");
  const [binary, sums] = await Promise.all([download(`${RELEASES}/${asset}`), download(`${RELEASES}/SHA2-256SUMS`)]);
  const expected = releaseChecksum(sums.toString("utf8"), asset);
  if (!expected || crypto.createHash("sha256").update(binary).digest("hex") !== expected) {
    throw new Error("Unduhan yt-dlp tidak cocok dengan checksum rilis resminya, jadi tidak dipakai. Coba lagi nanti.");
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, binary, { mode: 0o755 });
  fs.renameSync(tmp, file);
}

async function ytdlpBin(): Promise<string> {
  const explicit = process.env.YTDLP_BIN;
  if (explicit) {
    if (!fs.existsSync(explicit)) throw new Error(`YTDLP_BIN menunjuk ke file yang tidak ada: ${explicit}`);
    return explicit;
  }
  const installed = findOnPath(process.platform === "win32" ? ["yt-dlp.exe"] : ["yt-dlp"]);
  if (installed) return installed;
  const asset = releaseAsset();
  if (!asset) throw new Error("yt-dlp belum terpasang: install dari https://github.com/yt-dlp/yt-dlp lalu isi YTDLP_BIN di .env.");
  const file = path.join(paths.tools, asset);
  const stat = fs.statSync(file, { throwIfNoEntry: false });
  if (!stat) {
    await installRelease(file, asset);
  } else if (Date.now() - stat.mtimeMs > MAX_AGE_MS) {
    try {
      await installRelease(file, asset);
    } catch (error) {
      log.warn(`yt-dlp belum bisa diperbarui (${(error as Error).message}); memakai versi yang ada.`);
    }
  }
  return file;
}

/** Jalankan yt-dlp; gagal → Error berisi baris "ERROR:" terakhir dari yt-dlp. */
export async function runYtDlp(args: string[], timeoutMs: number): Promise<string> {
  const bin = await ytdlpBin();
  try {
    const { stdout } = await run(bin, args, { timeout: timeoutMs, windowsHide: true, maxBuffer: 32 * 1024 * 1024, encoding: "utf8" });
    return stdout;
  } catch (error) {
    const { stderr, killed } = error as { stderr?: string; killed?: boolean };
    if (killed) throw new Error(`yt-dlp tidak selesai dalam ${Math.round(timeoutMs / 1000)} detik.`);
    const lines = (stderr ?? "").split(/\r?\n/).filter(Boolean);
    throw new Error(lines.findLast((line) => line.startsWith("ERROR:"))?.slice(6).trim() ?? lines.at(-1) ?? (error as Error).message);
  }
}

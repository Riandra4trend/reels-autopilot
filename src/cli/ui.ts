import path from "node:path";
import { styleText } from "node:util";
import spawn from "cross-spawn";
import { log } from "../core/log";
import { paths, videoDir } from "../core/paths";
import { type ConnectionStatus, PLATFORM_LABEL, PLATFORMS, type Platform } from "../core/platforms";
import { agentEntry } from "../pipeline/agent-visual";
import { findRecord, loadHistory, type PlatformPost, type VideoRecord } from "../pipeline/history";
import { loadProps } from "../pipeline/produce";

const STATUS_LABEL: Record<VideoRecord["status"], string> = {
  rendered: "siap posting",
  needs_review: "perlu review",
};

const SHORT_LABEL: Record<Platform, string> = { instagram: "IG", youtube: "YT", tiktok: "TT" };

const POST_LABEL: Record<PlatformPost["state"], string> = {
  posted: "terposting",
  inbox: "draft di inbox TikTok",
  failed: "gagal",
};

function postLine(post: PlatformPost): string {
  const detail = post.state === "failed" ? post.error : (post.url ?? post.note);
  return `${POST_LABEL[post.state]}${detail ? ` — ${detail}` : ""}`;
}

export function printRecord(record: VideoRecord): void {
  const dir = videoDir(record.id);
  console.log("");
  console.log(styleText("bold", `🎬 ${record.title}`));
  console.log(`   id       : ${record.id}`);
  console.log(`   status   : ${STATUS_LABEL[record.status]}`);
  console.log(`   durasi   : ${record.durationSec.toFixed(1)} detik · tema ${record.theme} · fakta ${record.confidence}`);
  console.log(`   visual   : ${record.engine === "agent" ? "animasi custom Claude" : "template"}`);
  if (record.engineNote) console.log(styleText("yellow", `   ⚠ ${record.engineNote}`));
  console.log(`   video    : ${path.join(dir, "video.mp4")}`);
  console.log(`   cover    : ${path.join(dir, "cover.jpg")}`);
  console.log(`   caption  : ${path.join(dir, "caption.txt")} (boleh diedit sebelum posting)`);
  for (const platform of PLATFORMS) {
    const post = record.posts[platform];
    if (!post) continue;
    const line = `   ${platform.padEnd(9)}: ${postLine(post)}`;
    console.log(post.state === "failed" ? styleText("red", line) : line);
  }
  for (const reason of record.reviewReasons) console.log(styleText("yellow", `   ⚠ ${reason}`));
  console.log(styleText("gray", `   Preview di Remotion Studio: npm run preview -- ${record.id}`));
  console.log(styleText("gray", `   Posting ke akun terhubung : npm run upload -- ${record.id} [--to instagram,youtube,tiktok]`));
  console.log("");
}

export function printHistory(limit: number): void {
  const records = loadHistory().slice(-limit).reverse();
  if (records.length === 0) {
    console.log("Belum ada video. Mulai dengan: npm start");
    return;
  }
  const mark: Record<PlatformPost["state"], string> = { posted: "✓", inbox: "…", failed: "✗" };
  for (const record of records) {
    const status = STATUS_LABEL[record.status].padEnd(12);
    const brand = record.brand ? styleText("magenta", ` [${record.brand}]`) : "";
    const posts = PLATFORMS.map((platform) => {
      const post = record.posts[platform];
      return `${SHORT_LABEL[platform]}${post ? mark[post.state] : "-"}`;
    }).join(" ");
    console.log(`${record.id}  ${status} ${posts}  ${record.durationSec.toFixed(0).padStart(3)}s  ${record.title}${brand}`);
  }
}

/** Buka Remotion Studio dengan props + aset video tertentu (Ctrl+C untuk menutup). */
export async function openStudio(id: string): Promise<void> {
  const record = findRecord(id);
  const dir = videoDir(record.id);
  const propsFile = path.join(dir, "props.json");
  loadProps(dir);
  log.info("Membuka Remotion Studio... (Ctrl+C untuk menutup)");
  const entry = record.engine === "agent" ? agentEntry(dir) : paths.remotionEntry;
  const { promise, resolve } = Promise.withResolvers<void>();
  const child = spawn(
    "npx",
    ["remotion", "studio", entry, `--props=${propsFile}`, `--public-dir=${path.join(dir, "public")}`],
    { cwd: paths.root, stdio: "inherit" },
  );
  child.on("close", () => resolve());
  child.on("error", (error) => {
    log.error(`Gagal membuka Studio: ${error.message}`);
    resolve();
  });
  return promise;
}

export function printConnections(statuses: ConnectionStatus[]): void {
  for (const status of statuses) {
    const label = PLATFORM_LABEL[status.platform];
    if (!status.connected) log.info(`${label}: belum terhubung (npm run ui → Akun)`);
    else if (status.ok) log.ok(`${label}: terhubung sebagai ${status.account ?? "?"}`);
    else log.warn(`${label}: terhubung sebagai ${status.account ?? "?"}, tapi ada masalah`);
    for (const detail of status.details) log.info(`   ${detail}`);
    if (status.connected) for (const problem of status.problems) log.warn(`   ${problem}`);
  }
}

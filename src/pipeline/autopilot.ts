import fs from "node:fs";
import { type AppConfig, loadConfig } from "../core/config";
import { readJsonFile, writeJsonFile } from "../core/files";
import { log } from "../core/log";
import { paths } from "../core/paths";
import { connectedPlatforms } from "./accounts";
import { recentTitles, type VideoRecord } from "./history";
import { markQueuedIdeaDone, peekQueuedIdea } from "./idea-queue";
import { splitInspiration } from "./inspiration";
import { produceVideo } from "./produce";
import { publishVideo } from "./publish";
import { brainstormIdeas, pickBestIdea } from "./script";

/** Lock dianggap basi setelah 3 jam (proses mati / PC sleep). */
const LOCK_STALE_MS = 3 * 60 * 60 * 1000;

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function acquireLock(): boolean {
  const lock = readJsonFile<{ pid: number; startedAt: string } | null>(paths.autopilotLock, null);
  if (lock && isProcessAlive(lock.pid) && Date.now() - Date.parse(lock.startedAt) < LOCK_STALE_MS) return false;
  writeJsonFile(paths.autopilotLock, { pid: process.pid, startedAt: new Date().toISOString() });
  return true;
}

async function chooseIdea(config: AppConfig): Promise<{ idea: string; fromQueue: boolean }> {
  const queued = peekQueuedIdea(paths.ideasQueue);
  if (queued) {
    log.info(`Ide dari antrian content/ideas.txt: ${queued}`);
    return { idea: queued, fromQueue: true };
  }
  log.step("Antrian ide kosong, Claude brainstorming topik baru...");
  const best = pickBestIdea(await brainstormIdeas(config, recentTitles()));
  log.info(`Ide terpilih: ${best.title} (familiar ${best.familiarity}/10, kejutan ${best.surprise}/10)`);
  return { idea: `${best.title}\nHook: ${best.hook}\nAlur: ${best.angle}`, fromQueue: false };
}

export type AutopilotOptions = {
  /** null = ikut reels.config.json (autopilot.publish). */
  publish: boolean | null;
  /** null = ikut reels.config.json (video.engine). */
  engine: VideoRecord["engine"] | null;
};

/** Satu siklus: pilih ide -> produksi video -> posting (kalau lolos quality gate). Dipanggil Task Scheduler. */
export async function runAutopilot(options: AutopilotOptions, config: AppConfig = loadConfig()): Promise<VideoRecord | null> {
  if (!acquireLock()) {
    log.warn("Autopilot lain masih berjalan (data/autopilot.lock). Siklus ini dilewati.");
    return null;
  }
  try {
    const shouldPublish = options.publish ?? config.autopilot.publish;
    const connected = connectedPlatforms();
    const targets = config.publish.platforms.filter((platform) => connected.includes(platform));
    if (shouldPublish && targets.length === 0) {
      log.warn("Belum ada akun tujuan yang terhubung (npm run ui → Akun). Video tetap dibuat tapi tidak diposting.");
    }
    const { idea, fromQueue } = await chooseIdea(config);
    // Baris antrian boleh berisi link Reel Instagram (+ arahan): isinya jadi bahan naskah.
    const { idea: brief, url } = splitInspiration(idea);
    const record = await produceVideo(
      {
        idea: brief,
        brand: null,
        refId: null,
        inspirationUrl: url,
        theme: null,
        research: null,
        voice: null,
        engine: options.engine,
        source: "autopilot",
      },
      config,
    );
    if (fromQueue) markQueuedIdeaDone(paths.ideasQueue, paths.ideasDone, idea, record.id);

    if (!shouldPublish || targets.length === 0) return record;
    if (record.status === "needs_review") {
      log.warn(`Tidak diposting otomatis (perlu review). Cek lalu jalankan: npm run upload -- ${record.id}`);
      return record;
    }
    return (await publishVideo(record.id, targets, config)).record;
  } finally {
    fs.rmSync(paths.autopilotLock, { force: true });
  }
}

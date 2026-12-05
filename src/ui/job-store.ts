import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { writeJsonFile } from "../core/files";
import type { LogEntry } from "../core/log";
import { paths } from "../core/paths";
import type { Job, JobKind } from "./jobs";

/**
 * Riwayat proses dashboard di disk (data/jobs/) supaya log dan hasilnya tetap ada setelah dashboard ditutup:
 * `<id>.json` = data job tanpa log (ditulis ulang saat mulai & selesai), `<id>.jsonl` = satu LogEntry per baris
 * (ditambah setiap ada log, jadi tetap utuh kalau dashboard berhenti mendadak).
 */

/** Pesan untuk job yang masih "running" waktu dashboard berhenti. */
export const INTERRUPTED_ERROR =
  "Dashboard ditutup saat proses ini berjalan. Naskah dan take narasi yang sudah tersimpan tetap aman; jalankan lagi tahap yang terputus.";

const JOB_ID = /^[A-Za-z0-9-]+$/;

const JobMetaSchema = z.object({
  id: z.string().regex(JOB_ID),
  kind: z.string(),
  title: z.string(),
  videoId: z.string().nullable(),
  draftId: z.string().nullable(),
  state: z.enum(["running", "done", "failed", "canceled", "interrupted"]),
  startedAt: z.string(),
  endedAt: z.string().nullable(),
  error: z.string().nullable(),
  result: z.unknown(),
});

const LogEntrySchema = z.object({
  time: z.string(),
  level: z.enum(["info", "step", "ok", "warn", "error"]),
  message: z.string(),
});

const metaFile = (dir: string, id: string) => path.join(dir, `${id}.json`);
const logFile = (dir: string, id: string) => path.join(dir, `${id}.jsonl`);

export function saveJob(job: Job, dir: string = paths.jobs): void {
  const { logs: _logs, ...meta } = job;
  writeJsonFile(metaFile(dir, job.id), meta);
}

export function appendJobLog(id: string, entry: LogEntry, dir: string = paths.jobs): void {
  fs.mkdirSync(dir, { recursive: true });
  fs.appendFileSync(logFile(dir, id), `${JSON.stringify(entry)}\n`);
}

export function removeJob(id: string, dir: string = paths.jobs): void {
  fs.rmSync(metaFile(dir, id), { force: true });
  fs.rmSync(logFile(dir, id), { force: true });
}

/** `maxLines` baris terakhir; baris rusak (mis. terpotong saat PC mati) dilewati. */
function readLogs(dir: string, id: string, maxLines: number): LogEntry[] {
  const file = logFile(dir, id);
  if (!fs.existsSync(file)) return [];
  const entries: LogEntry[] = [];
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try {
      const parsed = LogEntrySchema.safeParse(JSON.parse(line));
      if (parsed.success) entries.push(parsed.data);
    } catch {
      // Baris setengah tertulis.
    }
  }
  return entries.slice(-maxLines);
}

/**
 * Muat riwayat proses, terlama dulu, paling banyak `keep` job (sisanya dihapus dari disk). Job yang tercatat masih
 * berjalan berarti dashboard berhenti di tengah jalan: ditandai "interrupted" dan disimpan begitu.
 */
export function loadJobs(keep: number, maxLogLines: number, dir: string = paths.jobs): Job[] {
  if (!fs.existsSync(dir)) return [];
  const jobs: Job[] = [];
  for (const file of fs.readdirSync(dir)) {
    if (!file.endsWith(".json")) continue;
    const id = file.slice(0, -".json".length);
    let meta: z.infer<typeof JobMetaSchema>;
    try {
      const parsed = JobMetaSchema.safeParse(JSON.parse(fs.readFileSync(metaFile(dir, id), "utf8")));
      if (!parsed.success || parsed.data.id !== id) continue;
      meta = parsed.data;
    } catch {
      continue;
    }
    const job: Job = { ...meta, kind: meta.kind as JobKind, logs: readLogs(dir, id, maxLogLines) };
    if (job.state === "running") {
      job.state = "interrupted";
      job.endedAt = job.logs.at(-1)?.time ?? job.startedAt;
      job.error = INTERRUPTED_ERROR;
      saveJob(job, dir);
    }
    jobs.push(job);
  }
  jobs.sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  const excess = Math.max(0, jobs.length - keep);
  for (const job of jobs.slice(0, excess)) removeJob(job.id, dir);
  return jobs.slice(excess);
}

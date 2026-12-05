import { type ChildProcess, spawn } from "node:child_process";
import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { LogEntry, LogLevel } from "../core/log";
import { paths } from "../core/paths";
import { HttpError } from "./http";
import { appendJobLog, INTERRUPTED_ERROR, loadJobs, removeJob, saveJob } from "./job-store";

export type JobKind =
  | "script"
  | "revise"
  | "take"
  | "preview"
  | "slogan"
  | "make"
  | "autopilot"
  | "publish"
  | "rerender"
  | "revoice"
  | "angles"
  | "voice"
  | "schedule";

export type Job = {
  id: string;
  kind: JobKind;
  title: string;
  videoId: string | null;
  /** Naskah (data/drafts/<id>.json) yang sedang diproses job ini (rekam narasi, dijadikan video). */
  draftId: string | null;
  /** "interrupted" = dashboard berhenti saat job ini masih berjalan (dipulihkan dari data/jobs/). */
  state: "running" | "done" | "failed" | "canceled" | "interrupted";
  startedAt: string;
  endedAt: string | null;
  error: string | null;
  /** JSON yang ditulis perintah CLI lewat REELS_JOB_RESULT (mis. id video baru). */
  result: unknown;
  logs: LogEntry[];
};

export type JobSummary = Omit<Job, "logs"> & { lastLog: LogEntry | null };

/**
 * Event dashboard: "job" (JobSummary), "log" ({ jobId, entry }), "videos" ({}), "drafts" ({}), "voices" ({}: slogan
 * atau suara default berubah), "connections" ({}).
 */
export const uiEvents = new EventEmitter().setMaxListeners(200);

/** Proses berat (Claude, TTS, render) dijalankan satu per satu supaya PC dan kuota Claude tidak kewalahan. */
const HEAVY: Partial<Record<JobKind, true>> = { script: true, revise: true, make: true, autopilot: true, rerender: true, revoice: true, voice: true };
/** Job yang hanya boleh berjalan satu sekaligus (menulis file bersama, mis. kandidat slogan). */
const SINGLETON: Partial<Record<JobKind, true>> = { slogan: true };
/** Job yang mengubah riwayat video: daftar video di dashboard dimuat ulang setelah selesai. */
const TOUCHES_VIDEOS: Partial<Record<JobKind, true>> = { make: true, autopilot: true, publish: true, rerender: true, revoice: true };
/** Job yang mengubah naskah atau rekamannya (tulis naskah, take, cuplikan, jadi video): naskah dimuat ulang. */
const TOUCHES_DRAFTS: Partial<Record<JobKind, true>> = { script: true, revise: true, take: true, preview: true, make: true };
/** Job yang mengubah slogan tetap. */
const TOUCHES_VOICES: Partial<Record<JobKind, true>> = { slogan: true };
const KEEP_JOBS = 50;
const MAX_LOG_LINES = 5000;
/** Format baris src/core/log.ts: "[12:34:56] STEP  pesan". */
const LOG_LINE = /^\[\d{2}:\d{2}:\d{2}\] (INFO|STEP|OK|WARN|ERROR)\s+(.*)$/;
/** Kode warna ANSI (diawali karakter ESC) dari output proses anak. */
const ANSI = /\x1b\[[0-9;]*[A-Za-z]/g;

type Entry = { job: Job; child: ChildProcess | null; canceled: boolean };

const jobs = new Map<string, Entry>();

/** Riwayat disimpan ke disk; gagal menulis tidak boleh menghentikan proses yang sedang berjalan. */
function persist(write: () => void): void {
  try {
    write();
  } catch {
    // Disk penuh / file terkunci: log tetap ada di memori selama dashboard berjalan.
  }
}

/** Muat riwayat proses dari sesi dashboard sebelumnya (data/jobs/). Dipanggil sekali saat dashboard mulai. */
export function restoreJobs(): void {
  for (const job of loadJobs(KEEP_JOBS, MAX_LOG_LINES)) {
    if (!jobs.has(job.id)) jobs.set(job.id, { job, child: null, canceled: false });
  }
}

export function summarize(job: Job): JobSummary {
  const { logs, ...rest } = job;
  return { ...rest, lastLog: logs.at(-1) ?? null };
}

export function listJobs(): JobSummary[] {
  return [...jobs.values()].map((entry) => summarize(entry.job)).reverse();
}

export function getJob(id: string): Job {
  const entry = jobs.get(id);
  if (!entry) throw new HttpError(404, "Proses tidak ditemukan (riwayat hanya menyimpan 50 proses terakhir).");
  return entry.job;
}

/** Job yang sedang berjalan untuk video ini (posting, render ulang, …). */
export function activeJobFor(videoId: string): Job | null {
  for (const { job } of jobs.values()) {
    if (job.state === "running" && job.videoId === videoId) return job;
  }
  return null;
}

/** Job yang sedang berjalan untuk naskah ini (naskah dikunci selama dijadikan video). */
export function activeJobForDraft(draftId: string): Job | null {
  for (const { job } of jobs.values()) {
    if (job.state === "running" && job.draftId === draftId) return job;
  }
  return null;
}

/** Job jenis ini yang sedang berjalan (mis. rekam slogan). */
export function activeJobOfKind(kind: JobKind): Job | null {
  for (const { job } of jobs.values()) {
    if (job.state === "running" && job.kind === kind) return job;
  }
  return null;
}

function addLog(job: Job, entry: LogEntry): void {
  job.logs.push(entry);
  if (job.logs.length > MAX_LOG_LINES) job.logs.splice(0, job.logs.length - MAX_LOG_LINES);
  uiEvents.emit("log", { jobId: job.id, entry });
  persist(() => appendJobLog(job.id, entry));
}

function parseLine(raw: string, fromStderr: boolean): LogEntry | null {
  const line = raw.replace(ANSI, "").trimEnd();
  if (!line.trim()) return null;
  const time = new Date().toISOString();
  const match = LOG_LINE.exec(line);
  if (match) return { time, level: match[1].toLowerCase() as LogLevel, message: match[2] };
  return { time, level: fromStderr ? "warn" : "info", message: line };
}

function ensureNoConflict(kind: JobKind, videoId: string | null, draftId: string | null): void {
  for (const { job } of jobs.values()) {
    if (job.state !== "running") continue;
    if (draftId && job.draftId === draftId) throw new HttpError(409, `Naskah ini sedang diproses: "${job.title}".`);
    if (HEAVY[kind] && HEAVY[job.kind]) {
      throw new HttpError(409, `Masih ada proses berat yang berjalan: "${job.title}". Tunggu selesai atau batalkan dulu.`);
    }
    if (SINGLETON[kind] && job.kind === kind) throw new HttpError(409, `Proses yang sama masih berjalan: "${job.title}".`);
    if (videoId && job.videoId === videoId) throw new HttpError(409, `Video ini sedang diproses: "${job.title}".`);
  }
}

function finish(entry: Entry, code: number | null, failure: string | null, resultFile: string | null): void {
  const { job } = entry;
  if (job.state !== "running") return;
  if (resultFile && fs.existsSync(resultFile)) {
    try {
      job.result = JSON.parse(fs.readFileSync(resultFile, "utf8"));
    } catch {
      job.result = null;
    }
    fs.rmSync(resultFile, { force: true });
  }
  job.endedAt = new Date().toISOString();
  if (entry.canceled) {
    job.state = "canceled";
    job.error = "Dibatalkan.";
  } else if (code === 0 && !failure) {
    job.state = "done";
  } else {
    job.state = "failed";
    const lastError = job.logs.findLast((line) => line.level === "error")?.message;
    job.error = failure ?? lastError ?? `Proses berhenti dengan kode ${code ?? "?"}.`;
  }
  entry.child = null;
  persist(() => saveJob(job));
  uiEvents.emit("job", summarize(job));
  if (TOUCHES_VIDEOS[job.kind]) uiEvents.emit("videos", {});
  if (TOUCHES_DRAFTS[job.kind]) uiEvents.emit("drafts", {});
  if (TOUCHES_VOICES[job.kind]) uiEvents.emit("voices", {});
}

function prune(): void {
  const finished = [...jobs.values()].filter((entry) => entry.job.state !== "running");
  for (const entry of finished.slice(0, Math.max(0, jobs.size - KEEP_JOBS))) {
    jobs.delete(entry.job.id);
    persist(() => removeJob(entry.job.id));
  }
}

type JobSpec = { kind: JobKind; title: string; videoId?: string | null; draftId?: string | null };

function startProcess(spec: JobSpec, command: string, args: string[], env: NodeJS.ProcessEnv, resultFile: string | null) {
  const videoId = spec.videoId ?? null;
  const draftId = spec.draftId ?? null;
  ensureNoConflict(spec.kind, videoId, draftId);
  const job: Job = {
    id: crypto.randomUUID(),
    kind: spec.kind,
    title: spec.title,
    videoId,
    draftId,
    state: "running",
    startedAt: new Date().toISOString(),
    endedAt: null,
    error: null,
    result: null,
    logs: [],
  };
  // Di luar Windows proses anak dibuat jadi grup sendiri supaya Batalkan ikut menghentikan Claude/Chrome/ffmpeg-nya.
  const child = spawn(command, args, {
    cwd: paths.root,
    env,
    windowsHide: true,
    detached: process.platform !== "win32",
    stdio: ["ignore", "pipe", "pipe"],
  });
  const entry: Entry = { job, child, canceled: false };
  jobs.set(job.id, entry);
  persist(() => saveJob(job));
  prune();
  for (const [stream, fromStderr] of [
    [child.stdout, false],
    [child.stderr, true],
  ] as const) {
    let pending = "";
    stream.setEncoding("utf8");
    stream.on("data", (chunk: string) => {
      const lines = (pending + chunk).split(/\r?\n/);
      pending = lines.pop() ?? "";
      for (const line of lines) {
        const parsed = parseLine(line, fromStderr);
        if (parsed) addLog(job, parsed);
      }
    });
    stream.on("end", () => {
      const parsed = parseLine(pending, fromStderr);
      if (parsed) addLog(job, parsed);
      pending = "";
    });
  }
  child.on("error", (error) => finish(entry, null, `Gagal menjalankan proses: ${error.message}`, resultFile));
  child.on("close", (code) => finish(entry, code, null, resultFile));
  uiEvents.emit("job", summarize(job));
  return summarize(job);
}

/** Jalankan perintah CLI (src/cli/index.ts) sebagai proses anak: terisolasi dari dashboard dan bisa dibatalkan. */
export function startCliJob(spec: JobSpec & { args: string[] }): JobSummary {
  const resultFile = path.join(os.tmpdir(), `reels-job-${crypto.randomUUID()}.json`);
  return startProcess(
    spec,
    process.execPath,
    ["--import", "tsx", paths.cli, ...spec.args],
    { ...process.env, REELS_JOB_RESULT: resultFile, NO_COLOR: "1" },
    resultFile,
  );
}

/** Jalankan program lain (mis. skrip PowerShell jadwal) sebagai job. */
export function startCommandJob(spec: JobSpec & { command: string; args: string[] }): JobSummary {
  return startProcess(spec, spec.command, spec.args, process.env, null);
}

function kill(entry: Entry): void {
  const pid = entry.child?.pid;
  if (!pid) return;
  entry.canceled = true;
  if (process.platform === "win32") {
    spawn("taskkill", ["/pid", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" }).on("error", () => undefined);
  } else {
    try {
      process.kill(-pid, "SIGTERM");
    } catch {
      entry.child?.kill("SIGTERM");
    }
  }
}

export function cancelJob(id: string): JobSummary {
  const entry = jobs.get(id);
  if (!entry) throw new HttpError(404, "Proses tidak ditemukan.");
  if (entry.job.state === "running" && !entry.canceled) {
    addLog(entry.job, { time: new Date().toISOString(), level: "warn", message: "Membatalkan proses…" });
    kill(entry);
  }
  return summarize(entry.job);
}

/** Dashboard ditutup: hentikan semua proses anak dan catat job yang terputus sebelum proses dashboard keluar. */
export function cancelAllJobs(): void {
  for (const entry of jobs.values()) {
    if (entry.job.state !== "running") continue;
    kill(entry);
    entry.job.state = "interrupted";
    entry.job.endedAt = new Date().toISOString();
    entry.job.error = INTERRUPTED_ERROR;
    persist(() => saveJob(entry.job));
  }
}

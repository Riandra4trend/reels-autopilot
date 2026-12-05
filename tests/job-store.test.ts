import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { appendJobLog, INTERRUPTED_ERROR, loadJobs, saveJob } from "../src/ui/job-store";
import type { Job } from "../src/ui/jobs";

const job = (id: string, startedAt: string, extra: Partial<Job> = {}): Job => ({
  id,
  kind: "take",
  title: `Rekam narasi ${id}`,
  videoId: null,
  draftId: "20261130-es-jeruk",
  state: "running",
  startedAt,
  endedAt: null,
  error: null,
  result: null,
  logs: [],
  ...extra,
});

describe("job store (riwayat proses dashboard di disk)", () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "reels-jobs-"));
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("restores a finished job with its result and full log after a dashboard restart", () => {
    saveJob(job("a", "2026-11-30T10:00:00.000Z", { kind: "script", draftId: null }), dir);
    appendJobLog("a", { time: "2026-11-30T10:00:01.000Z", level: "step", message: "Menulis naskah" }, dir);
    appendJobLog("a", { time: "2026-11-30T10:02:00.000Z", level: "ok", message: "Naskah tersimpan" }, dir);
    saveJob(
      job("a", "2026-11-30T10:00:00.000Z", {
        kind: "script",
        draftId: null,
        state: "done",
        endedAt: "2026-11-30T10:02:00.000Z",
        result: { draftId: "20261130-es-jeruk" },
      }),
      dir,
    );

    const [restored] = loadJobs(50, 5000, dir);
    expect(restored).toMatchObject({ state: "done", result: { draftId: "20261130-es-jeruk" }, error: null });
    expect(restored.logs.map((entry) => entry.message)).toEqual(["Menulis naskah", "Naskah tersimpan"]);
  });

  it("marks a job that was still running as interrupted, ending at its last log line, and keeps that on disk", () => {
    saveJob(job("b", "2026-11-30T11:00:00.000Z"), dir);
    appendJobLog("b", { time: "2026-11-30T11:00:05.000Z", level: "step", message: "Voiceover (Edge)..." }, dir);
    // Dashboard mati di tengah penulisan baris berikutnya.
    fs.appendFileSync(path.join(dir, "b.jsonl"), '{"time":"2026-11-30T11:00:06');

    const [restored] = loadJobs(50, 5000, dir);
    expect(restored).toMatchObject({ state: "interrupted", endedAt: "2026-11-30T11:00:05.000Z", error: INTERRUPTED_ERROR });
    expect(restored.logs).toHaveLength(1);
    expect(loadJobs(50, 5000, dir)[0]).toMatchObject({ state: "interrupted", endedAt: "2026-11-30T11:00:05.000Z" });
  });

  it("keeps only the newest jobs and the last log lines", () => {
    for (const [index, id] of ["old", "mid", "new"].entries()) {
      saveJob(job(id, `2026-11-30T0${index}:00:00.000Z`, { state: "done" }), dir);
    }
    for (let line = 1; line <= 4; line++) {
      appendJobLog("new", { time: `2026-11-30T02:00:0${line}.000Z`, level: "info", message: `baris ${line}` }, dir);
    }

    const restored = loadJobs(2, 3, dir);
    expect(restored.map((entry) => entry.id)).toEqual(["mid", "new"]);
    expect(restored[1].logs.map((entry) => entry.message)).toEqual(["baris 2", "baris 3", "baris 4"]);
    expect(fs.existsSync(path.join(dir, "old.json"))).toBe(false);
  });
});

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadHistory } from "../src/pipeline/history";

const base = {
  title: "Bikin Sumur dari Nol",
  topic: "sumur",
  idea: "sumur",
  kind: "organic",
  brand: null,
  source: "manual",
  createdAt: "2026-11-15T00:35:36.000Z",
  theme: "paper",
  confidence: "high",
  durationSec: 105.77,
  thumbOffsetMs: 4000,
  llm: { provider: "claude", durationMs: 1, attempts: 1 },
  voice: true,
  engine: "template",
  engineNote: null,
};

describe("loadHistory with records from before multi-platform posting", () => {
  let dir: string | null = null;

  afterEach(() => {
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
    dir = null;
  });

  function load(records: unknown[]) {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "reels-history-"));
    const file = path.join(dir, "history.json");
    fs.writeFileSync(file, JSON.stringify(records));
    return loadHistory(file);
  }

  it("keeps an old Instagram post (and its link) and restores the review status", () => {
    const [record] = load([
      {
        ...base,
        id: "a",
        status: "published",
        reviewReasons: ["fakta perlu dicek"],
        publish: { mediaId: "m1", permalink: "https://www.instagram.com/reel/X/", publishedAt: "2026-11-15T01:00:00.000Z" },
        error: null,
      },
    ]);
    expect(record.status).toBe("needs_review");
    expect(record.posts).toEqual({
      instagram: { state: "posted", id: "m1", url: "https://www.instagram.com/reel/X/", at: "2026-11-15T01:00:00.000Z", error: null, note: null },
    });
    expect(record).not.toHaveProperty("publish");
  });

  it("turns an old failed upload into a failed Instagram post and leaves unposted videos without posts", () => {
    const [failed, fresh] = load([
      { ...base, id: "b", status: "failed", reviewReasons: [], publish: null, error: "Token kedaluwarsa" },
      { ...base, id: "c", status: "rendered", reviewReasons: [], publish: null, error: null },
    ]);
    expect(failed.status).toBe("rendered");
    expect(failed.posts.instagram).toMatchObject({ state: "failed", error: "Token kedaluwarsa" });
    expect(fresh.posts).toEqual({});
    expect(fresh.status).toBe("rendered");
  });
});

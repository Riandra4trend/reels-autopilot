import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { markQueuedIdeaDone, peekQueuedIdea } from "../src/pipeline/idea-queue";

let dir: string;
let queue: string;
let done: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "idea-queue-"));
  queue = path.join(dir, "ideas.txt");
  done = path.join(dir, "nested", "ideas-done.txt");
});

afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("idea queue", () => {
  it("skips comments and blank lines, including Windows line endings", () => {
    fs.writeFileSync(queue, "# komentar\r\n\r\n  Kenapa jam digital kotak-kotak  \r\nIde kedua\r\n");
    expect(peekQueuedIdea(queue)).toBe("Kenapa jam digital kotak-kotak");
  });

  it("returns null when the file is missing or holds only comments", () => {
    expect(peekQueuedIdea(queue)).toBeNull();
    fs.writeFileSync(queue, "# cuma komentar\n\n");
    expect(peekQueuedIdea(queue)).toBeNull();
  });

  it("removes only the consumed idea, keeps comments and later ideas, and logs it as done", () => {
    fs.writeFileSync(queue, "# header\nIde pertama\nIde kedua\n");
    markQueuedIdeaDone(queue, done, "Ide pertama", "20261114-vid");
    expect(fs.readFileSync(queue, "utf8")).toBe("# header\nIde kedua\n");
    expect(peekQueuedIdea(queue)).toBe("Ide kedua");
    expect(fs.readFileSync(done, "utf8")).toMatch(/\t20261114-vid\tIde pertama\n$/);
  });
});

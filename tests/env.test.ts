import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parse } from "dotenv";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setEnvValues } from "../src/core/env";

const KEYS = ["YOUTUBE_CLIENT_ID", "YOUTUBE_CLIENT_SECRET", "TIKTOK_CLIENT_KEY", "META_APP_SECRET"];

describe("setEnvValues", () => {
  let dir: string;
  let file: string;
  const saved: Record<string, string | undefined> = {};

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "reels-env-"));
    file = path.join(dir, ".env");
    for (const key of KEYS) saved[key] = process.env[key];
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    for (const key of KEYS) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  });

  it("replaces existing keys, activates commented examples, appends new keys, and leaves other lines alone", () => {
    fs.writeFileSync(
      file,
      [
        "# Meta",
        "META_APP_SECRET=old",
        "GEMINI_API_KEY=keep-me",
        "# YOUTUBE_CLIENT_ID=",
        "",
      ].join("\r\n"),
    );
    setEnvValues(
      { META_APP_SECRET: "new-secret", YOUTUBE_CLIENT_ID: "123-abc.apps.googleusercontent.com", TIKTOK_CLIENT_KEY: "awkey" },
      file,
    );
    expect(fs.readFileSync(file, "utf8")).toBe(
      [
        "# Meta",
        "META_APP_SECRET=new-secret",
        "GEMINI_API_KEY=keep-me",
        "YOUTUBE_CLIENT_ID=123-abc.apps.googleusercontent.com",
        "TIKTOK_CLIENT_KEY=awkey",
        "",
      ].join("\r\n"),
    );
    expect(process.env.TIKTOK_CLIENT_KEY).toBe("awkey");
  });

  it("quotes values so dotenv reads back exactly what was saved", () => {
    const tricky = { YOUTUBE_CLIENT_SECRET: "a b#c", TIKTOK_CLIENT_KEY: "C:\\new\\path", META_APP_SECRET: "it's \"x\"" };
    setEnvValues(tricky, file);
    expect(parse(fs.readFileSync(file, "utf8"))).toMatchObject(tricky);
  });

  it("rejects values that would break the file", () => {
    expect(() => setEnvValues({ YOUTUBE_CLIENT_SECRET: "line1\nline2" }, file)).toThrow();
    expect(() => setEnvValues({ "BAD KEY": "x" }, file)).toThrow();
    expect(fs.existsSync(file)).toBe(false);
  });
});

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppConfig } from "../src/core/config";
import { parseInstagramUrl, splitInspiration } from "../src/pipeline/inspiration";
import { analyzeWithGemini } from "../src/pipeline/inspiration-fetch";

describe("Instagram reference links", () => {
  it("normalizes the shapes people paste into one canonical link", () => {
    const cases: Record<string, string> = {
      "https://www.instagram.com/reel/DcHDs1ulluA/?igsh=MTd4bmZ": "https://www.instagram.com/reel/DcHDs1ulluA/",
      "https://instagram.com/reels/DcHDs1ulluA": "https://www.instagram.com/reel/DcHDs1ulluA/",
      "https://www.instagram.com/zackdfilms/reel/DcHDs1ulluA": "https://www.instagram.com/reel/DcHDs1ulluA/",
      "http://m.instagram.com/p/DezNwBKhbfa/?utm_source=ig_web_copy_link": "https://www.instagram.com/p/DezNwBKhbfa/",
      "https://instagr.am/tv/B_abc12345/": "https://www.instagram.com/tv/B_abc12345/",
      "  https://www.instagram.com/reel/DezNwBKhbfa  ": "https://www.instagram.com/reel/DezNwBKhbfa/",
    };
    for (const [input, expected] of Object.entries(cases)) expect(parseInstagramUrl(input)).toBe(expected);
  });

  it("rejects profiles, stories, audio pages, other sites and look-alike hosts", () => {
    for (const input of [
      "https://www.instagram.com/zackdfilms/",
      "https://www.instagram.com/stories/zackdfilms/3456789012345678901/",
      "https://www.instagram.com/reels/audio/1234567890/",
      "https://www.instagram.com.evil.example/reel/DcHDs1ulluA/",
      "https://evilinstagram.com/reel/DcHDs1ulluA/",
      "https://www.tiktok.com/@user/video/7300000000000000000",
      "ftp://www.instagram.com/reel/DcHDs1ulluA/",
      "bukan link",
    ]) {
      expect(parseInstagramUrl(input)).toBeNull();
    }
  });

  it("pulls a Reel link out of free text and keeps the rest as the user's direction", () => {
    expect(splitInspiration("https://www.instagram.com/reel/DcHDs1ulluA/?igsh=x fokus ke kumparannya")).toEqual({
      idea: "fokus ke kumparannya",
      url: "https://www.instagram.com/reel/DcHDs1ulluA/",
    });
    expect(splitInspiration("kenapa wajannya panas? https://instagram.com/reel/DcHDs1ulluA.\nskip sejarahnya")).toEqual({
      idea: "kenapa wajannya panas?\nskip sejarahnya",
      url: "https://www.instagram.com/reel/DcHDs1ulluA/",
    });
    expect(splitInspiration("https://www.instagram.com/reel/DcHDs1ulluA")).toEqual({ idea: "", url: "https://www.instagram.com/reel/DcHDs1ulluA/" });
  });

  it("leaves text without an Instagram video link untouched", () => {
    const text = "bikin jembatan dari nol, mirip https://www.tiktok.com/@user/video/7300000000000000000";
    expect(splitInspiration(text)).toEqual({ idea: text, url: null });
    expect(splitInspiration("lihat https://www.instagram.com/zackdfilms/ dulu")).toEqual({ idea: "lihat https://www.instagram.com/zackdfilms/ dulu", url: null });
  });
});

describe("Gemini video analysis", () => {
  const config = { account: { language: "id" }, inspiration: { model: "gemini-utama" } } as unknown as AppConfig;
  const savedKey = process.env.GEMINI_API_KEY;
  let dir: string;
  let file: string;

  beforeEach(() => {
    process.env.GEMINI_API_KEY = "kunci-tes";
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "reels-gemini-"));
    file = path.join(dir, "video.mp4");
    fs.writeFileSync(file, "bukan video sungguhan");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    if (savedKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = savedKey;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const answer = (analysis: Record<string, unknown>) =>
    Response.json({ candidates: [{ content: { parts: [{ text: "berpikir…", thought: true }, { text: JSON.stringify(analysis) }] } }] });
  const analysis = (overrides: Record<string, unknown> = {}) => ({
    language: "en",
    transcript: "If you spin a magnet under a pan, it heats up.",
    translation: "Kalau kamu memutar magnet di bawah wajan, wajannya panas.",
    onScreenText: ["20,000 TIMES / SECOND"],
    scenes: [{ atSec: 0, visual: "Magnet berputar di bawah wajan." }],
    summary: "Cara kerja kompor induksi.",
    keyPoints: ["Arus induksi memanaskan wajan."],
    ...overrides,
  });

  it("falls back to gemini-flash-latest when the configured model does not exist", async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        calls.push(url);
        return url.includes("gemini-utama") ? Response.json({ error: { message: "model not found" } }, { status: 404 }) : answer(analysis());
      }),
    );
    const result = await analyzeWithGemini(file, config);
    expect(calls.map((url) => url.split("/models/")[1])).toEqual(["gemini-utama:generateContent", "gemini-flash-latest:generateContent"]);
    expect(result).toMatchObject({ analyzer: "gemini", language: "en", translation: analysis().translation });
  });

  it("stops at a request the API rejects instead of trying other models", async () => {
    const fetch = vi.fn(async () => Response.json({ error: { message: "API key not valid" } }, { status: 400 }));
    vi.stubGlobal("fetch", fetch);
    await expect(analyzeWithGemini(file, config)).rejects.toThrow("API key not valid");
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("drops the translation when the video already speaks the account language, and marks silent videos", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => answer(analysis({ language: "ID", translation: "Sama saja." }))));
    expect(await analyzeWithGemini(file, config)).toMatchObject({ language: "id", translation: null });

    vi.stubGlobal("fetch", vi.fn(async () => answer(analysis({ language: "none", transcript: "", translation: "" }))));
    expect(await analyzeWithGemini(file, config)).toMatchObject({ language: null, transcript: "", translation: null });
  });
});

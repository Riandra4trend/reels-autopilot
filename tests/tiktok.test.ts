import crypto from "node:crypto";
import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type TikTokAuth, fetchPostStatus, planChunks, readTikTokAuth, uploadToInbox } from "../src/tiktok";

type Recorded = { method: string; url: string; headers: http.IncomingHttpHeaders; body: Buffer };
type Reply = { status?: number; json?: unknown; raw?: string };
type Handler = (req: Recorded) => Reply;

const ENV_KEYS = ["TIKTOK_API_HOST", "TIKTOK_AUTH_HOST", "TIKTOK_CLIENT_KEY", "TIKTOK_CLIENT_SECRET", "REELS_TIKTOK_AUTH_FILE"];
const MiB = 1024 * 1024;
const FAST = { pollMs: 5, pollTimeoutMs: 2_000, chunkRetryMs: 1 };

let dir: string;
let authFile: string;
let server: http.Server;
let base: string;
let handler: Handler;
let requests: Recorded[];
let savedEnv: Record<string, string | undefined>;

const ok = (data: unknown): Reply => ({ json: { data, error: { code: "ok", message: "", log_id: "log-1" } } });

function writeAuth(overrides: Partial<TikTokAuth> = {}): void {
  const auth: TikTokAuth = {
    openId: "open-1",
    displayName: "Fakta Kecil",
    username: "faktakecil",
    accessToken: "at-valid",
    accessTokenExpiresAt: new Date(Date.now() + 2 * 3600_000).toISOString(),
    refreshToken: "rt-old",
    refreshTokenExpiresAt: new Date(Date.now() + 100 * 24 * 3600_000).toISOString(),
    scopes: ["user.info.basic", "user.info.profile", "video.upload"],
    savedAt: new Date().toISOString(),
    ...overrides,
  };
  fs.writeFileSync(authFile, JSON.stringify(auth));
}

beforeEach(async () => {
  savedEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "tiktok-test-"));
  authFile = path.join(dir, "tiktok.json");
  requests = [];
  handler = () => ({ status: 404, json: { error: { code: "not_found" } } });
  server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const recorded = { method: req.method ?? "", url: req.url ?? "", headers: req.headers, body: Buffer.concat(chunks) };
      requests.push(recorded);
      const reply = handler(recorded);
      res.writeHead(reply.status ?? 200, { "Content-Type": "application/json" });
      res.end(reply.raw ?? (reply.json === undefined ? "" : JSON.stringify(reply.json)));
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.TIKTOK_API_HOST = base;
  process.env.TIKTOK_AUTH_HOST = base;
  process.env.TIKTOK_CLIENT_KEY = "ck-test";
  process.env.TIKTOK_CLIENT_SECRET = "cs-test";
  process.env.REELS_TIKTOK_AUTH_FILE = authFile;
});

afterEach(async () => {
  server.close();
  server.closeAllConnections();
  await once(server, "close");
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("planChunks", () => {
  it("sends videos under 5 MiB as one whole chunk", () => {
    expect(planChunks(1000)).toEqual({ chunkSize: 1000, totalChunkCount: 1, ranges: [{ start: 0, end: 999 }] });
    const almost = 5 * MiB - 1;
    expect(planChunks(almost)).toEqual({ chunkSize: almost, totalChunkCount: 1, ranges: [{ start: 0, end: almost - 1 }] });
  });

  it("keeps exactly 5 MiB in one chunk because it is smaller than a 10 MB chunk", () => {
    const size = 5 * MiB;
    expect(planChunks(size)).toEqual({ chunkSize: size, totalChunkCount: 1, ranges: [{ start: 0, end: size - 1 }] });
  });

  it("uses 10 MB chunks and lets the last chunk absorb trailing bytes", () => {
    expect(planChunks(25_000_123)).toEqual({
      chunkSize: 10_000_000,
      totalChunkCount: 2,
      ranges: [
        { start: 0, end: 9_999_999 },
        { start: 10_000_000, end: 25_000_122 },
      ],
    });
    expect(planChunks(10_000_000).ranges).toEqual([{ start: 0, end: 9_999_999 }]);
  });

  it("covers a 4 GiB file contiguously with at most 1000 chunks", () => {
    const size = 4 * 1024 * MiB;
    const plan = planChunks(size);
    expect(plan.totalChunkCount).toBe(Math.floor(size / plan.chunkSize));
    expect(plan.totalChunkCount).toBeLessThanOrEqual(1000);
    expect(plan.ranges).toHaveLength(plan.totalChunkCount);
    expect(plan.ranges[0].start).toBe(0);
    expect(plan.ranges.at(-1)?.end).toBe(size - 1);
    for (let i = 1; i < plan.ranges.length; i++) expect(plan.ranges[i].start).toBe(plan.ranges[i - 1].end + 1);
  });

  it("rejects empty, invalid and oversized files", () => {
    expect(() => planChunks(0)).toThrow();
    expect(() => planChunks(-5)).toThrow();
    expect(() => planChunks(1.5)).toThrow();
    expect(() => planChunks(4 * 1024 * MiB + 1)).toThrow(/4 GB/);
  });
});

describe("token refresh", () => {
  it("rotates the refresh token and persists it to the auth file immediately", async () => {
    writeAuth({ accessToken: "at-old", accessTokenExpiresAt: new Date(Date.now() + 60_000).toISOString() });
    handler = (req) => {
      if (req.url === "/v2/oauth/token/") {
        return {
          json: {
            access_token: "at-new",
            expires_in: 7200,
            open_id: "open-1",
            refresh_token: "rt-new",
            refresh_expires_in: 15_552_000,
            scope: "user.info.basic,user.info.profile,video.upload",
            token_type: "Bearer",
          },
        };
      }
      if (req.url === "/v2/post/publish/status/fetch/") return ok({ status: "PROCESSING_UPLOAD" });
      return { status: 404 };
    };

    await fetchPostStatus("p-1");
    await fetchPostStatus("p-1");

    const tokenCalls = requests.filter((req) => req.url === "/v2/oauth/token/");
    expect(tokenCalls).toHaveLength(1);
    const form = new URLSearchParams(tokenCalls[0].body.toString());
    expect(Object.fromEntries(form)).toEqual({
      client_key: "ck-test",
      client_secret: "cs-test",
      grant_type: "refresh_token",
      refresh_token: "rt-old",
    });
    const statusCalls = requests.filter((req) => req.url === "/v2/post/publish/status/fetch/");
    expect(statusCalls.map((req) => req.headers.authorization)).toEqual(["Bearer at-new", "Bearer at-new"]);

    const saved = readTikTokAuth();
    expect(saved?.refreshToken).toBe("rt-new");
    expect(saved?.accessToken).toBe("at-new");
    expect(Date.parse(saved?.accessTokenExpiresAt ?? "")).toBeGreaterThan(Date.now() + 7000_000);
    expect(Date.parse(saved?.refreshTokenExpiresAt ?? "")).toBeGreaterThan(Date.now() + 179 * 24 * 3600_000);
  });

  it("asks to reconnect when TikTok rejects the refresh token", async () => {
    writeAuth({ accessTokenExpiresAt: new Date(Date.now() - 1000).toISOString() });
    handler = () => ({ json: { error: "invalid_grant", error_description: "Refresh token is invalid", log_id: "l" } });
    await expect(fetchPostStatus("p-1")).rejects.toThrow(/Hubungkan ulang TikTok/);
    expect(readTikTokAuth()?.refreshToken).toBe("rt-old");
  });
});

describe("uploadToInbox", () => {
  it("uploads chunks with correct Content-Range, reassembles the bytes and polls until the inbox state", async () => {
    writeAuth();
    const size = 25_000_123;
    const original = crypto.randomBytes(size);
    const videoPath = path.join(dir, "video.mp4");
    fs.writeFileSync(videoPath, original);

    const received: Buffer[] = [];
    let putCount = 0;
    const statuses = ["PROCESSING_UPLOAD", "PROCESSING_UPLOAD", "SEND_TO_USER_INBOX"];
    handler = (req) => {
      if (req.url === "/v2/post/publish/inbox/video/init/") {
        return ok({ publish_id: "v_inbox_file~v2.123", upload_url: `${base}/upload/?upload_id=abc&upload_token=xyz` });
      }
      if (req.method === "PUT" && req.url.startsWith("/upload/")) {
        putCount++;
        // Chunk kedua gagal sekali dengan 503: harus diulang tanpa memulai ulang upload.
        if (putCount === 2) return { status: 503, raw: "busy" };
        received.push(req.body);
        const end = Number(/bytes \d+-(\d+)\//.exec(String(req.headers["content-range"]))?.[1]);
        return { status: end === size - 1 ? 201 : 206 };
      }
      if (req.url === "/v2/post/publish/status/fetch/") return ok({ status: statuses.shift() ?? "SEND_TO_USER_INBOX" });
      return { status: 404 };
    };

    const progress: string[] = [];
    const result = await uploadToInbox({ videoPath, onProgress: (message) => progress.push(message) }, FAST);

    expect(result).toEqual({
      publishId: "v_inbox_file~v2.123",
      status: { status: "SEND_TO_USER_INBOX", failReason: null, postIds: [] },
    });

    const init = requests.find((req) => req.url === "/v2/post/publish/inbox/video/init/");
    expect(init?.headers.authorization).toBe("Bearer at-valid");
    expect(init?.headers["content-type"]).toBe("application/json; charset=UTF-8");
    expect(JSON.parse(init?.body.toString() ?? "")).toEqual({
      source_info: { source: "FILE_UPLOAD", video_size: size, chunk_size: 10_000_000, total_chunk_count: 2 },
    });

    const puts = requests.filter((req) => req.method === "PUT");
    expect(puts.map((req) => req.url)).toEqual(Array(3).fill("/upload/?upload_id=abc&upload_token=xyz"));
    expect(puts.map((req) => req.headers["content-range"])).toEqual([
      `bytes 0-9999999/${size}`,
      `bytes 10000000-25000122/${size}`,
      `bytes 10000000-25000122/${size}`,
    ]);
    expect(puts.map((req) => req.headers["content-length"])).toEqual(["10000000", "15000123", "15000123"]);
    expect(puts.every((req) => req.headers["content-type"] === "video/mp4")).toBe(true);
    expect(Buffer.concat(received).equals(original)).toBe(true);

    const polls = requests.filter((req) => req.url === "/v2/post/publish/status/fetch/");
    expect(polls).toHaveLength(3);
    expect(JSON.parse(polls[0].body.toString())).toEqual({ publish_id: "v_inbox_file~v2.123" });
    expect(progress.some((message) => message.includes("coba lagi"))).toBe(true);
  });

  it("throws with TikTok's fail_reason when processing FAILED", async () => {
    writeAuth();
    const videoPath = path.join(dir, "small.mp4");
    fs.writeFileSync(videoPath, crypto.randomBytes(4096));
    handler = (req) => {
      if (req.url === "/v2/post/publish/inbox/video/init/") return ok({ publish_id: "p-fail", upload_url: `${base}/upload/` });
      if (req.method === "PUT") return { status: 201 };
      if (req.url === "/v2/post/publish/status/fetch/") return ok({ status: "FAILED", fail_reason: "duration_check_failed" });
      return { status: 404 };
    };
    await expect(uploadToInbox({ videoPath, onProgress: () => {} }, FAST)).rejects.toThrow(/duration_check_failed/);
    const put = requests.find((req) => req.method === "PUT");
    expect(put?.headers["content-range"]).toBe("bytes 0-4095/4096");
  });

  it("surfaces TikTok error codes with an Indonesian hint", async () => {
    writeAuth();
    const videoPath = path.join(dir, "small.mp4");
    fs.writeFileSync(videoPath, crypto.randomBytes(1024));
    handler = () => ({
      status: 403,
      json: { data: {}, error: { code: "spam_risk_too_many_pending_share", message: "too many", log_id: "log-9" } },
    });
    await expect(uploadToInbox({ videoPath, onProgress: () => {} }, FAST)).rejects.toMatchObject({
      name: "TikTokApiError",
      code: "spam_risk_too_many_pending_share",
      logId: "log-9",
      hint: expect.stringContaining("5 draft"),
    });
  });
});

describe("fetchPostStatus", () => {
  it("keeps int64 post ids exact and maps TikTok's field names", async () => {
    writeAuth();
    handler = () => ({
      raw: '{"data":{"status":"PUBLISH_COMPLETE","publicaly_available_post_id":[7311234567890123456]},"error":{"code":"ok"}}',
    });
    expect(await fetchPostStatus("p-1")).toEqual({
      status: "PUBLISH_COMPLETE",
      failReason: null,
      postIds: ["7311234567890123456"],
    });
  });
});

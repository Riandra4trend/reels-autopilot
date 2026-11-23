import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { challengeBase64Url } from "../src/core/oauth";
import {
  type YouTubeAuth,
  type YouTubeUploadOptions,
  YOUTUBE_SCOPES,
  YouTubeApiError,
  buildYouTubeMetadata,
  finishYouTubeAuth,
  readYouTubeAuth,
  startYouTubeAuth,
  uploadShort,
} from "../src/youtube";
import { getYouTubeAccessToken } from "../src/youtube/oauth";

const ENV_KEYS = [
  "YOUTUBE_API_HOST",
  "GOOGLE_OAUTH_HOST",
  "GOOGLE_ACCOUNTS_HOST",
  "REELS_YOUTUBE_AUTH_FILE",
  "YOUTUBE_CLIENT_ID",
  "YOUTUBE_CLIENT_SECRET",
] as const;

type Handler = (req: http.IncomingMessage, res: http.ServerResponse, base: string) => void;

let savedEnv: Partial<Record<(typeof ENV_KEYS)[number], string>>;
let dir: string;
let authFile: string;
let server: http.Server | null = null;

beforeEach(() => {
  savedEnv = {};
  for (const key of ENV_KEYS) savedEnv[key] = process.env[key];
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "youtube-test-"));
  authFile = path.join(dir, "youtube.json");
  process.env.REELS_YOUTUBE_AUTH_FILE = authFile;
  process.env.YOUTUBE_CLIENT_ID = "client-123.apps.googleusercontent.com";
  process.env.YOUTUBE_CLIENT_SECRET = "secret-456";
});

afterEach(async () => {
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
  if (server) {
    server.closeAllConnections();
    server.close();
    await once(server, "close");
    server = null;
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

/** Mock Google lokal; semua host env diarahkan ke sini. */
async function startMock(handler: Handler): Promise<string> {
  const mock = http.createServer((req, res) => handler(req, res, base));
  server = mock;
  mock.listen(0, "127.0.0.1");
  await once(mock, "listening");
  const base = `http://127.0.0.1:${(mock.address() as AddressInfo).port}`;
  process.env.YOUTUBE_API_HOST = base;
  process.env.GOOGLE_OAUTH_HOST = base;
  process.env.GOOGLE_ACCOUNTS_HOST = base;
  return base;
}

async function readBody(req: http.IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

function sendJson(res: http.ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
  res.writeHead(status, { "Content-Type": "application/json", ...headers });
  res.end(JSON.stringify(body));
}

function writeAuthFile(overrides: Partial<YouTubeAuth> = {}): YouTubeAuth {
  const auth: YouTubeAuth = {
    channelId: "UC123",
    channelTitle: "Fakta Kecil",
    channelHandle: "@faktakecil",
    refreshToken: "refresh-abc",
    accessToken: "access-valid",
    accessTokenExpiresAt: new Date(Date.now() + 3600_000).toISOString(),
    scopes: YOUTUBE_SCOPES,
    savedAt: new Date().toISOString(),
    ...overrides,
  };
  fs.writeFileSync(authFile, JSON.stringify(auth, null, 2));
  return auth;
}

function writeVideo(size: number): { file: string; bytes: Buffer } {
  const bytes = Buffer.alloc(size);
  for (let i = 0; i < size; i++) bytes[i] = (i * 31 + (i >> 8)) % 251;
  const file = path.join(dir, "video.mp4");
  fs.writeFileSync(file, bytes);
  return { file, bytes };
}

const UPLOAD_OPTIONS: Omit<YouTubeUploadOptions, "videoPath" | "onProgress"> = {
  title: "Kenapa langit biru?",
  description: "Caption\n\n#shorts",
  tags: ["sains"],
  privacy: "public",
  categoryId: "27",
  defaultLanguage: "id",
  madeForKids: false,
  containsSyntheticMedia: true,
  hasPaidProductPlacement: false,
  notifySubscribers: false,
};

describe("buildYouTubeMetadata", () => {
  it("collapses whitespace, strips angle brackets and falls back when empty", () => {
    expect(buildYouTubeMetadata({ title: "  Kenapa \n <langit>   biru?  ", caption: "" }).title).toBe("Kenapa langit biru?");
    expect(buildYouTubeMetadata({ title: " <> ", caption: "" }).title).toBe("Video baru");
  });

  it("keeps titles of exactly 100 code points and cuts longer ones at a word boundary", () => {
    const exact = "a".repeat(98) + " b";
    expect(buildYouTubeMetadata({ title: exact, caption: "" }).title).toBe(exact);
    const emoji = "😀".repeat(100);
    expect(buildYouTubeMetadata({ title: emoji, caption: "" }).title).toBe(emoji);

    const long = Array.from({ length: 30 }, (_, i) => `kata${i}`).join(" ");
    const title = buildYouTubeMetadata({ title: long, caption: "" }).title;
    expect([...title].length).toBeLessThanOrEqual(100);
    expect(title.endsWith("…")).toBe(true);
    const cut = title.slice(0, -1);
    expect(long.startsWith(cut)).toBe(true);
    expect(long[cut.length]).toBe(" ");
  });

  it("appends #shorts exactly once and strips angle brackets from the description", () => {
    expect(buildYouTubeMetadata({ title: "t", caption: "Halo <dunia> #sains" }).description).toBe(
      "Halo dunia #sains\n\n#shorts",
    );
    expect(buildYouTubeMetadata({ title: "t", caption: "Halo #Shorts #sains" }).description).toBe("Halo #Shorts #sains");
    expect(buildYouTubeMetadata({ title: "t", caption: "Halo #shortsvideo" }).description).toBe(
      "Halo #shortsvideo\n\n#shorts",
    );
    expect(buildYouTubeMetadata({ title: "t", caption: "" }).description).toBe("#shorts");
  });

  it("truncates the description body to 5000 UTF-8 bytes and keeps the #shorts line", () => {
    const description = buildYouTubeMetadata({ title: "t", caption: "é".repeat(4000) }).description;
    expect(Buffer.byteLength(description, "utf8")).toBeLessThanOrEqual(5000);
    expect(Buffer.byteLength(description, "utf8")).toBeGreaterThan(4980);
    expect(description.endsWith("…\n\n#shorts")).toBe(true);
    expect(description.match(/#shorts/gi)).toHaveLength(1);
  });

  it("derives deduped tags without shorts within the 500-character budget", () => {
    expect(buildYouTubeMetadata({ title: "t", caption: "#Sains #sains #shorts #Fakta_Unik #123 #SAINS" }).tags).toEqual([
      "Sains",
      "Fakta_Unik",
      "123",
    ]);
    const caption = Array.from({ length: 60 }, (_, i) => `#tag${String(i).padStart(6, "0")}`).join(" ");
    const tags = buildYouTubeMetadata({ title: "t", caption }).tags;
    // 50 tag × 9 karakter + 49 pemisah = 499 ≤ 500; tag ke-51 melewati batas.
    expect(tags).toHaveLength(50);
    expect(tags.reduce((sum, tag) => sum + tag.length, 0) + tags.length - 1).toBe(499);
    expect(tags[49]).toBe("tag000049");
  });
});

describe("uploadShort (resumable)", () => {
  it("resumes an interrupted upload from the server's last byte and reassembles the file", async () => {
    writeAuthFile();
    const size = 3 * 1024 * 1024 + 123;
    const cutAt = 1024 * 1024;
    const { file, bytes } = writeVideo(size);
    let persisted = Buffer.alloc(0);
    let interrupted = false;
    let initBody: Record<string, unknown> | null = null;
    let initUrl = "";
    const initHeaders: http.IncomingHttpHeaders[] = [];
    const queries: http.IncomingHttpHeaders[] = [];
    const resumeRanges: string[] = [];

    await startMock(async (req, res, base) => {
      if (req.method === "POST" && req.url?.startsWith("/upload/youtube/v3/videos")) {
        initUrl = req.url;
        initHeaders.push(req.headers);
        initBody = JSON.parse((await readBody(req)).toString("utf8"));
        res.writeHead(200, { Location: `${base}/upload/session/1` });
        res.end();
        return;
      }
      if (req.method === "PUT" && req.url === "/upload/session/1") {
        const range = req.headers["content-range"];
        if (range === `bytes */${size}`) {
          queries.push(req.headers);
          await readBody(req);
          res.writeHead(308, persisted.length ? { Range: `bytes=0-${persisted.length - 1}` } : {});
          res.end();
          return;
        }
        if (!interrupted) {
          // PUT pertama: terima sebagian, simpan tepat cutAt byte, lalu putuskan koneksi.
          const chunks: Buffer[] = [];
          let received = 0;
          req.on("data", (chunk: Buffer) => {
            if (interrupted) return;
            chunks.push(chunk);
            received += chunk.length;
            if (received >= cutAt) {
              interrupted = true;
              persisted = Buffer.concat(chunks).subarray(0, cutAt);
              req.socket.destroy();
            }
          });
          return;
        }
        resumeRanges.push(range ?? "");
        const body = await readBody(req);
        persisted = Buffer.concat([persisted, body]);
        sendJson(res, 200, { id: "vid123", status: { privacyStatus: "public" } });
        return;
      }
      sendJson(res, 404, { error: { code: 404, message: `unexpected ${req.method} ${req.url}` } });
    });

    const messages: string[] = [];
    const result = await uploadShort(
      { ...UPLOAD_OPTIONS, videoPath: file, onProgress: (message) => messages.push(message) },
      { retryBaseMs: 1, retryMaxMs: 5 },
    );

    expect(result).toEqual({ videoId: "vid123", url: "https://www.youtube.com/shorts/vid123", privacyStatus: "public" });
    expect(initUrl).toBe(
      "/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status,paidProductPlacementDetails&notifySubscribers=false",
    );
    expect(initHeaders[0]?.authorization).toBe("Bearer access-valid");
    expect(initHeaders[0]?.["x-upload-content-length"]).toBe(String(size));
    expect(initHeaders[0]?.["x-upload-content-type"]).toBe("video/mp4");
    expect(initBody).toEqual({
      snippet: {
        title: "Kenapa langit biru?",
        description: "Caption\n\n#shorts",
        tags: ["sains"],
        categoryId: "27",
        defaultLanguage: "id",
        defaultAudioLanguage: "id",
      },
      status: {
        privacyStatus: "public",
        selfDeclaredMadeForKids: false,
        containsSyntheticMedia: true,
        embeddable: true,
        license: "youtube",
      },
      paidProductPlacementDetails: { hasPaidProductPlacement: false },
    });
    expect(queries).toHaveLength(1);
    expect(queries[0]?.["content-length"]).toBe("0");
    expect(resumeRanges).toEqual([`bytes ${cutAt}-${size - 1}/${size}`]);
    expect(persisted.equals(bytes)).toBe(true);
    expect(messages).toContain("Upload ke YouTube (3,0 MB)…");
    expect(messages).toContain("Koneksi putus, lanjut upload dari 1,0 MB…");
  });

  it("starts a new session once when the session URI has expired", async () => {
    writeAuthFile();
    const { file } = writeVideo(4096);
    let sessions = 0;
    await startMock(async (req, res, base) => {
      await readBody(req);
      if (req.method === "POST") {
        sessions++;
        res.writeHead(200, { Location: `${base}/upload/session/${sessions}` });
        res.end();
      } else if (req.url === "/upload/session/1") {
        sendJson(res, 404, { error: { code: 404, message: "Not Found" } });
      } else {
        sendJson(res, 201, { id: "vid2", status: { privacyStatus: "unlisted" } });
      }
    });

    const result = await uploadShort({ ...UPLOAD_OPTIONS, videoPath: file, onProgress: () => {} }, { retryBaseMs: 1 });
    expect(result.videoId).toBe("vid2");
    expect(result.privacyStatus).toBe("unlisted");
    expect(sessions).toBe(2);
  });

  it("maps Google errors to YouTubeApiError with an Indonesian hint", async () => {
    writeAuthFile();
    const { file } = writeVideo(1024);
    await startMock(async (req, res) => {
      await readBody(req);
      sendJson(res, 403, {
        error: { code: 403, message: "The user has exceeded the number of videos they may upload.", errors: [{ reason: "uploadLimitExceeded" }] },
      });
    });

    const error = await uploadShort({ ...UPLOAD_OPTIONS, videoPath: file, onProgress: () => {} }).catch((err) => err);
    expect(error).toBeInstanceOf(YouTubeApiError);
    expect(error.status).toBe(403);
    expect(error.reason).toBe("uploadLimitExceeded");
    expect(error.hint).toMatch(/100 upload/);
  });
});

describe("YouTube OAuth", () => {
  it("refreshes an expiring access token and persists it to the auth file", async () => {
    writeAuthFile({ accessToken: "access-old", accessTokenExpiresAt: new Date(Date.now() + 30_000).toISOString() });
    const forms: URLSearchParams[] = [];
    await startMock(async (req, res) => {
      const body = (await readBody(req)).toString("utf8");
      if (req.method === "POST" && req.url === "/token") {
        forms.push(new URLSearchParams(body));
        sendJson(res, 200, { access_token: "access-new", expires_in: 3599, scope: YOUTUBE_SCOPES.join(" "), token_type: "Bearer" });
        return;
      }
      sendJson(res, 404, {});
    });

    expect(await getYouTubeAccessToken()).toBe("access-new");
    expect(Object.fromEntries(forms[0] ?? [])).toEqual({
      client_id: "client-123.apps.googleusercontent.com",
      client_secret: "secret-456",
      refresh_token: "refresh-abc",
      grant_type: "refresh_token",
    });
    const saved = readYouTubeAuth();
    expect(saved?.accessToken).toBe("access-new");
    expect(saved?.refreshToken).toBe("refresh-abc");
    expect(Date.parse(saved?.accessTokenExpiresAt ?? "") - Date.now()).toBeGreaterThan(3500_000);

    // Token baru masih berlaku → dipakai dari cache tanpa request lagi.
    expect(await getYouTubeAccessToken()).toBe("access-new");
    expect(forms).toHaveLength(1);
  });

  it("explains invalid_grant on refresh", async () => {
    writeAuthFile({ accessToken: null, accessTokenExpiresAt: null });
    await startMock(async (req, res) => {
      await readBody(req);
      sendJson(res, 400, { error: "invalid_grant", error_description: "Token has been expired or revoked." });
    });

    const error = await getYouTubeAccessToken().catch((err) => err);
    expect(error).toBeInstanceOf(YouTubeApiError);
    expect(error.reason).toBe("invalid_grant");
    expect(error.hint).toMatch(/In production/);
  });

  it("builds the consent URL and finishes the flow by exchanging the code and reading the channel", async () => {
    const forms: URLSearchParams[] = [];
    const base = await startMock(async (req, res) => {
      const body = (await readBody(req)).toString("utf8");
      if (req.method === "POST" && req.url === "/token") {
        forms.push(new URLSearchParams(body));
        sendJson(res, 200, {
          access_token: "access-1",
          expires_in: 3599,
          refresh_token: "refresh-1",
          scope: YOUTUBE_SCOPES.join(" "),
        });
      } else if (
        req.url === "/youtube/v3/channels?part=snippet&mine=true" &&
        req.headers.authorization === "Bearer access-1"
      ) {
        sendJson(res, 200, { items: [{ id: "UCabc", snippet: { title: "Fakta Kecil", customUrl: "@faktakecil" } }] });
      } else {
        sendJson(res, 404, {});
      }
    });

    const redirectUri = "http://localhost:4400/oauth/youtube/callback";
    const request = startYouTubeAuth(redirectUri);
    const url = new URL(request.url);
    expect(`${url.origin}${url.pathname}`).toBe(`${base}/o/oauth2/v2/auth`);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: "client-123.apps.googleusercontent.com",
      redirect_uri: redirectUri,
      response_type: "code",
      scope: "https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly",
      access_type: "offline",
      prompt: "consent",
      include_granted_scopes: "true",
      state: request.state,
      code_challenge: challengeBase64Url(request.verifier),
      code_challenge_method: "S256",
    });

    const auth = await finishYouTubeAuth({ code: "code-xyz", verifier: request.verifier, redirectUri });
    expect(Object.fromEntries(forms[0] ?? [])).toEqual({
      code: "code-xyz",
      client_id: "client-123.apps.googleusercontent.com",
      client_secret: "secret-456",
      redirect_uri: redirectUri,
      grant_type: "authorization_code",
      code_verifier: request.verifier,
    });
    expect(auth).toMatchObject({
      channelId: "UCabc",
      channelTitle: "Fakta Kecil",
      channelHandle: "@faktakecil",
      refreshToken: "refresh-1",
      accessToken: "access-1",
      scopes: YOUTUBE_SCOPES,
    });
    expect(readYouTubeAuth()).toEqual(auth);
  });
});

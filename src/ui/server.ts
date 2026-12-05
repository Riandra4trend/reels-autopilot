import fs from "node:fs";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import path from "node:path";
import { AUDITION_DIR } from "../cli/voice";
import { log } from "../core/log";
import { openInBrowser } from "../core/open";
import { paths, videoDir } from "../core/paths";
import { resolveBrandLogo } from "../pipeline/brands";
import { finishTikTokAuth, startTikTokAuth } from "../tiktok";
import { finishYouTubeAuth, startYouTubeAuth } from "../youtube";
import { HttpError, resolveInside, sendFile, sendJson } from "./http";
import { cancelAllJobs, restoreJobs, uiEvents } from "./jobs";
import { previewAudioPath, sloganAudioPath, takeAudioPath } from "./narration-api";
import { handleApi, redirectUri, requireBrand, requireVideo } from "./routes";

type OAuthPlatform = "youtube" | "tiktok";

/** Login OAuth yang menunggu callback; kedaluwarsa setelah 15 menit. */
const OAUTH_TTL_MS = 15 * 60 * 1000;
const pendingAuth = new Map<string, { platform: OAuthPlatform; verifier: string; redirectUri: string; createdAt: number }>();

const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
};

function redirectToAccounts(res: ServerResponse, params: Record<string, string>): void {
  res.writeHead(302, { Location: `/#/akun?${new URLSearchParams(params)}`, ...SECURITY_HEADERS });
  res.end();
}

function startOAuth(platform: OAuthPlatform, port: number, res: ServerResponse): void {
  const uri = redirectUri(platform, port);
  let request: { url: string; state: string; verifier: string };
  try {
    request = platform === "youtube" ? startYouTubeAuth(uri) : startTikTokAuth(uri);
  } catch (error) {
    redirectToAccounts(res, { error: (error as Error).message, platform });
    return;
  }
  const now = Date.now();
  for (const [state, pending] of pendingAuth) if (now - pending.createdAt > OAUTH_TTL_MS) pendingAuth.delete(state);
  pendingAuth.set(request.state, { platform, verifier: request.verifier, redirectUri: uri, createdAt: now });
  res.writeHead(302, { Location: request.url, ...SECURITY_HEADERS });
  res.end();
}

async function finishOAuth(platform: OAuthPlatform, url: URL, res: ServerResponse): Promise<void> {
  const state = url.searchParams.get("state") ?? "";
  const pending = pendingAuth.get(state);
  pendingAuth.delete(state);
  const denied = url.searchParams.get("error");
  if (denied) {
    const reason = url.searchParams.get("error_description") || denied;
    redirectToAccounts(res, { error: denied === "access_denied" ? "Izin tidak diberikan." : `Login gagal: ${reason}`, platform });
    return;
  }
  const code = url.searchParams.get("code");
  if (!pending || pending.platform !== platform || Date.now() - pending.createdAt > OAUTH_TTL_MS || !code) {
    redirectToAccounts(res, { error: "Sesi login sudah kedaluwarsa atau tidak dikenal. Klik Hubungkan lagi.", platform });
    return;
  }
  try {
    const input = { code, verifier: pending.verifier, redirectUri: pending.redirectUri };
    if (platform === "youtube") await finishYouTubeAuth(input);
    else await finishTikTokAuth(input);
  } catch (error) {
    redirectToAccounts(res, { error: (error as Error).message, platform });
    return;
  }
  uiEvents.emit("connections", {});
  redirectToAccounts(res, { connected: platform });
}

function streamEvents(req: IncomingMessage, res: ServerResponse): void {
  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-store",
    Connection: "keep-alive",
  });
  res.write("retry: 3000\n\n");
  const listeners = Object.fromEntries(
    ["job", "log", "videos", "drafts", "voices", "connections"].map((event) => [
      event,
      (data: unknown) => {
        if (!res.destroyed) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      },
    ]),
  );
  for (const [event, listener] of Object.entries(listeners)) uiEvents.on(event, listener);
  const heartbeat = setInterval(() => res.write(": ping\n\n"), 25_000);
  req.on("close", () => {
    clearInterval(heartbeat);
    for (const [event, listener] of Object.entries(listeners)) uiEvents.off(event, listener);
  });
}

/** File statis selain /api: media video & narasi, logo brand, halaman audisi suara, OAuth, dan file dashboard. */
async function handlePage(req: IncomingMessage, res: ServerResponse, url: URL, port: number): Promise<void> {
  const { pathname } = url;
  const take = /^\/media\/drafts\/([^/]+)\/takes\/([^/]+)\/narration\.wav$/.exec(pathname);
  if (take) {
    sendFile(req, res, takeAudioPath(decodeURIComponent(take[1]), take[2]));
    return;
  }
  const preview = /^\/media\/drafts\/([^/]+)\/previews\/([^/]+)$/.exec(pathname);
  if (preview) {
    sendFile(req, res, previewAudioPath(decodeURIComponent(preview[1]), preview[2]));
    return;
  }
  const slogan = /^\/media\/slogan\/([^/]+)$/.exec(pathname);
  if (slogan) {
    sendFile(req, res, sloganAudioPath(slogan[1]));
    return;
  }
  const media = /^\/media\/([^/]+)\/(video\.mp4|cover\.jpg)$/.exec(pathname);
  if (media) {
    const record = requireVideo(decodeURIComponent(media[1]));
    sendFile(req, res, path.join(videoDir(record.id), media[2]));
    return;
  }
  const logo = /^\/brand-logo\/([^/]+)$/.exec(pathname);
  if (logo) {
    const file = resolveBrandLogo(requireBrand(decodeURIComponent(logo[1])));
    if (!file) throw new HttpError(404, "Brand ini tidak punya logo.");
    sendFile(req, res, file);
    return;
  }
  if (pathname === "/audisi") {
    res.writeHead(302, { Location: "/audisi/" });
    res.end();
    return;
  }
  if (pathname.startsWith("/audisi/")) {
    const file = resolveInside(AUDITION_DIR, pathname.slice("/audisi/".length) || "index.html");
    if (!file) throw new HttpError(404, "File tidak ditemukan.");
    sendFile(req, res, file);
    return;
  }
  const oauth = /^\/oauth\/(youtube|tiktok)\/(start|callback)\/?$/.exec(pathname);
  if (oauth) {
    const platform = oauth[1] as OAuthPlatform;
    if (oauth[2] === "start") startOAuth(platform, port, res);
    else await finishOAuth(platform, url, res);
    return;
  }
  const file = resolveInside(paths.uiWeb, pathname === "/" ? "index.html" : pathname);
  if (!file || !fs.existsSync(file)) throw new HttpError(404, "Halaman tidak ditemukan.");
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value);
  if (file.endsWith(".html")) {
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; " +
        "script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    );
  }
  sendFile(req, res, file);
}

function createHandler(port: number) {
  const hosts = new Set([`localhost:${port}`, `127.0.0.1:${port}`, `[::1]:${port}`]);
  const origins = new Set([...hosts].map((host) => `http://${host}`));
  return async (req: IncomingMessage, res: ServerResponse) => {
    const host = req.headers.host ?? "";
    const method = req.method ?? "GET";
    let api = false;
    try {
      // Hanya diakses dari komputer ini: tolak host lain (DNS rebinding) dan request dari situs lain (CSRF).
      if (!hosts.has(host)) throw new HttpError(403, "Host tidak diizinkan.");
      const url = new URL(req.url ?? "/", `http://${host}`);
      api = url.pathname.startsWith("/api/");
      if (api) {
        if (method !== "GET") {
          const origin = req.headers.origin;
          if (req.headers["x-reels-ui"] !== "1" || (origin && !origins.has(origin))) {
            throw new HttpError(403, "Permintaan ditolak: hanya dari dashboard ini.");
          }
          if (!String(req.headers["content-type"] ?? "").includes("application/json")) {
            throw new HttpError(403, "Permintaan harus berformat JSON.");
          }
        }
        if (method === "GET" && url.pathname === "/api/events") {
          streamEvents(req, res);
          return;
        }
        sendJson(res, 200, await handleApi(method, url, req, port));
        return;
      }
      if (method !== "GET" && method !== "HEAD") throw new HttpError(405, "Metode tidak didukung.");
      await handlePage(req, res, url, port);
    } catch (error) {
      const status = error instanceof HttpError ? error.status : 500;
      const message = (error as Error).message;
      if (status >= 500) log.error(`Dashboard: ${message}`);
      if (res.headersSent) {
        res.destroy();
      } else if (api) {
        sendJson(res, status, { error: message, ...(error instanceof HttpError ? error.extra : {}) });
      } else {
        res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8", ...SECURITY_HEADERS });
        res.end(message);
      }
    }
  };
}

function listen(server: http.Server, port: number, host: string): Promise<void> {
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  server.once("error", reject);
  server.listen(port, host, () => {
    server.off("error", reject);
    resolve();
  });
  return promise;
}

/** Riwayat bisa berubah dari luar (autopilot terjadwal, CLI): beri tahu dashboard supaya memuat ulang. */
function watchHistory(): void {
  fs.mkdirSync(paths.data, { recursive: true });
  let timer: NodeJS.Timeout | undefined;
  try {
    fs.watch(paths.data, (_event, filename) => {
      if (filename !== path.basename(paths.history)) return;
      clearTimeout(timer);
      timer = setTimeout(() => uiEvents.emit("videos", {}), 300);
    });
  } catch (error) {
    log.warn(`Perubahan riwayat dari luar dashboard tidak terpantau otomatis: ${(error as Error).message}`);
  }
}

/** Dashboard web lokal (npm run ui). Hanya bisa dibuka dari komputer ini. */
export async function startUiServer({ port, open }: { port: number; open: boolean }): Promise<void> {
  const address = `http://localhost:${port}`;
  const handler = createHandler(port);
  const server = http.createServer((req, res) => void handler(req, res));
  try {
    await listen(server, port, "127.0.0.1");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EADDRINUSE") throw error;
    log.warn(`Port ${port} sudah dipakai, mungkin dashboard sudah berjalan. Pakai port lain: npm run ui -- --port 4500`);
    if (open) openInBrowser(address);
    return;
  }
  // Browser bisa mengartikan "localhost" sebagai IPv6 (::1); dengarkan juga di sana kalau tersedia.
  const server6 = http.createServer((req, res) => void handler(req, res));
  await listen(server6, port, "::1").catch(() => server6.close());
  watchHistory();
  // Baru setelah port didapat: dashboard kedua yang gagal listen tidak boleh menandai job dashboard pertama terputus.
  restoreJobs();
  const stop = () => {
    cancelAllJobs();
    process.exit(0);
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  // Windows: jendela terminal ditutup (tombol X).
  process.once("SIGHUP", stop);
  log.ok(`Dashboard berjalan di ${address} (Ctrl+C untuk berhenti)`);
  if (open) openInBrowser(address);
}

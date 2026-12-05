import fs from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import { z } from "zod";

export type Context = { req: IncomingMessage; url: URL; params: string[]; port: number };
/** Satu endpoint API: metode, pola path (grup = params), handler. */
export type Route = [method: string, pattern: RegExp, handler: (ctx: Context) => unknown];

/** Error dengan status HTTP; `extra` ikut dikirim di body JSON (mis. daftar Page untuk dipilih). */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly extra: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = "HttpError";
  }
}

export function sendJson(res: ServerResponse, status: number, value: unknown): void {
  const body = JSON.stringify(value);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
  });
  res.end(body);
}

/** Logo brand dikirim sebagai base64, jadi batasnya longgar. */
const MAX_BODY_BYTES = 15 * 1024 * 1024;

export async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new HttpError(413, "Data yang dikirim terlalu besar (maks 15 MB).");
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString("utf8").trim();
  if (!text) return {};
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new HttpError(400, "Body request bukan JSON yang valid.");
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new HttpError(400, "Body request harus objek JSON.");
  return value as Record<string, unknown>;
}

/** Body JSON yang divalidasi zod; tidak valid → 400 dengan pesan zod. */
export async function parseBody<T>(req: IncomingMessage, schema: z.ZodType<T>): Promise<T> {
  const parsed = schema.safeParse(await readJsonBody(req));
  if (!parsed.success) throw new HttpError(400, `Data tidak valid:\n${z.prettifyError(parsed.error)}`);
  return parsed.data;
}

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".mp4": "video/mp4",
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
  ".aac": "audio/aac",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
};

/** Ukuran maksimum satu respons Range; pemutar video meminta potongan berikutnya sendiri. */
const MAX_RANGE_BYTES = 4 * 1_048_576;

/** Kirim file statis; Range didukung supaya video bisa di-seek di player. */
export function sendFile(req: IncomingMessage, res: ServerResponse, file: string): void {
  let stat: fs.Stats;
  try {
    stat = fs.statSync(file);
  } catch {
    throw new HttpError(404, "File tidak ditemukan.");
  }
  if (!stat.isFile()) throw new HttpError(404, "File tidak ditemukan.");
  const headers = {
    "Content-Type": MIME[path.extname(file).toLowerCase()] ?? "application/octet-stream",
    "Accept-Ranges": "bytes",
    "Cache-Control": "no-cache",
    "Last-Modified": stat.mtime.toUTCString(),
  };
  let start = 0;
  let end = stat.size - 1;
  let status = 200;
  const range = req.headers.range;
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
    if (match && match[1] !== "") {
      start = Number(match[1]);
      end = match[2] === "" ? end : Math.min(Number(match[2]), end);
    } else if (match && match[2] !== "") {
      start = Math.max(0, stat.size - Number(match[2]));
    }
    if (!match || (match[1] === "" && match[2] === "") || start > end) {
      res.writeHead(416, { "Content-Range": `bytes */${stat.size}` });
      res.end();
      return;
    }
    // Potongan dibaca utuh lalu file langsung ditutup: stream yang tertahan pemutar video (dijeda, buffer penuh)
    // menahan file tetap terbuka, dan di Windows video.mp4 jadi tidak bisa diganti hasil render ulang.
    end = Math.min(end, start + MAX_RANGE_BYTES - 1);
    status = 206;
  }
  res.writeHead(status, {
    ...headers,
    "Content-Length": stat.size === 0 ? 0 : end - start + 1,
    ...(status === 206 ? { "Content-Range": `bytes ${start}-${end}/${stat.size}` } : {}),
  });
  if (req.method === "HEAD" || stat.size === 0) {
    res.end();
    return;
  }
  if (status === 206) {
    const chunk = Buffer.alloc(end - start + 1);
    const fd = fs.openSync(file, "r");
    try {
      fs.readSync(fd, chunk, 0, chunk.length, start);
    } finally {
      fs.closeSync(fd);
    }
    res.end(chunk);
    return;
  }
  fs.createReadStream(file, { start, end })
    .on("error", () => res.destroy())
    .pipe(res);
}

/** File di dalam `root` dari path URL; null kalau mencoba keluar folder (../) atau tidak valid. */
export function resolveInside(root: string, urlPath: string): string | null {
  let relative: string;
  try {
    relative = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  if (relative.includes("\0")) return null;
  const target = path.resolve(root, `.${path.sep}${relative.replace(/^[/\\]+/, "")}`);
  return target === root || target.startsWith(`${root}${path.sep}`) ? target : null;
}

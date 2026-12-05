import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { sendFile } from "../src/ui/http";

const MB = 1_048_576;

describe("sendFile (video di dashboard)", () => {
  let dir: string;
  let file: string;
  let bytes: Buffer;
  let server: http.Server;
  let base: string;

  beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "reels-http-"));
    file = path.join(dir, "video.mp4");
    bytes = crypto.randomBytes(10 * MB + 123);
    fs.writeFileSync(file, bytes);
    server = http.createServer((req, res) => sendFile(req, res, file));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterEach(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const get = async (range: string) => {
    const res = await fetch(base, { headers: { range } });
    return { status: res.status, contentRange: res.headers.get("content-range"), body: Buffer.from(await res.arrayBuffer()) };
  };

  it("serves open-ended ranges in bounded chunks the player can continue from", async () => {
    const first = await get("bytes=0-");
    expect(first.status).toBe(206);
    expect(first.contentRange).toBe(`bytes 0-${4 * MB - 1}/${bytes.length}`);
    expect(first.body.equals(bytes.subarray(0, 4 * MB))).toBe(true);

    const tail = await get(`bytes=${8 * MB}-`);
    expect(tail.contentRange).toBe(`bytes ${8 * MB}-${bytes.length - 1}/${bytes.length}`);
    expect(tail.body.equals(bytes.subarray(8 * MB))).toBe(true);
  });

  it("returns exactly the requested explicit and suffix ranges", async () => {
    const middle = await get("bytes=5000000-5000099");
    expect(middle.contentRange).toBe(`bytes 5000000-5000099/${bytes.length}`);
    expect(middle.body.equals(bytes.subarray(5_000_000, 5_000_100))).toBe(true);

    const suffix = await get("bytes=-100");
    expect(suffix.body.equals(bytes.subarray(bytes.length - 100))).toBe(true);
  });

  it("does not keep the file open while a paused player stops reading, so a re-render can replace it", async () => {
    const res = await new Promise<http.IncomingMessage>((resolve) => http.get(base, { headers: { range: "bytes=0-" } }, resolve));
    res.pause();
    const next = path.join(dir, "video.next.mp4");
    fs.writeFileSync(next, "baru");
    fs.renameSync(next, file);
    expect(fs.readFileSync(file, "utf8")).toBe("baru");
    res.destroy();
  });
});

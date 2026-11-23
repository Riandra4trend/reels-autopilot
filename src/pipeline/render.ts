import fs from "node:fs";
import path from "node:path";
import { bundle } from "@remotion/bundler";
import { type ChromiumOptions, renderMedia, renderStill, selectComposition } from "@remotion/renderer";
import { log } from "../core/log";
import { REEL_COMPOSITION_ID } from "../shared/constants";
import type { ReelProps } from "../shared/script-schema";
import { normalizeLoudness } from "./loudness";

export type RenderSource = {
  /** src/remotion/index.ts (engine template) atau output/<id>/visual/entry.tsx (engine agent). */
  entryPoint: string;
  props: ReelProps;
  /** Folder aset khusus video ini (voice/, sfx/, music.*, brand/) yang dipakai sebagai publicDir. */
  publicDir: string;
  /** Visual 3D (three.js) butuh WebGL via ANGLE di Chrome headless. */
  webgl: boolean;
};

async function prepare(source: RenderSource) {
  const inputProps = source.props as unknown as Record<string, unknown>;
  const chromiumOptions: ChromiumOptions = source.webgl ? { gl: "angle" } : {};
  const serveUrl = await bundle({ entryPoint: source.entryPoint, publicDir: source.publicDir });
  const composition = await selectComposition({ serveUrl, id: REEL_COMPOSITION_ID, inputProps, chromiumOptions });
  return { inputProps, chromiumOptions, serveUrl, composition };
}

export async function renderReel(
  source: RenderSource,
  out: { videoFile: string; coverFile: string; coverFrame: number; crf: number },
): Promise<{ durationSec: number; sizeBytes: number }> {
  log.step("Bundling komposisi Remotion...");
  const { inputProps, chromiumOptions, serveUrl, composition } = await prepare(source);
  log.step(`Render ${composition.durationInFrames} frame (${(composition.durationInFrames / composition.fps).toFixed(1)} detik)...`);
  let lastLogged = -1;
  await renderMedia({
    composition,
    serveUrl,
    inputProps,
    chromiumOptions,
    codec: "h264",
    audioCodec: "aac",
    audioBitrate: "192k",
    pixelFormat: "yuv420p",
    // BT.709 limited range: standar video HD media sosial (default Remotion 4 = BT.601 full range / yuvj420p).
    colorSpace: "bt709",
    crf: out.crf,
    outputLocation: out.videoFile,
    enforceAudioTrack: true,
    onProgress: ({ progress }) => {
      const pct = Math.floor(progress * 10) * 10;
      if (pct !== lastLogged) {
        lastLogged = pct;
        log.info(`Render ${pct}%`);
      }
    },
  });
  await normalizeLoudness(out.videoFile);
  await renderStill({
    composition,
    serveUrl,
    inputProps,
    chromiumOptions,
    output: out.coverFile,
    frame: Math.min(out.coverFrame, composition.durationInFrames - 1),
    imageFormat: "jpeg",
    jpegQuality: 90,
  });
  return {
    durationSec: composition.durationInFrames / composition.fps,
    sizeBytes: fs.statSync(out.videoFile).size,
  };
}

/**
 * Render beberapa frame jadi PNG dengan satu kali bundling (dipakai agent untuk review visual).
 * `scale` < 1 memperkecil output (lebih cepat; cukup untuk menilai komposisi).
 */
export async function renderFrames(source: RenderSource, frames: number[], outDir: string, scale = 1): Promise<string[]> {
  const { inputProps, chromiumOptions, serveUrl, composition } = await prepare(source);
  fs.mkdirSync(outDir, { recursive: true });
  const files: string[] = [];
  for (const requested of frames) {
    const frame = Math.max(0, Math.min(Math.round(requested), composition.durationInFrames - 1));
    const output = path.join(outDir, `f${frame}.png`);
    await renderStill({ composition, serveUrl, inputProps, chromiumOptions, output, frame, imageFormat: "png", scale });
    files.push(output);
  }
  return files;
}

import path from "node:path";
import { RenderInternals } from "@remotion/renderer";

/**
 * Jalankan ffmpeg bawaan Remotion (tidak perlu instalasi terpisah). Mengembalikan stderr, tempat ffmpeg menulis
 * log dan hasil ukur filter (mis. loudnorm). Exit code ≠ 0 melempar error berisi stderr.
 *
 * Semua path di `args` harus ABSOLUT: Remotion menjalankan binary-nya dari foldernya sendiri (supaya DLL-nya
 * ketemu), jadi path relatif tidak mengarah ke folder kerja pemanggil.
 */
export async function ffmpeg(args: string[]): Promise<string> {
  const result = await RenderInternals.callFf({
    bin: "ffmpeg",
    args,
    indent: false,
    logLevel: "error",
    binariesDirectory: null,
    cancelSignal: undefined,
  });
  return result.stderr;
}

/** Folder ffmpeg/ffprobe bawaan Remotion, untuk program lain yang butuh ffmpeg (mis. yt-dlp menggabung video). */
export function ffmpegDir(): string {
  return path.dirname(RenderInternals.getExecutablePath({ type: "ffmpeg", indent: false, logLevel: "error", binariesDirectory: null }));
}

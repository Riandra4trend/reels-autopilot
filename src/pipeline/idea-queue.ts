import fs from "node:fs";
import path from "node:path";

/** Ide teratas dari antrian (satu per baris; baris kosong & diawali '#' diabaikan). */
export function peekQueuedIdea(queueFile: string): string | null {
  if (!fs.existsSync(queueFile)) return null;
  const line = fs
    .readFileSync(queueFile, "utf8")
    .split(/\r?\n/)
    .map((text) => text.trim())
    .find((text) => text !== "" && !text.startsWith("#"));
  return line ?? null;
}

/** Hapus ide yang sudah jadi video dari antrian dan catat di file "done" (tanggal, id video, ide). */
export function markQueuedIdeaDone(queueFile: string, doneFile: string, idea: string, videoId: string): void {
  const lines = fs.readFileSync(queueFile, "utf8").split(/\r?\n/);
  const index = lines.findIndex((text) => text.trim() === idea);
  if (index >= 0) lines.splice(index, 1);
  fs.writeFileSync(queueFile, lines.join("\n"), "utf8");
  fs.mkdirSync(path.dirname(doneFile), { recursive: true });
  fs.appendFileSync(doneFile, `${new Date().toISOString()}\t${videoId}\t${idea}\n`, "utf8");
}

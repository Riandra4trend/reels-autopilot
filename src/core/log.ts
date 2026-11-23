import fs from "node:fs";
import path from "node:path";
import { styleText } from "node:util";
import { paths } from "./paths";

export type LogLevel = "info" | "step" | "ok" | "warn" | "error";
export type LogEntry = { time: string; level: LogLevel; message: string };

const listeners = new Set<(entry: LogEntry) => void>();

/** Terima setiap baris log (dipakai dashboard web untuk progres proses). Kembalikan fungsi untuk berhenti. */
export function onLog(listener: (entry: LogEntry) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const STYLE: Record<LogLevel, Parameters<typeof styleText>[0]> = {
  info: "gray",
  step: "cyan",
  ok: "green",
  warn: "yellow",
  error: "red",
};

function write(level: LogLevel, message: string) {
  const time = new Date();
  const stamp = time.toTimeString().slice(0, 8);
  const line = `[${stamp}] ${level.toUpperCase().padEnd(5)} ${message}`;
  const out = level === "error" || level === "warn" ? process.stderr : process.stdout;
  out.write(`${styleText(STYLE[level], line)}\n`);
  try {
    fs.mkdirSync(paths.logs, { recursive: true });
    const file = path.join(paths.logs, `${time.toISOString().slice(0, 10)}.log`);
    fs.appendFileSync(file, `${time.toISOString()} ${level.toUpperCase().padEnd(5)} ${message}\n`);
  } catch {
    // Log file tidak wajib; console tetap jalan.
  }
  for (const listener of listeners) {
    try {
      listener({ time: time.toISOString(), level, message });
    } catch {
      // Pendengar yang error tidak boleh menghentikan proses yang sedang log.
    }
  }
}

export const log = {
  info: (message: string) => write("info", message),
  step: (message: string) => write("step", message),
  ok: (message: string) => write("ok", message),
  warn: (message: string) => write("warn", message),
  error: (message: string) => write("error", message),
};

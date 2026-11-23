import { z } from "zod";
import type { AppConfig } from "../core/config";
import { log } from "../core/log";
import { type LlmProvider, runLlm } from "./llm";

/**
 * Ambil objek JSON dari jawaban model: JSON murni, blok ```json```, atau objek {...} terakhir di dalam teks.
 */
export function extractJson(text: string): unknown {
  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    // lanjut ke strategi berikutnya
  }
  const fenced = [...trimmed.matchAll(/```(?:json)?\s*\n([\s\S]*?)```/g)].map((m) => m[1]);
  for (const block of fenced.reverse()) {
    try {
      return JSON.parse(block);
    } catch {
      // coba blok lain
    }
  }
  const candidates = topLevelObjects(trimmed);
  for (const candidate of candidates.reverse()) {
    try {
      return JSON.parse(candidate);
    } catch {
      // coba kandidat lain
    }
  }
  throw new Error("Tidak menemukan JSON valid di jawaban model");
}

/** Potongan teks `{...}` level teratas dengan kurung seimbang (mengabaikan kurung di dalam string). */
function topLevelObjects(text: string): string[] {
  const found: string[] = [];
  let depth = 0;
  let start = -1;
  let inString = false;
  let escaped = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"' && depth > 0) inString = true;
    else if (ch === "{") {
      if (depth === 0) start = i;
      depth++;
    } else if (ch === "}" && depth > 0) {
      depth--;
      if (depth === 0) found.push(text.slice(start, i + 1));
    }
  }
  return found;
}

export type StructuredRequest<T> = {
  label: string;
  system: string;
  prompt: string;
  schema: z.ZodType<T>;
  research?: boolean;
  /** Validasi tambahan di luar schema; kembalikan daftar masalah (kosong = lolos). */
  check?: (value: T) => string[];
  maxAttempts?: number;
};

export type StructuredResult<T> = { value: T; provider: LlmProvider; durationMs: number; attempts: number };

/**
 * Minta Claude menghasilkan JSON sesuai schema zod. Jika gagal validasi, Claude diminta memperbaiki
 * JSON-nya sendiri (tanpa riset ulang) sampai `maxAttempts`.
 */
export async function generateStructured<T>(req: StructuredRequest<T>, config: AppConfig): Promise<StructuredResult<T>> {
  const jsonSchema = z.toJSONSchema(req.schema, { target: "draft-7" }) as Record<string, unknown>;
  const maxAttempts = req.maxAttempts ?? 3;
  let prompt = req.prompt;
  let research = req.research ?? false;
  let totalMs = 0;
  let lastProblems: string[] = [];

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const result = await runLlm({ label: req.label, system: req.system, prompt, jsonSchema, research }, config);
    totalMs += result.durationMs;
    let raw: unknown;
    try {
      raw = result.structured ?? extractJson(result.text);
    } catch (error) {
      lastProblems = [(error as Error).message];
      raw = null;
    }
    if (raw !== null) {
      const parsed = req.schema.safeParse(raw);
      if (parsed.success) {
        lastProblems = req.check?.(parsed.data) ?? [];
        if (lastProblems.length === 0) {
          return { value: parsed.data, provider: result.provider, durationMs: totalMs, attempts: attempt };
        }
      } else {
        lastProblems = parsed.error.issues.map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`);
      }
    }
    log.warn(`Output ${req.label} belum valid (percobaan ${attempt}/${maxAttempts}): ${lastProblems.slice(0, 5).join(" | ")}`);
    const previous = raw === null ? result.text.slice(0, 12000) : JSON.stringify(raw);
    prompt = [
      req.prompt,
      "\n\n# PERBAIKAN",
      "Jawaban kamu sebelumnya belum memenuhi aturan. Masalah:",
      ...lastProblems.slice(0, 20).map((problem) => `- ${problem}`),
      "\nJawaban sebelumnya:",
      previous,
      "\nKembalikan versi LENGKAP yang sudah diperbaiki (semua field), tetap patuhi semua instruksi di atas.",
    ].join("\n");
    research = false;
  }
  throw new Error(`Claude gagal menghasilkan ${req.label} yang valid: ${lastProblems.slice(0, 8).join(" | ")}`);
}

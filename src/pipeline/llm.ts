import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import spawn from "cross-spawn";
import type { AppConfig } from "../core/config";
import { log } from "../core/log";

export type LlmProvider = "claude" | "omp";

export type LlmRequest = {
  /** Label singkat untuk log, mis. "naskah" atau "brainstorm". */
  label: string;
  /** System prompt pendek (instruksi utama ada di `prompt`). */
  system: string;
  prompt: string;
  /** JSON Schema output. Claude Code memvalidasi via --json-schema; omp menerimanya di dalam prompt. */
  jsonSchema?: Record<string, unknown>;
  /** Izinkan web search untuk verifikasi fakta. */
  research?: boolean;
};

export type LlmResult = {
  provider: LlmProvider;
  /** Teks jawaban akhir model. */
  text: string;
  /** Output terstruktur dari Claude Code (--json-schema), null bila provider tidak mendukung. */
  structured: unknown | null;
  durationMs: number;
};

type ResolvedProvider = { provider: LlmProvider; bin: string };

let resolvedCache: ResolvedProvider | null = null;

function findOnPath(names: string[]): string | null {
  const dirs = (process.env.PATH ?? "").split(path.delimiter).filter(Boolean);
  for (const dir of dirs) {
    for (const name of names) {
      const candidate = path.join(dir, name);
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return null;
}

/** Bandingkan "2.1.317" vs "2.1.40" secara numerik. */
function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map((part) => Number.parseInt(part, 10) || 0);
  const pb = b.split(".").map((part) => Number.parseInt(part, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/** Claude Code yang ikut terpasang bersama ekstensi VS Code / Cursor (versi terbaru). */
function findClaudeInEditorExtensions(): string | null {
  const home = os.homedir();
  const roots = [".vscode", ".vscode-insiders", ".cursor", ".windsurf"].map((dir) => path.join(home, dir, "extensions"));
  const exe = process.platform === "win32" ? "claude.exe" : "claude";
  let best: { version: string; bin: string } | null = null;
  for (const root of roots) {
    if (!fs.existsSync(root)) continue;
    for (const entry of fs.readdirSync(root)) {
      const match = /^anthropic\.claude-code-(\d+(?:\.\d+)*)/.exec(entry);
      if (!match) continue;
      const bin = path.join(root, entry, "resources", "native-binary", exe);
      if (!fs.existsSync(bin)) continue;
      if (!best || compareVersions(match[1], best.version) > 0) best = { version: match[1], bin };
    }
  }
  return best?.bin ?? null;
}

function findClaudeBin(configured: string | null): string | null {
  const explicit = configured ?? process.env.CLAUDE_BIN;
  if (explicit) return fs.existsSync(explicit) ? explicit : null;
  const exe = process.platform === "win32" ? "claude.exe" : "claude";
  const nativeInstall = path.join(os.homedir(), ".local", "bin", exe);
  return (
    findOnPath(process.platform === "win32" ? ["claude.exe", "claude.cmd", "claude"] : ["claude"]) ??
    (fs.existsSync(nativeInstall) ? nativeInstall : null) ??
    findClaudeInEditorExtensions()
  );
}

function findOmpBin(configured: string | null): string | null {
  const explicit = configured ?? process.env.OMP_BIN;
  if (explicit) return fs.existsSync(explicit) ? explicit : null;
  const bundled = path.join(process.env.LOCALAPPDATA ?? "", "omp", "omp.exe");
  return (
    findOnPath(process.platform === "win32" ? ["omp.exe", "omp.cmd", "omp"] : ["omp"]) ??
    (process.env.LOCALAPPDATA && fs.existsSync(bundled) ? bundled : null)
  );
}

export function resolveProvider(config: AppConfig): ResolvedProvider {
  if (resolvedCache) return resolvedCache;
  const { provider, claude, omp } = config.llm;
  const claudeBin = provider === "omp" ? null : findClaudeBin(claude.bin);
  const ompBin = provider === "claude" ? null : findOmpBin(omp.bin);
  if (provider !== "omp" && claudeBin) resolvedCache = { provider: "claude", bin: claudeBin };
  else if (provider !== "claude" && ompBin) resolvedCache = { provider: "omp", bin: ompBin };
  else {
    throw new Error(
      provider === "claude"
        ? "Claude Code tidak ditemukan. Install (https://claude.ai/install) atau isi llm.claude.bin / CLAUDE_BIN."
        : provider === "omp"
          ? "omp tidak ditemukan. Isi llm.omp.bin atau OMP_BIN."
          : "Claude Code maupun omp tidak ditemukan. Install salah satunya dan login dengan subscription Claude kamu.",
    );
  }
  return resolvedCache;
}

type ProcessOutput = { stdout: string; stderr: string; code: number | null };

/** Hentikan proses beserta anak-anaknya (Claude Code menjalankan render/tsc sebagai child process). */
function killTree(pid: number | undefined) {
  if (pid === undefined) return;
  if (process.platform === "win32") {
    spawn.sync("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
    return;
  }
  try {
    process.kill(pid, "SIGKILL");
  } catch {
    // Proses sudah selesai.
  }
}

function runProcess(bin: string, args: string[], stdin: string, cwd: string, timeoutMs: number): Promise<ProcessOutput> {
  const { promise, resolve, reject } = Promise.withResolvers<ProcessOutput>();
  const child = spawn(bin, args, { cwd, windowsHide: true, env: process.env });
  let stdout = "";
  let stderr = "";
  const timer = setTimeout(() => {
    killTree(child.pid);
    reject(new Error(`LLM timeout setelah ${Number((timeoutMs / 60_000).toFixed(1))} menit`));
  }, timeoutMs);
  child.stdout?.setEncoding("utf8").on("data", (chunk: string) => {
    stdout += chunk;
  });
  child.stderr?.setEncoding("utf8").on("data", (chunk: string) => {
    stderr += chunk;
  });
  child.on("error", (error) => {
    clearTimeout(timer);
    reject(error);
  });
  child.on("close", (code) => {
    clearTimeout(timer);
    resolve({ stdout, stderr, code });
  });
  child.stdin?.end(stdin, "utf8");
  return promise;
}

/** Folder kosong supaya CLAUDE.md/AGENTS.md proyek lain tidak ikut terbaca. */
function neutralCwd(): string {
  const dir = path.join(os.tmpdir(), "reels-autopilot-llm");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

type ClaudeEnvelope = {
  result: string;
  structured: unknown | null;
  sessionId: string | null;
  /** Ringkasan aksi yang ditolak aturan izin, mis. `PowerShell: cd x; npx tsc`. */
  denials: string[];
};

/** Claude Code `--output-format json` menulis satu objek hasil di baris terakhir stdout. */
function parseClaudeEnvelope({ stdout, stderr, code }: ProcessOutput): ClaudeEnvelope {
  const jsonLine = stdout
    .split(/\r?\n/)
    .reverse()
    .find((line) => line.trimStart().startsWith("{"));
  if (!jsonLine) {
    throw new Error(`Claude Code tidak mengembalikan JSON (exit ${code}). stderr: ${stderr.trim().slice(0, 800)}`);
  }
  const envelope = JSON.parse(jsonLine) as {
    is_error?: boolean;
    subtype?: string;
    result?: string;
    structured_output?: unknown;
    session_id?: string;
    permission_denials?: Array<{ tool_name?: string; tool_input?: Record<string, unknown> }>;
  };
  if (envelope.is_error || envelope.subtype !== "success") {
    // Limit subscription muncul sebagai is_error dengan subtype "success"; tampilkan pesannya saja.
    const reason = envelope.subtype && envelope.subtype !== "success" ? ` (${envelope.subtype})` : "";
    throw new Error(`Claude Code error${reason}: ${(envelope.result ?? stderr).slice(0, 800)}`);
  }
  const denials = (envelope.permission_denials ?? []).map(({ tool_name, tool_input }) => {
    const detail = tool_input?.command ?? tool_input?.file_path ?? tool_input?.path ?? "";
    return `${tool_name ?? "?"}: ${String(detail).slice(0, 160)}`;
  });
  return {
    result: envelope.result ?? "",
    structured: envelope.structured_output ?? null,
    sessionId: envelope.session_id ?? null,
    denials,
  };
}

async function runClaude(bin: string, req: LlmRequest, config: AppConfig): Promise<Omit<LlmResult, "durationMs">> {
  const tools = req.research ? "WebSearch,WebFetch" : "";
  const args = [
    "-p",
    "--output-format",
    "json",
    "--no-session-persistence",
    "--model",
    config.llm.claude.model,
    "--system-prompt",
    req.system,
    "--tools",
    tools,
  ];
  if (req.research) args.push("--allowedTools", tools);
  if (config.llm.claude.effort) args.push("--effort", config.llm.claude.effort);
  if (req.jsonSchema) args.push("--json-schema", JSON.stringify(req.jsonSchema));

  const output = await runProcess(bin, args, req.prompt, neutralCwd(), config.llm.timeoutMinutes * 60_000);
  const envelope = parseClaudeEnvelope(output);
  return { provider: "claude", text: envelope.result, structured: envelope.structured };
}

async function runOmp(bin: string, req: LlmRequest, config: AppConfig): Promise<Omit<LlmResult, "durationMs">> {
  const cwd = neutralCwd();
  const promptFile = path.join(cwd, `prompt-${process.pid}-${Date.now()}.md`);
  const schemaBlock = req.jsonSchema
    ? `\n\n# JSON SCHEMA (wajib dipatuhi)\n\`\`\`json\n${JSON.stringify(req.jsonSchema)}\n\`\`\`\nBalas HANYA dengan satu objek JSON valid sesuai schema di atas, tanpa teks lain.`
    : "";
  fs.writeFileSync(promptFile, req.prompt + schemaBlock, "utf8");
  const { omp } = config.llm;
  const args = ["-p", "--no-session", "--no-skills", "--no-rules", "--no-extensions", "--no-title", "--system-prompt", req.system];
  if (omp.model) args.push("--model", omp.model);
  if (omp.thinking) args.push("--thinking", omp.thinking);
  if (req.research) args.push("--tools", "web_search", "--auto-approve");
  else args.push("--no-tools");
  args.push(`@${promptFile}`, "Kerjakan instruksi di file terlampir dan balas persis sesuai format yang diminta.");
  try {
    const { stdout, stderr, code } = await runProcess(bin, args, "", cwd, config.llm.timeoutMinutes * 60_000);
    if (code !== 0) throw new Error(`omp exit ${code}: ${(stderr || stdout).trim().slice(0, 800)}`);
    return { provider: "omp", text: stdout.trim(), structured: null };
  } finally {
    fs.rmSync(promptFile, { force: true });
  }
}

export async function runLlm(req: LlmRequest, config: AppConfig): Promise<LlmResult> {
  const { provider, bin } = resolveProvider(config);
  const started = Date.now();
  log.info(`Claude (${provider}) mengerjakan: ${req.label}${req.research ? " + riset web" : ""}...`);
  const result = provider === "claude" ? await runClaude(bin, req, config) : await runOmp(bin, req, config);
  const durationMs = Date.now() - started;
  log.info(`Claude selesai (${req.label}) dalam ${Math.round(durationMs / 1000)} detik`);
  return { ...result, durationMs };
}

export type AgentTask = {
  label: string;
  prompt: string;
  /** Root proyek: agent membaca kit/skill dari sini. */
  cwd: string;
  /** Aturan izin Claude Code (path relatif cwd), mis. "Write(output/x/visual/**)". */
  allowedTools: string[];
  /** Selalu ditolak walau di dalam cwd (rahasia: .env, token Instagram). */
  deniedTools: string[];
  /** Lanjutkan sesi Claude Code sebelumnya (untuk putaran perbaikan). */
  resumeSessionId: string | null;
  /** Batas waktu putaran ini; proses (beserta anak-anaknya) dihentikan setelahnya. */
  timeoutMs: number;
};

export type AgentResult = { provider: LlmProvider; text: string; sessionId: string | null; durationMs: number };

/**
 * Jalankan Claude sebagai agent (bisa baca/tulis file & menjalankan perintah yang diizinkan).
 * Claude Code: mode dontAsk + daftar izin eksplisit, jadi agent hanya bisa menulis di folder yang diizinkan.
 * omp: tidak punya izin per-path, jadi seluruh tool aktif dengan auto-approve.
 */
export async function runAgentTask(task: AgentTask, config: AppConfig): Promise<AgentResult> {
  const { provider, bin } = resolveProvider(config);
  const { timeoutMs } = task;
  const started = Date.now();
  log.info(`Claude (${provider}) mengerjakan: ${task.label}... (maks. ${Math.round(timeoutMs / 60_000)} menit)`);
  let text: string;
  let sessionId: string | null = null;
  if (provider === "claude") {
    const args = ["-p", "--output-format", "json", "--model", config.llm.claude.model, "--permission-mode", "dontAsk"];
    args.push("--allowedTools", ...task.allowedTools);
    if (task.deniedTools.length > 0) args.push("--disallowedTools", ...task.deniedTools);
    if (task.resumeSessionId) args.push("--resume", task.resumeSessionId);
    args.push("--effort", config.llm.agentEffort);
    const envelope = parseClaudeEnvelope(await runProcess(bin, args, task.prompt, task.cwd, timeoutMs));
    for (const denial of [...new Set(envelope.denials)]) log.warn(`Izin ditolak untuk agent → ${denial}`);
    text = envelope.result;
    sessionId = envelope.sessionId;
  } else {
    const promptFile = path.join(neutralCwd(), `agent-${process.pid}-${Date.now()}.md`);
    fs.writeFileSync(promptFile, task.prompt, "utf8");
    const { omp } = config.llm;
    const args = ["-p", "--no-session", "--no-title", "--auto-approve", "--cwd", task.cwd];
    if (omp.model) args.push("--model", omp.model);
    if (omp.thinking) args.push("--thinking", omp.thinking);
    args.push(`@${promptFile}`, "Kerjakan tugas di file terlampir sampai selesai.");
    try {
      const { stdout, stderr, code } = await runProcess(bin, args, "", task.cwd, timeoutMs);
      if (code !== 0) throw new Error(`omp exit ${code}: ${(stderr || stdout).trim().slice(0, 800)}`);
      text = stdout.trim();
    } finally {
      fs.rmSync(promptFile, { force: true });
    }
  }
  const durationMs = Date.now() - started;
  log.info(`Claude selesai (${task.label}) dalam ${Math.round(durationMs / 60_000)} menit`);
  return { provider, text, sessionId, durationMs };
}

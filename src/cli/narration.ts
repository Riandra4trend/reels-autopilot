import { parseArgs, styleText } from "node:util";
import { z } from "zod";
import { type AppConfig, loadConfig } from "../core/config";
import { log } from "../core/log";
import { loadDraft } from "../pipeline/drafts";
import { checkScript } from "../pipeline/script";
import { chooseTake, isTakeCurrent, listTakes, recordPreviews, recordTake, takeAudioFile } from "../pipeline/takes";
import { STYLE_PRESETS } from "../pipeline/voice/catalog";
import { choiceLabel, type VoiceChoice, VoiceChoiceSchema, voiceKey } from "../pipeline/voice/choice";
import { resolveVoiceProvider } from "../pipeline/voice/provider";
import { loadSloganStore, lockSlogan, recordSloganCandidates, sloganFile, sloganText, unlockSlogan } from "../pipeline/voice/slogan";

/** Flag pilihan suara yang sama untuk `take` dan `slogan`. */
const VOICE_FLAGS = {
  /** Pilihan lengkap sebagai JSON (dipakai dashboard). */
  choice: { type: "string" },
  provider: { type: "string" },
  voice: { type: "string" },
  style: { type: "string", multiple: true },
  emphasis: { type: "boolean" },
  contextual: { type: "boolean" },
  model: { type: "string" },
  rate: { type: "string" },
  pitch: { type: "string" },
} as const;

type VoiceFlags = {
  choice?: string;
  provider?: string;
  voice?: string;
  style?: string[];
  emphasis?: boolean;
  contextual?: boolean;
  model?: string;
  rate?: string;
  pitch?: string;
};

/** Pilihan suara dari flag: mulai dari suara default (atau provider yang disebut), lalu ditimpa flag yang diisi. */
function choiceFromFlags(flags: VoiceFlags, config: AppConfig): VoiceChoice {
  let candidate: unknown;
  if (flags.choice) {
    try {
      candidate = JSON.parse(flags.choice);
    } catch {
      throw new Error("--choice harus JSON pilihan suara.");
    }
  } else {
    const provider = flags.provider ? z.enum(["gemini", "edge", "elevenlabs"]).parse(flags.provider) : resolveVoiceProvider(config);
    const { gemini, edge, elevenlabs } = config.voice;
    candidate =
      provider === "gemini"
        ? {
            provider,
            voice: flags.voice ?? gemini.voice,
            model: flags.model ?? gemini.model,
            style: flags.style?.[0] ?? gemini.style,
            emphasis: flags.emphasis ?? gemini.emphasis,
            contextual: flags.contextual ?? gemini.contextual,
          }
        : provider === "edge"
          ? { provider, name: flags.voice ?? edge.name, rate: flags.rate ?? edge.rate, pitch: flags.pitch ?? edge.pitch }
          : {
              ...elevenlabs,
              provider,
              voiceId: flags.voice ?? elevenlabs.voiceId,
              model: flags.model ?? elevenlabs.model,
              contextual: flags.contextual ?? elevenlabs.contextual,
            };
  }
  const parsed = VoiceChoiceSchema.safeParse(candidate);
  if (!parsed.success) throw new Error(`Pilihan suara tidak valid:\n${z.prettifyError(parsed.error)}`);
  return parsed.data;
}

const styleOf = (choice: VoiceChoice) => (choice.provider === "gemini" && choice.style ? ` · "${choice.style}"` : "");

function printTakes(draftId: string, config: AppConfig): void {
  const draft = loadDraft(draftId);
  const takes = listTakes(draft.id);
  if (takes.length === 0) {
    console.log(`Belum ada take. Rekam: npm run take -- ${draft.id}`);
    return;
  }
  for (const take of takes) {
    const marks = [
      take.number === draft.chosenTake ? styleText("green", "dipakai") : null,
      isTakeCurrent(take, draft, config) ? null : styleText("yellow", "basi (naskah berubah)"),
      take.slogan === "tetap" ? "slogan tetap" : null,
    ].filter(Boolean);
    console.log(
      `Take ${String(take.number).padEnd(3)} ${(take.durationMs / 1000).toFixed(1).padStart(5)} dtk  ${take.label}${styleOf(take.voice)}` +
        (marks.length ? `  [${marks.join(", ")}]` : ""),
    );
  }
}

/**
 * Tahap 2 (Suara) untuk satu naskah: rekam take narasi, cuplikan gaya bicara, pilih take untuk video.
 * `npm run take -- <naskah> [--style "…"] [--voice <id>] [--provider …]` | `--preview [--style …]` | `--use <n>` | `--list`
 */
export async function cmdTake(args: string[]): Promise<unknown> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    allowNegative: true,
    options: {
      ...VOICE_FLAGS,
      use: { type: "string" },
      list: { type: "boolean", default: false },
      preview: { type: "boolean", default: false },
    },
  });
  const [draftId] = positionals;
  if (!draftId) throw new Error("Sebutkan id naskah: npm run take -- <id> (lihat dashboard → Naskah, atau folder data/drafts).");
  const config = loadConfig();
  const draft = loadDraft(draftId);
  if (values.list) {
    printTakes(draft.id, config);
    return;
  }
  if (values.use !== undefined) {
    const number = values.use === "none" ? null : Number(values.use);
    if (number !== null && (!Number.isInteger(number) || number < 1)) throw new Error("Pakai: --use <nomor take> atau --use none");
    chooseTake(draft.id, number, config);
    log.ok(number === null ? "Tidak ada take yang dipakai." : `Take ${number} dipakai untuk video. Lanjut: npm run make -- --draft ${draft.id}`);
    return { draftId: draft.id, take: number };
  }

  const { errors } = checkScript(draft.script, draft.brand !== null, config);
  if (errors.length > 0) throw new Error(`Betulkan naskahnya dulu:\n${errors.map((issue) => `- ${issue.message}`).join("\n")}`);
  const choice = choiceFromFlags(values, config);
  if (values.preview) {
    if (choice.provider !== "gemini") throw new Error("Cuplikan gaya bicara hanya untuk suara Gemini (Edge dan ElevenLabs tidak punya arahan gaya).");
    const styles = values.style?.length ? values.style : [choice.style, ...STYLE_PRESETS.map((preset) => preset.style)].slice(0, 4);
    await recordPreviews(draft, choice, styles, config);
    return { draftId: draft.id };
  }
  const take = await recordTake(draft, choice, { fallback: false }, config);
  log.info(`File: ${takeAudioFile(draft.id, take.number)}`);
  log.info(`Pakai take ini untuk video: npm run take -- ${draft.id} --use ${take.number}`);
  return { draftId: draft.id, take: take.number };
}

function printSlogans(config: AppConfig): void {
  const store = loadSloganStore();
  const text = sloganText(config);
  console.log(`Ajakan follow sekarang: "${text}"`);
  const locked = Object.values(store.locked);
  if (locked.length === 0) console.log("Belum ada slogan terkunci.");
  for (const clip of locked) {
    const current = clip.text === text ? "" : styleText("yellow", " (teks lama, tidak dipakai)");
    console.log(`Terkunci  ${voiceKey(clip.voice)}${styleOf(clip.voice)}${current}\n          ${sloganFile(clip)}`);
  }
  for (const clip of store.candidates) {
    console.log(`Kandidat  ${clip.id.padEnd(16)} ${choiceLabel(clip.voice)}${styleOf(clip.voice)}  ${(clip.durationMs / 1000).toFixed(1)} dtk`);
  }
}

/**
 * Slogan tetap: rekam beberapa kandidat ajakan follow dengan suara ini, lalu kunci satu supaya penutup setiap
 * video sama persis. `npm run slogan [-- --style "…"] [--count 4]` | `--lock <id>` | `--unlock <voiceKey>` | `--list`
 */
export async function cmdSlogan(args: string[]): Promise<unknown> {
  const { values } = parseArgs({
    args,
    allowNegative: true,
    options: {
      ...VOICE_FLAGS,
      count: { type: "string" },
      lock: { type: "string" },
      unlock: { type: "string" },
      list: { type: "boolean", default: false },
    },
  });
  const config = loadConfig();
  if (values.list) {
    printSlogans(config);
    return;
  }
  if (values.lock) {
    const store = lockSlogan(values.lock);
    const clip = Object.values(store.locked).find((item) => item.id === values.lock);
    log.ok(`Slogan dikunci untuk ${clip ? voiceKey(clip.voice) : "suara ini"}: dipakai di akhir setiap narasi baru dengan suara itu.`);
    return;
  }
  if (values.unlock) {
    unlockSlogan(values.unlock);
    log.ok(`Slogan untuk ${values.unlock} dilepas: penutup direkam ulang di setiap narasi.`);
    return;
  }
  const count = values.count === undefined ? 4 : Number(values.count);
  if (!Number.isInteger(count) || count < 1 || count > 6) throw new Error("--count harus 1–6.");
  const candidates = await recordSloganCandidates({ choice: choiceFromFlags(values, config), count, config });
  for (const clip of candidates) console.log(`${clip.id.padEnd(16)} ${styleOf(clip.voice).slice(3) || choiceLabel(clip.voice)}  ${sloganFile(clip)}`);
  log.info("Dengarkan, lalu kunci yang paling enak: npm run slogan -- --lock <id> (atau di dashboard → Naskah → Suara).");
  return { candidates: candidates.length };
}

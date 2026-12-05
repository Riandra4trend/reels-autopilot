import { z } from "zod";
import type { AppConfig } from "../../core/config";
import { log } from "../../core/log";
import { generateStructured } from "../structured";

/**
 * Intonasi ikut konteks: sebelum direkam, Claude menjadi sutradara suara dan mengarahkan intonasi tiap babak sesuai
 * isinya (kesal di masalah, semangat di solusi, bangga menyebut istilah …) mengikuti pola narator patokan.
 *
 * - Gemini: tiap babak jadi giliran bicara dengan `speech_metadata.style` sendiri (alur intonasi babak itu), plus tag
 *   vokal <…>. Arahan per babak, bukan per kalimat: tiap pergantian giliran memberi jeda.
 * - ElevenLabs v3/v4: arahan ditulis sebagai audio tag [ … ] di dalam teks, tepat sebelum kata yang diwarnainya;
 *   model membacanya sebagai arahan, tidak diucapkan.
 */

/** Satu giliran bicara Gemini: teks (boleh berisi tag vokal <…>) + arahan intonasinya. */
export type SpeechTurn = { text: string; style: string };

/** Tag vokal dari dokumentasi Gemini TTS yang cocok untuk narator (dipakai hemat). */
export const VOCAL_TAGS = ["short pause", "breath", "laugh", "chuckle", "sigh", "gasp", "phew", "tsk"] as const;
const MAX_VOCAL_TAGS = 3;
const MAX_AUDIO_TAGS = 4;

const VOCAL_TAG = /<([^<>]*)>/g;
const AUDIO_TAG = /\[([^[\]]*)\]/g;
const squash = (text: string) => text.replace(/\s+/g, " ").trim();

/** Model ElevenLabs yang membaca audio tag [ … ] sebagai arahan (model lama membacakannya). */
export const supportsAudioTags = (model: string) => /^eleven_v[34]/.test(model);

type Mode = "turns" | "tags";

const ChapterSchema = z.object({
  id: z.number().int().min(0),
  style: z.string().trim().max(240).describe("Gemini: alur intonasi babak ini, 4–30 kata bahasa Inggris. ElevenLabs: boleh kosong."),
  text: z.string().min(1).max(900).describe("Teks babak aslinya persis, hanya disisipi tag."),
});
const DirectionSchema = z.object({ chapters: z.array(ChapterSchema).min(1) });
type Chapter = z.infer<typeof ChapterSchema>;

/** Masalah arahan: tiap babak tepat satu entri berurutan, teksnya sama persis selain tag yang diizinkan. */
export function directionProblems(scenes: string[], chapters: Chapter[], mode: Mode = "turns"): string[] {
  const problems: string[] = [];
  if (chapters.length !== scenes.length) problems.push(`harus ada tepat ${scenes.length} babak (id 0–${scenes.length - 1}), bukan ${chapters.length}`);
  chapters.forEach((chapter, index) => {
    if (chapter.id !== index) problems.push(`babak ke-${index + 1} harus ber-id ${index}, bukan ${chapter.id}`);
    if (mode === "turns") {
      if (chapter.style.length < 3) problems.push(`babak ${chapter.id}: style wajib diisi`);
      if (chapter.text.search(AUDIO_TAG) >= 0) problems.push(`babak ${chapter.id}: jangan pakai tag [ … ], hanya tag vokal < … >`);
      const tags = [...chapter.text.matchAll(VOCAL_TAG)].map((match) => match[1].trim().toLowerCase());
      const unknown = tags.filter((tag) => !(VOCAL_TAGS as readonly string[]).includes(tag));
      if (unknown.length > 0) problems.push(`babak ${chapter.id}: tag tidak dikenal ${unknown.map((tag) => `<${tag}>`).join(", ")}`);
      if (tags.length > MAX_VOCAL_TAGS) problems.push(`babak ${chapter.id}: maksimal ${MAX_VOCAL_TAGS} tag vokal`);
    } else {
      if (chapter.text.search(VOCAL_TAG) >= 0) problems.push(`babak ${chapter.id}: jangan pakai tag < … >, hanya audio tag [ … ]`);
      const tags = [...chapter.text.matchAll(AUDIO_TAG)].map((match) => match[1].trim());
      if (tags.length > MAX_AUDIO_TAGS) problems.push(`babak ${chapter.id}: maksimal ${MAX_AUDIO_TAGS} audio tag`);
      for (const tag of tags) {
        if (!/^[A-Za-z][A-Za-z ,'-]{1,38}$/.test(tag)) problems.push(`babak ${chapter.id}: audio tag [${tag}] harus 1–5 kata bahasa Inggris`);
      }
    }
    const original = scenes[chapter.id];
    const plain = squash(chapter.text.replace(mode === "turns" ? VOCAL_TAG : AUDIO_TAG, " ")).toLowerCase();
    if (original !== undefined && plain !== squash(original).toLowerCase()) {
      problems.push(`babak ${chapter.id}: teks harus sama persis dengan aslinya, hanya boleh disisipi tag`);
    }
  });
  return problems;
}

/** Babak berurutan dengan arahan yang sama digabung jadi satu giliran supaya tidak ada jeda yang tidak perlu. */
export function mergeTurns(chapters: Chapter[]): SpeechTurn[] {
  const turns: SpeechTurn[] = [];
  for (const chapter of chapters) {
    const text = squash(chapter.text);
    const last = turns.at(-1);
    if (last && last.style.toLowerCase() === chapter.style.toLowerCase()) last.text = `${last.text} ${text}`;
    else turns.push({ text, style: chapter.style });
  }
  return turns;
}

const TURN_RULES = [
  '- `style`: 4–30 English words describing the delivery ARC of that chapter in reading order: what each part sounds like (emotion + pitch movement) and which words get punched. e.g. "mock-annoyed with a pitch drop on \'habis\', then quick and upbeat on the fix, proud punch on \'jack-up rig\'". Name the moments by their words so the narrator knows where each shift happens.',
  `- \`text\`: the chapter copied EXACTLY. You may only insert up to ${MAX_VOCAL_TAGS} inline vocal tags from this list, where a real narrator would make that sound: ${VOCAL_TAGS.map((tag) => `<${tag}>`).join(", ")}. Use them sparingly.`,
];

const TAG_RULES = [
  '- `style`: leave it empty.',
  `- \`text\`: the chapter copied EXACTLY, with up to ${MAX_AUDIO_TAGS} inline audio tags in square brackets placed right before the words they should colour, in English, 1–5 words each. They direct HOW the following words are said: emotion, energy, pace and small vocal reactions, e.g. [playful], [mock-annoyed], [quick aside], [proud], [amazed], [curious], [excited], [chuckles], [sighs], [short pause]. Put one at the start of every chapter and add more only where the meaning shifts. Never describe accents or change the voice.`,
];

function directorPrompt(scenes: string[], persona: string, mode: Mode, config: AppConfig): string {
  const { delivery, intonation } = config.voice.target;
  return [
    "# TASK",
    "You are the voice director of an Indonesian short-video narrator. For EVERY chapter below, direct how it must be spoken so the intonation follows what each sentence means, exactly the way the reference narrator does it.",
    "",
    delivery ? `## Reference narrator: overall delivery\n${delivery}` : "",
    intonation ? `## How the reference narrator changes intonation with the meaning\n${intonation}` : "",
    persona ? `## Persona style (already applied to the whole take; keep every chapter consistent with it, do not repeat it)\n${persona}` : "",
    "",
    "## Rules",
    ...(mode === "turns" ? TURN_RULES : TAG_RULES),
    '- The base pace stays brisk and conversational everywhere; never ask for slow, dragging or whispered reading, at most "a touch slower" on a newly named term.',
    "- Never add, remove, translate or reorder words; keep spelling, capital letters and punctuation.",
    "- Return one entry per chapter, in order, with the same `id`.",
    "",
    "## Chapters",
    ...scenes.map((scene, id) => `${id}. ${scene}`),
    "",
    "Return ONLY the JSON object matching the provided JSON Schema.",
  ]
    .filter((line, index, all) => line !== "" || all[index - 1] !== "")
    .join("\n");
}

async function direct(scenes: string[], persona: string, mode: Mode, config: AppConfig): Promise<Chapter[]> {
  log.step(`Mengarahkan intonasi ${scenes.length} babak sesuai konteks (Claude)...`);
  const result = await generateStructured(
    {
      label: "arahan intonasi",
      system: "You are a meticulous voice director. You follow the brief exactly and answer only in the requested JSON format.",
      prompt: directorPrompt(scenes, persona, mode, config),
      schema: DirectionSchema,
      check: (direction) => directionProblems(scenes, direction.chapters, mode),
    },
    config,
  );
  return result.value.chapters;
}

/** Gemini: giliran bicara per babak (teks per scene, sudah dengan tekanan kata kunci bila ada). */
export async function directIntonation(scenes: string[], persona: string, config: AppConfig): Promise<SpeechTurn[]> {
  const spoken = scenes.filter((scene) => scene.trim());
  if (spoken.length === 0) return [];
  const turns = mergeTurns(await direct(spoken, persona, "turns", config));
  for (const turn of turns) log.info(`Intonasi: "${turn.text.slice(0, 40)}…" → ${turn.style}`);
  return turns;
}

/** ElevenLabs v3/v4: seluruh badan narasi dengan audio tag [ … ] di tempat intonasinya berubah. */
export async function tagIntonation(scenes: string[], config: AppConfig): Promise<string> {
  const spoken = scenes.filter((scene) => scene.trim());
  if (spoken.length === 0) return "";
  const chapters = await direct(spoken, "", "tags", config);
  for (const chapter of chapters) log.info(`Intonasi: ${squash(chapter.text).slice(0, 90)}…`);
  return chapters.map((chapter) => squash(chapter.text)).join(" ");
}

import type { AppConfig } from "../core/config";
import type { VideoScript } from "../shared/script-schema";
import type { BrandProfile } from "./brands";

/** System prompt pendek; instruksi lengkap dikirim sebagai pesan user. */
export const WRITER_SYSTEM =
  "You are a senior short-form video writer and animation director. You follow the brief exactly and answer only in the requested JSON format.";

/** Tempo narasi rata-rata (kata/detik, termasuk jeda) dari video referensi format ini. */
export const WORDS_PER_SECOND = 2.4;

/** Jumlah kata narasi yang diminta untuk `targetSeconds` detik. */
export const targetWords = (config: AppConfig) => Math.round(config.video.targetSeconds * WORDS_PER_SECOND);

/** Pola kalimat khas format "bikin dari nol" per bahasa. */
const PHRASES = {
  id: {
    format: "BIKIN DARI NOL",
    hook: '"Kalau kamu <aksi paling sederhana yang mungkin>, kamu udah punya <benda>."',
    hookExample: '"Kalau kamu gali lubang sampai keluar air, kamu udah punya sumur."',
    openers: '"Tapi …", "Masalahnya, …", "Sekarang …", "Terus, gimana kalau …?", "Eh, …"',
    fix: '"Jadi kamu <aksi fisik konkret>."',
    reason: '"biar …" / "supaya …"',
    name: '"Ini namanya <istilah asli>."',
    analogy: '"Kayak sedotan yang ditekuk."',
    closing: '"Selamat, kamu udah bikin <benda> <embel-embel singkat yang nendang>."',
    sample:
      '"Kalau kamu gali lubang sampai keluar air, kamu udah punya sumur. Tapi dinding tanahnya longsor, airnya jadi keruh kayak kopi susu. Jadi dindingnya kamu lapisi cincin beton. Ini namanya buis beton. Sekarang airnya jernih, tapi nimba pakai ember itu pegal. Jadi kamu pasang roda beralur di atasnya, talinya tinggal kamu tarik ke bawah. Ini namanya katrol."',
    kickers: 'Hook: "BIKIN <BENDA> DARI NOL". Chapters: "MASALAH: <2–3 kata>". Payoff: "DI DUNIA NYATA" or "SEJARAHNYA". Ending: "SELESAI".',
    titles: '"Versi 1: lubang + keran", "Pipa huruf S", "Pipa ventilasi"; ending: "Kamu bikin <benda>!"',
    ideaTitle: '"Bikin <benda> dari nol"',
    commentQuestion: '"Habis ini mau bikin apa?"',
    units: '"persen", "meter", "kilometer", "rupiah"',
    references: "warung, gang, got, angkot, Monas, Suramadu",
  },
  en: {
    format: "BUILD IT FROM SCRATCH",
    hook: '"If you <the simplest possible action>, you already have a <thing>."',
    hookExample: '"If you dig a hole until water shows up, you already have a well."',
    openers: '"But …", "The problem is, …", "Now …", "And what if …?", "Uh-oh, …"',
    fix: '"So you <concrete physical action>."',
    reason: '"so that …"',
    name: '"This is called <real term>."',
    analogy: '"Like a bent straw."',
    closing: '"Congrats, you just built a <thing> <short punchy tag>."',
    sample:
      '"If you dig a hole until water shows up, you already have a well. But the dirt walls cave in and your water looks like chocolate milk. So you line the walls with concrete rings. This is called a well casing. Now the water is clear, but hauling buckets is exhausting. So you hang a grooved wheel above it and just pull the rope down. This is called a pulley."',
    kickers: 'Hook: "BUILD A <THING> FROM SCRATCH". Chapters: "PROBLEM: <2–3 words>". Payoff: "IN THE REAL WORLD" or "THE HISTORY". Ending: "DONE".',
    titles: '"Version 1: hole + tap", "S-shaped pipe", "Vent pipe"; ending: "You built a <thing>!"',
    ideaTitle: '"Build a <thing> from scratch"',
    commentQuestion: '"What should we build next?"',
    units: '"percent", "meters", "kilometers", "dollars"',
    references: "places and things your audience knows",
  },
} as const;

function languageRules(config: AppConfig): string {
  if (config.account.language === "en") {
    return "All on-screen text, voiceover, and caption in natural, casual spoken English.";
  }
  return [
    "All on-screen text, voiceover, and caption in Bahasa Indonesia lisan yang santai dan natural (gaya ngobrol anak muda yang bersih):",
    'pakai "kamu", "udah", "nggak", "bikin", "biar", "kayak", "makanya"; hindari bahasa baku kaku, slang berat, dan kata kasar.',
  ].join(" ");
}

function accountBlock(config: AppConfig): string {
  const { account } = config;
  return [`Account: ${account.handle}`, `Niche: ${account.niche}`, `Audience: ${account.audience}`].join("\n");
}

function brandBlock(brand: BrandProfile, config: AppConfig): string {
  const phrases = PHRASES[config.account.language];
  return [
    "# SPONSORED VIDEO — BRAND BRIEF",
    `Brand name (write exactly like this): ${brand.name}`,
    brand.instagram ? `Brand Instagram: ${brand.instagram}` : "",
    `Brief from the client:\n${brand.brief}`,
    "",
    "Brand integration rules:",
    `- The video must still be a great "${phrases.format}" video ON ITS OWN, set inside the brand's product world (pipe brand → build a bathroom; camera brand → build a camera; noodle brand → build instant noodles).`,
    '- Include EXACTLY ONE scene of type "brand", in the last third, after the main mechanism is explained: its PROBLEM is one the brand\'s product genuinely solves and its FIX is the viewer choosing that product ("Jadi kamu pakai <produk> …"), using only claims from the brief. Keep it under ~20% of the narration. Fields: `brandName` exactly as written above, `benefit` = that claim in one line.',
    "- Never invent specs, prices, awards, certifications, or comparisons with competitors.",
    "- Mention the brand naturally in the caption. Do NOT add #ad/#iklan — disclosure is added automatically.",
  ]
    .filter(Boolean)
    .join("\n");
}

function referenceBlock(reference: VideoScript): string {
  return [
    "# REFERENCE VIDEO (match its FORMAT, not its content)",
    "Reuse its pacing, chapter rhythm, tone, caption style and theme unless the new topic clearly needs otherwise. The topic/content must be NEW.",
    "```json",
    JSON.stringify(reference, null, 1),
    "```",
  ].join("\n");
}

export type ScriptPromptInput = {
  config: AppConfig;
  idea: string;
  brand: BrandProfile | null;
  reference: VideoScript | null;
  avoidTitles: string[];
  research: boolean;
};

export function scriptPrompt(input: ScriptPromptInput): string {
  const { config, idea, brand, reference, avoidTitles, research } = input;
  const phrases = PHRASES[config.account.language];
  const words = targetWords(config);
  const chapters = Math.min(10, Math.max(4, Math.round(config.video.targetSeconds / 14) - 1));
  return [
    "# TASK",
    `Write ONE Instagram Reel storyboard as JSON in the "${phrases.format}" format (vertical 9:16, faceless explainer: one continuous voiceover, word-by-word captions, and a 3D diorama animation in which a small character acts out every sentence).`,
    "",
    accountBlock(config),
    "",
    `# VIDEO IDEA (from the user)\n${idea}`,
    'If the idea is a topic or a question rather than a thing to build, turn it into one: pick the object or system at the heart of it that the viewer can build step by step (e.g. "kenapa pipa wastafel bentuknya S" → build a bathroom from scratch, where the S-pipe is one of the fixes). If the user lists points to cover, cover all of them in a logical build order.',
    "",
    `# FORMAT: "${phrases.format}"`,
    'The viewer ("kamu") invents a familiar thing from scratch. It starts with the laziest version that technically counts; then every chapter breaks it with a real problem and fixes it with the real solution, until the viewer has built the real thing and understands why every part exists. Each fix teaches ONE true idea from engineering, science or history.',
    `Narration: about ${words} spoken words in total (≈ ${config.video.targetSeconds} s), with ${chapters} chapters (±1) between the hook and the ending.`,
    "",
    `1. Scene 1, type "hook": ONE sentence of 10–18 words in exactly this shape: ${phrases.hook} Technically true, slightly absurd, and it names the thing. No greeting, no question, no "Tahukah kamu". e.g. ${phrases.hookExample}`,
    '2. Chapters, type "step": each chapter is ONE cycle of 20–40 words:',
    `   - PROBLEM: what goes wrong with the version on screen, in one short sentence, plus a concrete and slightly funny consequence for the viewer. Vary the opener: ${phrases.openers}.`,
    `   - FIX: ${phrases.fix} The real-world solution, described as something you do with your hands; optionally the reason in a few words (${phrases.reason}).`,
    `   - NAME: ${phrases.name} when the solution has a real name; otherwise end on a one-line everyday analogy (${phrases.analogy}).`,
    "   Rules: every problem is the most obvious flaw of the version on screen (cause → effect), never a random new topic. Chapters escalate: crude → works → proper → real-world scale. One idea per chapter. Use everyday analogies and familiar references where they fit naturally (" +
      `${phrases.references}).`,
    "3. The second-to-last chapter is the PAYOFF in the real world: who invented it and when, a record, or a number that shows the scale (verified). Compare it with something familiar when possible.",
    `4. LAST scene, type "cta": its voiceover is ONLY the closing line ${phrases.closing} (≤ 14 words). The follow invitation is appended automatically — do NOT write it.`,
    "",
    `Rhythm and tone example (do not reuse its topic or sentences): ${phrases.sample}`,
    "",
    "# VOICEOVER (read by a narrator as one continuous take)",
    `- ${languageRules(config)}`,
    "- Second person, present tense, spoken rhythm: short sentences of 4–14 words, no chains of sub-clauses. Read it aloud in your head: it must sound like a friend explaining, not a textbook. A little humour at the viewer's expense is welcome.",
    `- Write numbers as digits, but spell out symbols and units (${phrases.units}). No emojis, hashtags, parentheses, quotation marks or abbreviations in the voiceover.`,
    '- Never address a crowd ("guys", "teman-teman") and never mention "video ini".',
    "",
    "# HEADER (`kicker`, `title`, `term`) — shown top-left during the whole scene",
    `- kicker: UPPERCASE, ≤ 32 characters. ${phrases.kickers}`,
    `- title: 1–5 words naming the version/solution of this scene, e.g. ${phrases.titles}.`,
    "- term: the 1–3 word key term of the scene, usually the real name the narration introduces. If it is part of the title, spell it identically.",
    "",
    "# CAPTION KEYWORDS AND SOUND",
    "- keywords: 3–6 words/phrases copied EXACTLY from this scene's voiceover — the object, the consequence, the real term. They get a highlight chip in the captions.",
    "- sfx: 1–3 cues per scene. `word` is copied exactly from the voiceover: the word on which the action happens. Sounds: pop (something appears), click (a part is placed/attached), whoosh (fast move or camera fly), rise (something grows or is built up), fall (sliding, sinking, failing), crack (something snaps/breaks), thud (something heavy lands or collapses), splash (water), fail (a problem shows up), ding (the new term is named), success (the final celebration — once, in the last scene).",
    "",
    "# VISUAL DIRECTION (`visual`, every scene) — this drives a custom 3D animation",
    "- One continuous low-poly diorama that EVOLVES: the same place gets upgraded chapter by chapter. Never unrelated slides.",
    '- A small character ("kamu") physically does every action and reacts to every problem (slips, pinches nose, strains, cheers). Say what the character does and feels.',
    "- Say what changes on WHICH spoken word (quote the word), which labels appear (short UPPERCASE nouns pointing at parts), and the camera move (push-in, pull-back, close-up, cutaway through the ground or a wall).",
    "- Problems are shown, not told: the thing visibly breaks, leaks, smells or collapses; then the fix is installed.",
    "- Hook: at frame 0 the character is already doing the action. Ending: the character cheers and the camera pulls back to show the whole finished build.",
    "",
    "# OTHER FIELDS (used by the simpler fallback renderer)",
    "- hook `text`: the hook condensed to ≤ 8 words; `highlight`: 1–2 words copied exactly from that text; `emoji`: the thing itself.",
    "- step `emoji`: one concrete object emoji for the chapter's solution (🧱 🚿 🪜 🔩), not a face.",
    '- For the payoff chapter you may use type "number" instead of "step" when it is about ONE number: `value` is a plain number, `prefix`/`suffix` hold units only (no digits), `label` says what it is.',
    "- cta `text`: any short phrase (it is replaced automatically).",
    "",
    "# ACCURACY (this is posted publicly — critical)",
    "- The story may simplify, but must never teach something false: every mechanism, term, name, year and number must be true. No invented statistics, studies or quotes. If a figure varies, round it safely or drop it.",
    research
      ? "- You have web search. BEFORE writing, verify the mechanism of each step, every real term, and every name/year/number with a few quick searches, and list the URLs you actually relied on in `sources`."
      : "- No web access in this run: rely only on well-established knowledge; `sources` may be empty.",
    '- `confidence`: "high" only if every factual claim is well established; "low" if a core step is disputed or uncertain. Explain anything shaky in `factCheckNote` (in Indonesian).',
    "- Avoid medical/financial advice, politics, religion, SARA, tragedies, and anything that could embarrass the account.",
    "",
    "# CAPTION & HASHTAGS",
    `- \`caption\` (no hashtags): line 1 = the hook; then 1–3 short lines teasing what gets built and learned; end with a question that invites comments (e.g. ${phrases.commentQuestion}). ≤ 500 characters, emojis sparingly.`,
    "- `hashtags`: 5–10 lowercase tags without spaces; mix broad discovery tags and topic-specific ones.",
    "",
    "# THEME",
    '`theme` colours the header and captions on top of a bright daylight 3D diorama. Use "paper" (light, dark text) for almost every video. Pick "midnight" or "neon" only when the whole story happens at night, in space, or inside a screen. Use "sunset", "ocean" or "forest" only if the user asks for that look.',
    "",
    brand ? brandBlock(brand, config) : "",
    reference ? referenceBlock(reference) : "",
    avoidTitles.length > 0
      ? `# ALREADY POSTED\nBuild something different from these videos — unless the user's idea explicitly asks for one of them, then make a fresh take on it.\n${avoidTitles.map((title) => `- ${title}`).join("\n")}`
      : "",
    "",
    "# OUTPUT",
    "Return ONLY the JSON object that matches the provided JSON Schema. No markdown, no commentary.",
  ]
    .filter((line, index, all) => line !== "" || all[index - 1] !== "")
    .join("\n");
}

export function brainstormPrompt(config: AppConfig, count: number, avoidTitles: string[]): string {
  const phrases = PHRASES[config.account.language];
  return [
    "# TASK",
    `Brainstorm ${count} distinct Instagram Reel ideas in the "${phrases.format}" format for this account: the viewer invents a familiar thing step by step, each step fixing the problem of the previous version with the real-world solution.`,
    "",
    accountBlock(config),
    `Content pillars (spread ideas across them): ${config.account.pillars.join("; ")}`,
    "",
    "# WHAT MAKES A GREAT IDEA",
    "- A thing or system everyone sees or uses (high familiarity) whose design hides at least 5 non-obvious, TRUE reasons — each one becomes a problem → fix chapter (high surprise).",
    `- It can start from a ridiculously simple version: ${phrases.hook}`,
    "- Physical and visual: it can be shown as a small 3D diorama in which a character builds things. Prefer objects, buildings, vehicles, infrastructure, tools, household systems, food and how things are made.",
    "- Every step must be well documented (verifiable). Avoid myths, medical/financial advice, politics, religion, SARA, tragedies.",
    `- \`title\`: ${phrases.ideaTitle}. \`hook\`: the full opening sentence. \`angle\`: the chain of 5–7 steps in a few words each (e.g. "lubang + keran → bau naik → pipa S → air kesedot → pipa ventilasi → …").`,
    `- Write in ${config.account.language === "en" ? "English" : "Bahasa Indonesia santai"}.`,
    "",
    avoidTitles.length > 0
      ? `# ALREADY POSTED (avoid these things and close variants)\n${avoidTitles.map((title) => `- ${title}`).join("\n")}`
      : "",
    "",
    "# OUTPUT",
    "Return ONLY the JSON object matching the provided JSON Schema.",
  ].join("\n");
}

export function brandAnglesPrompt(config: AppConfig, brand: BrandProfile, hint: string): string {
  const phrases = PHRASES[config.account.language];
  return [
    "# TASK",
    `Propose 5 different "${phrases.format}" Reel angles for a sponsored video. In each, the viewer builds a familiar thing from the brand's product world step by step (problem → fix), and the brand's product is the natural fix of ONE late chapter. Each angle must be interesting on its own.`,
    "",
    accountBlock(config),
    "",
    brandBlock(brand, config),
    hint ? `\n# EXTRA DIRECTION FROM THE USER\n${hint}` : "",
    "",
    `\`title\`: ${phrases.ideaTitle}. \`hook\`: the full opening sentence in the shape ${phrases.hook} \`payoff\`: the chain of 5–7 steps in a few words each. \`brandTieIn\`: which chapter's problem the brand solves and how.`,
    `Write in ${config.account.language === "en" ? "English" : "Bahasa Indonesia santai"}.`,
    "Return ONLY the JSON object matching the provided JSON Schema.",
  ].join("\n");
}

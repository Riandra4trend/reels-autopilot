import type { SceneTiming } from "../../shared/script-schema";

/**
 * Narasi dibacakan dalam SATU kali sintesis (intonasi menyambung seperti satu take), lalu dipotong per scene
 * di tengah jeda antar-scene. File ini berisi logika murni: tokenisasi, pemetaan timing, dan pemotongan.
 */

/** Satu kata narasi (dipisah spasi) beserta posisinya di teks lengkap. */
export type NarrationToken = { text: string; scene: number; charStart: number; charEnd: number };

/** Rentang karakter teks narasi yang diketahui waktu pengucapannya (dari provider TTS). */
export type TimedSpan = { charStart: number; charEnd: number; startMs: number; endMs: number };

export type TokenTime = { startMs: number; endMs: number };

type SceneVoice = NonNullable<SceneTiming["voice"]>;

const SCENE_BREAK = "\n\n";

/** Gabungkan teks tiap scene jadi satu naskah (dipisah paragraf) dan catat posisi setiap kata. */
export function buildNarration(sceneTexts: string[]): { text: string; tokens: NarrationToken[] } {
  const tokens: NarrationToken[] = [];
  let text = "";
  sceneTexts.forEach((sceneText, scene) => {
    if (scene > 0) text += SCENE_BREAK;
    const offset = text.length;
    for (const match of sceneText.matchAll(/\S+/g)) {
      tokens.push({ text: match[0], scene, charStart: offset + match.index, charEnd: offset + match.index + match[0].length });
    }
    text += sceneText;
  });
  return { text, tokens };
}

/** Waktu tiap token dari span provider: gabungan semua span yang menyentuh rentang karakter token. */
export function timesFromSpans(tokens: NarrationToken[], spans: TimedSpan[]): Array<TokenTime | null> {
  let cursor = 0;
  return tokens.map((token) => {
    while (cursor < spans.length && spans[cursor].charEnd <= token.charStart) cursor++;
    let time: TokenTime | null = null;
    for (let i = cursor; i < spans.length && spans[i].charStart < token.charEnd; i++) {
      time = time
        ? { startMs: Math.min(time.startMs, spans[i].startMs), endMs: Math.max(time.endMs, spans[i].endMs) }
        : { startMs: spans[i].startMs, endMs: spans[i].endMs };
    }
    return time;
  });
}

/**
 * Isi token tanpa timing (mis. tanda baca berdiri sendiri, kata yang tidak dikenali ASR) dengan membagi rata
 * selang waktu di antara tetangganya, lalu pastikan urutan waktu tidak mundur.
 */
export function fillMissingTimes(times: Array<TokenTime | null>, durationMs: number): TokenTime[] {
  const filled: TokenTime[] = [];
  let index = 0;
  while (index < times.length) {
    const known = times[index];
    if (known) {
      filled.push(known);
      index++;
      continue;
    }
    let next = index;
    while (next < times.length && !times[next]) next++;
    const from = filled.at(-1)?.endMs ?? 0;
    const to = times[next]?.startMs ?? durationMs;
    const slot = Math.max(0, to - from) / (next - index);
    for (let i = index; i < next; i++) {
      filled.push({ startMs: Math.round(from + slot * (i - index)), endMs: Math.round(from + slot * (i - index + 1)) });
    }
    index = next;
  }
  let floor = 0;
  return filled.map(({ startMs, endMs }) => {
    const start = Math.max(floor, startMs);
    const end = Math.max(start, endMs);
    floor = start;
    return { startMs: start, endMs: end };
  });
}

/**
 * Potong narasi per scene di tengah jeda antara kata terakhir scene dan kata pertama scene berikutnya.
 * Rentang yang dihasilkan bersambung tanpa celah, jadi bila diputar berurutan hasilnya identik dengan rekaman asli.
 */
export function segmentScenes(
  tokens: NarrationToken[],
  times: TokenTime[],
  sceneCount: number,
  src: string,
  durationMs: number,
): SceneVoice[] {
  const byScene: number[][] = Array.from({ length: sceneCount }, () => []);
  tokens.forEach((token, index) => byScene[token.scene].push(index));

  const cuts: number[] = [0];
  for (let scene = 0; scene < sceneCount - 1; scene++) {
    const lastOfScene = byScene[scene].at(-1);
    const firstOfNext = byScene.slice(scene + 1).find((indices) => indices.length > 0)?.[0];
    const previousCut = cuts[scene];
    if (lastOfScene === undefined || firstOfNext === undefined) {
      cuts.push(previousCut);
      continue;
    }
    const midpoint = Math.round((times[lastOfScene].endMs + times[firstOfNext].startMs) / 2);
    cuts.push(Math.max(previousCut, midpoint));
  }
  cuts.push(Math.max(cuts.at(-1) ?? 0, durationMs));

  return byScene.map((indices, scene) => {
    const startMs = cuts[scene];
    return {
      src,
      startMs,
      endMs: cuts[scene + 1],
      words: indices.map((index) => ({
        text: tokens[index].text,
        startMs: Math.max(0, times[index].startMs - startMs),
        endMs: Math.max(0, times[index].endMs - startMs),
      })),
    };
  });
}

import { Html5Audio, interpolate, Sequence, staticFile, useVideoConfig } from "remotion";
import type { SfxId } from "../../shared/constants";
import type { ReelProps } from "../../shared/script-schema";
import { clamp } from "../lib/anim";
import { reelBeats, sceneDurations, sceneStarts } from "../lib/timeline";

/** Gain per efek: hentakan (thud/crack) paling terasa, efek gerak tetap di bawah narasi. */
const SFX_GAIN: Record<SfxId, number> = {
  thud: 0.6,
  crack: 0.5,
  splash: 0.45,
  success: 0.45,
  ding: 0.35,
  click: 0.35,
  fail: 0.35,
  pop: 0.3,
  whoosh: 0.3,
  rise: 0.3,
  fall: 0.3,
};

/** Efek terpanjang (ding) 1,1 detik. */
const SFX_FRAMES = 36;

/**
 * Semua audio reel:
 * - narasi: satu file untuk seluruh video; tiap scene memutar rentang [startMs, endMs]-nya mulai frame pertama
 *   scene (voice lama tanpa `startMs` = file per scene, diputar dari 0);
 * - SFX dari naskah (`scene.sfx`), tepat di frame kata pemicunya, bila `sfx` aktif;
 * - musik loop (fade-in 0,5 detik, fade-out 1 detik terakhir).
 */
export const ReelAudio = (props: ReelProps) => {
  const { fps, durationInFrames: total } = useVideoConfig();
  const { timings, music, sfx } = props;
  const durations = sceneDurations(props);
  const starts = sceneStarts(timings);
  return (
    <>
      {durations.map((duration, i) => {
        const voice = timings[i].voice;
        if (!voice) return null;
        const trimBefore = (Math.max(0, voice.startMs ?? 0) / 1000) * fps;
        const trimAfter = (voice.endMs / 1000) * fps;
        return (
          <Sequence key={`voice-${i}`} from={starts[i]} durationInFrames={duration} name={`Voice ${i + 1}`} layout="none">
            <Html5Audio src={staticFile(voice.src)} trimBefore={trimBefore} trimAfter={trimAfter > trimBefore ? trimAfter : undefined} />
          </Sequence>
        );
      })}
      {music ? (
        <Html5Audio
          src={staticFile(music.src)}
          loop
          loopVolumeCurveBehavior="extend"
          volume={(f) =>
            music.volume *
            interpolate(f, [0, fps * 0.5], [0, 1], clamp) *
            interpolate(f, [total - fps, total - 1], [1, 0], clamp)
          }
        />
      ) : null}
      {sfx
        ? reelBeats(props).flatMap((beat) =>
            beat.sfx.map((cue, j) => (
              <Sequence
                key={`sfx-${beat.index}-${j}`}
                from={cue.frame}
                durationInFrames={SFX_FRAMES}
                name={`SFX ${cue.sound} (${beat.index + 1})`}
                layout="none"
              >
                <Html5Audio src={staticFile(`sfx/${cue.sound}.wav`)} volume={SFX_GAIN[cue.sound]} />
              </Sequence>
            )),
          )
        : null}
    </>
  );
};

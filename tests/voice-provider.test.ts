import { afterEach, describe, expect, it } from "vitest";
import type { AppConfig } from "../src/core/config";
import { resolveVoiceProvider } from "../src/pipeline/voice/provider";

const config = (provider: AppConfig["voice"]["provider"], voiceId: string | null) =>
  ({ voice: { provider, elevenlabs: { voiceId } } }) as unknown as AppConfig;

const KEYS = ["ELEVENLABS_API_KEY", "GEMINI_API_KEY"] as const;
const saved = Object.fromEntries(KEYS.map((key) => [key, process.env[key]]));

afterEach(() => {
  for (const key of KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

function withKeys(keys: Partial<Record<(typeof KEYS)[number], string>>) {
  for (const key of KEYS) {
    if (keys[key]) process.env[key] = keys[key];
    else delete process.env[key];
  }
}

describe("voice provider choice", () => {
  it("auto uses ElevenLabs only once a voice has been picked", () => {
    withKeys({ ELEVENLABS_API_KEY: "el", GEMINI_API_KEY: "gm" });
    expect(resolveVoiceProvider(config("auto", "voice123"))).toBe("elevenlabs");
    // Key saja belum cukup: voice bawaan lama ElevenLabs tidak tersedia untuk akun baru.
    expect(resolveVoiceProvider(config("auto", null))).toBe("gemini");
  });

  it("auto falls back to the free Edge voices without any key", () => {
    withKeys({});
    expect(resolveVoiceProvider(config("auto", "voice123"))).toBe("edge");
  });

  it("an explicit provider always wins over auto detection", () => {
    withKeys({ GEMINI_API_KEY: "gm" });
    expect(resolveVoiceProvider(config("edge", null))).toBe("edge");
    expect(resolveVoiceProvider(config("elevenlabs", null))).toBe("elevenlabs");
  });
});

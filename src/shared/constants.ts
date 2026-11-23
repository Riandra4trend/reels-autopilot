// Tanpa dependensi (aman di-import Remotion tanpa ikut mem-bundle zod).
export const REEL_COMPOSITION_ID = "Reel";
export const REEL_FPS = 30;
export const REEL_WIDTH = 1080;
export const REEL_HEIGHT = 1920;

/**
 * Efek suara yang bisa dipicu naskah pada kata tertentu (file: public/sfx/<id>.wav).
 * pop = sesuatu muncul · whoosh = gerak cepat · ding = istilah/insight · crack = patah/retak · thud = jatuh/roboh ·
 * splash = kecebur · click = memasang bagian · rise = naik/tumbuh · fall = turun/ambles · success = berhasil · fail = masalah.
 */
export const SFX_IDS = ["pop", "whoosh", "ding", "crack", "thud", "splash", "click", "rise", "fall", "success", "fail"] as const;
export type SfxId = (typeof SFX_IDS)[number];

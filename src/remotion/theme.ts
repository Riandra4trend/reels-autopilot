import type { BrandStyle, ReelProps, ThemeId } from "../shared/script-schema";

export type Palette = {
  light: boolean;
  bgTop: string;
  bgBottom: string;
  blobs: [string, string, string];
  text: string;
  textMuted: string;
  /** Latar kartu. */
  surface: string;
  border: string;
  accent: string;
  accent2: string;
  good: string;
  bad: string;
};

export type Theme = Palette & {
  /** Warna teks di atas blok `accent` (putih bila masih terbaca, selain itu hitam). */
  onAccent: string;
  /** `accent` yang disesuaikan agar terbaca sebagai warna teks di atas background. */
  accentText: string;
};

export const PALETTES: Record<ThemeId, Palette> = {
  midnight: {
    light: false,
    bgTop: "#0a0f2c",
    bgBottom: "#1b1048",
    blobs: ["#4f46e5", "#9333ea", "#0ea5e9"],
    text: "#ffffff",
    textMuted: "#b9c0e0",
    surface: "rgba(255,255,255,0.08)",
    border: "rgba(255,255,255,0.16)",
    accent: "#facc15",
    accent2: "#38bdf8",
    good: "#22c55e",
    bad: "#f43f5e",
  },
  sunset: {
    light: false,
    bgTop: "#2a0b2e",
    bgBottom: "#5a1526",
    blobs: ["#f97316", "#db2777", "#f59e0b"],
    text: "#ffffff",
    textMuted: "#f6cfc4",
    surface: "rgba(255,255,255,0.09)",
    border: "rgba(255,255,255,0.18)",
    accent: "#ffd166",
    accent2: "#ff7aa2",
    good: "#4ade80",
    bad: "#fb7185",
  },
  ocean: {
    light: false,
    bgTop: "#03172e",
    bgBottom: "#06445f",
    blobs: ["#0891b2", "#2563eb", "#14b8a6"],
    text: "#ffffff",
    textMuted: "#b3d9e6",
    surface: "rgba(255,255,255,0.08)",
    border: "rgba(255,255,255,0.16)",
    accent: "#2ee6c5",
    accent2: "#fbbf24",
    good: "#4ade80",
    bad: "#f87171",
  },
  forest: {
    light: false,
    bgTop: "#08190f",
    bgBottom: "#153a2a",
    blobs: ["#16a34a", "#65a30d", "#0d9488"],
    text: "#ffffff",
    textMuted: "#c2dccb",
    surface: "rgba(255,255,255,0.08)",
    border: "rgba(255,255,255,0.16)",
    accent: "#bef264",
    accent2: "#fbbf24",
    good: "#4ade80",
    bad: "#f87171",
  },
  paper: {
    light: true,
    bgTop: "#fbf7ee",
    bgBottom: "#efe5d3",
    blobs: ["#fcd34d", "#fda4af", "#93c5fd"],
    text: "#1c1917",
    textMuted: "#57534e",
    surface: "rgba(255,255,255,0.82)",
    border: "rgba(28,25,23,0.12)",
    accent: "#e8590c",
    accent2: "#2563eb",
    good: "#15803d",
    bad: "#dc2626",
  },
  neon: {
    light: false,
    bgTop: "#05010f",
    bgBottom: "#140428",
    blobs: ["#d946ef", "#22d3ee", "#7c3aed"],
    text: "#ffffff",
    textMuted: "#c4b5fd",
    surface: "rgba(255,255,255,0.07)",
    border: "rgba(255,255,255,0.18)",
    accent: "#22f0ff",
    accent2: "#ff3ddb",
    good: "#39ff88",
    bad: "#ff4d6d",
  },
};

type Rgb = [number, number, number];

export const parseColor = (color: string): Rgb | null => {
  const hex = color.trim().replace(/^#/, "");
  if (/^[0-9a-f]{3}$/i.test(hex)) {
    return [0, 1, 2].map((i) => parseInt(hex[i] + hex[i], 16)) as Rgb;
  }
  if (/^[0-9a-f]{6}([0-9a-f]{2})?$/i.test(hex)) {
    return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;
  }
  const m = color.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (m) return [Number(m[1]), Number(m[2]), Number(m[3])];
  return null;
};

const toHex = ([r, g, b]: Rgb) =>
  "#" + [r, g, b].map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0")).join("");

/** Warna dengan alpha; warna yang tidak bisa diparse dikembalikan apa adanya. */
export const alpha = (color: string, a: number): string => {
  const rgb = parseColor(color);
  if (!rgb) return color;
  return `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${a})`;
};

const luminance = ([r, g, b]: Rgb) => {
  const ch = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
};

const contrast = (a: Rgb, b: Rgb) => {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
};

const mix = (a: Rgb, b: Rgb, t: number): Rgb => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];

/** Teks di atas `color`: putih selama masih terbaca untuk teks besar-tebal (kontras ≥ 3), selain itu hitam. */
export const textOn = (color: string): string => {
  const rgb = parseColor(color);
  if (!rgb) return "#ffffff";
  return contrast(rgb, [255, 255, 255]) >= 3 ? "#ffffff" : "#111111";
};

/** Geser warna menuju hitam/putih sampai kontrasnya terhadap `bg` minimal `min`. */
const ensureContrast = (color: string, bg: string, min: number): string => {
  const c = parseColor(color);
  const b = parseColor(bg);
  if (!c || !b) return color;
  const target: Rgb = luminance(b) > 0.4 ? [0, 0, 0] : [255, 255, 255];
  for (let t = 0; t <= 1; t += 0.05) {
    const candidate = mix(c, target, t);
    if (contrast(candidate, b) >= min) return t === 0 ? color : toHex(candidate);
  }
  return toHex(target);
};

const midBg = (p: Palette) => {
  const a = parseColor(p.bgTop);
  const b = parseColor(p.bgBottom);
  return a && b ? toHex(mix(a, b, 0.5)) : p.bgBottom;
};

export const resolveTheme = (id: ThemeId, brand: BrandStyle | null): Theme => {
  const base = PALETTES[id] ?? PALETTES.midnight;
  const accent = brand?.primary ?? base.accent;
  const accent2 = brand?.primary ? (brand.secondary ?? base.accent2) : base.accent2;
  return {
    ...base,
    accent,
    accent2,
    onAccent: textOn(accent),
    accentText: ensureContrast(accent, midBg(base), 3),
  };
};

/** Palet untuk props render (tema naskah + override warna brand). */
export const getTheme = (props: Pick<ReelProps, "script" | "brand">): Theme => resolveTheme(props.script.theme, props.brand);

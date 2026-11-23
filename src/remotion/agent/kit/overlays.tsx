import { createContext, useContext, type CSSProperties, type ReactNode } from "react";
import { useCurrentFrame } from "remotion";
import { REEL_HEIGHT, REEL_WIDTH } from "../../../shared/constants";
import { FONT_STACK } from "../../fonts";
import { formatNumber, textWidthEm } from "../../lib/text";
import { textOn, type Theme } from "../../theme";
import { clamp01, EASE, ramp, type Vec3 } from "./core";
import { pop, shake } from "./motion";
import { NATURE } from "./palette";
import { StageContext } from "./stage-context";

/*
 * Overlay 2D yang menempel ke titik 3D (Vec3, diproyeksikan kamera Stage3D) atau ke posisi layar ({ x, y }).
 * Semuanya muncul di frame `from`, hilang di `to`, otomatis menjauhi band header & caption, dan otomatis hilang
 * sebelum kartu follow.
 */

/** Zona layar 1080×1920 (piksel). */
export const ZONES = {
  /** Header (kicker + judul) menempati y < 400. */
  headerBottom: 400,
  /** Caption kata-per-kata menempati y 1230–1480. */
  captionTop: 1230,
  captionBottom: 1480,
  /** UI Instagram (nama akun, caption, tombol) di bawah y ini. */
  igTop: 1500,
  /** Margin kiri/kanan aman. */
  marginX: 44,
} as const;

type KitEnvironment = { palette: Theme | null; followCardFrom: number };

const KitContext = createContext<KitEnvironment>({ palette: null, followCardFrom: Infinity });

/** Dipasang AgentRoot: memberi overlay warna tema dan batas waktu kartu follow. */
export const KitProvider = ({ palette, followCardFrom, children }: { palette: Theme; followCardFrom: number; children: ReactNode }) => (
  <KitContext.Provider value={{ palette, followCardFrom }}>{children}</KitContext.Provider>
);

/** Titik 3D dunia atau posisi layar. */
export type Anchor = Vec3 | { x: number; y: number };

type Timing = {
  /** Frame muncul. */
  from: number;
  /** Frame mulai hilang (default: sampai kartu follow / akhir video). */
  to?: number;
};

const EXIT_FRAMES = 6;
const FOLLOW_CLEARANCE = 4;

/** Posisi layar anchor + progres muncul/hilang untuk frame ini; `null` = jangan digambar. */
const useOverlay = (at: Anchor, { from, to }: Timing) => {
  const frame = useCurrentFrame();
  const stage = useContext(StageContext);
  const { palette, followCardFrom } = useContext(KitContext);
  const end = Math.min(to ?? Infinity, followCardFrom - FOLLOW_CLEARANCE);
  if (frame < from || frame >= end + EXIT_FRAMES) return null;
  // Kamera memotong saat overlay sedang memudar → langsung hilang (posisinya di shot baru sudah tidak relevan).
  if (stage?.cuts.some((cut) => cut >= end && cut <= frame)) return null;
  let point: { x: number; y: number };
  if ("x" in at) point = at;
  else {
    if (!stage) throw new Error("Anchor 3D hanya bisa dipakai di dalam prop `overlay` milik <Stage3D>.");
    const projected = stage.project(at);
    if (projected.depth <= 0) return null;
    point = projected;
  }
  const out = ramp(frame, end, end + EXIT_FRAMES, EASE.in);
  return { frame, point, palette, enter: pop(frame, from), out, opacity: clamp01((frame - from + 1) / 3) * (1 - out) };
};

/** Geser pusat kotak (lebar w, tinggi h) agar seluruhnya berada di area aman: di bawah header, di atas caption. */
const keepInside = (x: number, y: number, w: number, h: number) => ({
  x: Math.min(REEL_WIDTH - ZONES.marginX - w / 2, Math.max(ZONES.marginX + w / 2, x)),
  y: Math.min(ZONES.captionTop - 12 - h / 2, Math.max(ZONES.headerBottom + 12 + h / 2, y)),
});

const LAYER: CSSProperties = { position: "absolute", left: 0, top: 0, width: REEL_WIDTH, height: REEL_HEIGHT, overflow: "visible", pointerEvents: "none" };

const TEXT = { fontFamily: FONT_STACK, fontWeight: 800 } as const;

/* ---------- Callout ---------- */

type CalloutProps = Timing & {
  at: Anchor;
  /** Ditampilkan HURUF BESAR. */
  text: string;
  /** Geser label dari titik anchor (piksel). Default kanan-atas. */
  dx?: number;
  dy?: number;
  fontSize?: number;
};

/**
 * Label kecil huruf kapital + garis penunjuk tipis + titik anchor ("BAMBU", "TANAH KERAS").
 * `<Callout at={[0, 0.2, 1]} text="lapis pondasi" from={f} dx={140} dy={-120} />`
 */
export const Callout = ({ at, text, from, to, dx = 110, dy = -120, fontSize = 30 }: CalloutProps) => {
  const overlay = useOverlay(at, { from, to });
  if (!overlay) return null;
  const { frame, point, opacity } = overlay;
  const label = text.toLocaleUpperCase();
  const width = textWidthEm(label) * fontSize * 1.14 + 16;
  const height = fontSize * 1.3;
  const box = keepInside(point.x + dx, point.y + dy, width, height);
  // Garis berakhir di tepi kotak label yang paling dekat ke anchor.
  const endX = Math.min(box.x + width / 2 - 8, Math.max(box.x - width / 2 + 8, point.x));
  const endY = point.y < box.y ? box.y - height / 2 - 2 : box.y + height / 2 + 2;
  const draw = ramp(frame, from + 1, from + 7, EASE.out);
  const tipX = point.x + (endX - point.x) * draw;
  const tipY = point.y + (endY - point.y) * draw;
  const labelIn = pop(frame, from + 5, 0.6);
  const dot = pop(frame, from);
  return (
    <svg style={{ ...LAYER, opacity }} viewBox={`0 0 ${REEL_WIDTH} ${REEL_HEIGHT}`}>
      <line x1={point.x} y1={point.y} x2={tipX} y2={tipY} stroke="#ffffff" strokeOpacity={0.75} strokeWidth={6} strokeLinecap="round" />
      <line x1={point.x} y1={point.y} x2={tipX} y2={tipY} stroke={NATURE.ink} strokeWidth={2.5} strokeLinecap="round" />
      <circle cx={point.x} cy={point.y} r={7 * dot} fill="#ffffff" stroke={NATURE.ink} strokeWidth={2.5} />
      <text
        x={box.x}
        y={box.y}
        textAnchor="middle"
        dominantBaseline="central"
        fontSize={fontSize}
        letterSpacing={fontSize * 0.12}
        fill={NATURE.ink}
        stroke="#ffffff"
        strokeWidth={fontSize * 0.3}
        strokeLinejoin="round"
        paintOrder="stroke"
        opacity={clamp01(labelIn * 2)}
        transform={`translate(0 ${(1 - labelIn) * 14})`}
        style={TEXT}
      >
        {label}
      </text>
    </svg>
  );
};

/* ---------- Chip ---------- */

export type ChipKind = "ok" | "bad" | "warn" | "info";

const CHIP_ICON: Record<ChipKind, ReactNode> = {
  ok: <path d="M5 13l5 5L20 7" fill="none" stroke="currentColor" strokeWidth={3.6} strokeLinecap="round" strokeLinejoin="round" />,
  bad: <path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" strokeWidth={3.6} strokeLinecap="round" />,
  warn: (
    <>
      <path d="M12 3L22.5 21h-21z" fill="none" stroke="currentColor" strokeWidth={2.8} strokeLinejoin="round" />
      <path d="M12 10v5M12 18.2v.1" fill="none" stroke="currentColor" strokeWidth={2.8} strokeLinecap="round" />
    </>
  ),
  info: <path d="M4 12h14M13 6l6 6-6 6" fill="none" stroke="currentColor" strokeWidth={3.4} strokeLinecap="round" strokeLinejoin="round" />,
};

type ChipProps = Timing & {
  at: Anchor;
  text: string;
  /** ok ✓ hijau · bad ✗ merah · warn ⚠ kuning · info → warna aksen. */
  kind?: ChipKind;
  dx?: number;
  dy?: number;
  fontSize?: number;
};

/**
 * Pil status: "✓ udah bisa jalan", "⚠ pilar ambles", "✗ roboh". Ikon digambar sendiri — tulis teksnya saja.
 * `<Chip at={[0, 1.2, 0]} kind="bad" text="selip" from={f} to={g} dy={-90} />`
 */
export const Chip = ({ at, text, kind = "info", from, to, dx = 0, dy = -80, fontSize = 32 }: ChipProps) => {
  const overlay = useOverlay(at, { from, to });
  if (!overlay) return null;
  const { frame, point, palette, enter, out, opacity } = overlay;
  const background = { ok: palette?.good ?? NATURE.ok, bad: palette?.bad ?? NATURE.load, warn: NATURE.warn, info: palette?.accent2 ?? NATURE.fix }[kind];
  const width = textWidthEm(text) * fontSize * 1.04 + fontSize * 1.15 + 64;
  const height = fontSize * 1.9;
  const box = keepInside(point.x + dx, point.y + dy, width, height);
  const nudge = kind === "bad" || kind === "warn" ? shake(frame, from, 7, 12) : 0;
  return (
    <div style={{ ...LAYER, opacity }}>
      <div
        style={{
          position: "absolute",
          left: box.x + nudge,
          top: box.y,
          transform: `translate(-50%, -50%) scale(${enter * (1 - out * 0.25)})`,
          display: "flex",
          alignItems: "center",
          gap: fontSize * 0.3,
          height,
          padding: `0 ${fontSize * 0.75}px 0 ${fontSize * 0.6}px`,
          boxSizing: "border-box",
          borderRadius: 999,
          background,
          color: textOn(background),
          border: "4px solid #ffffff",
          boxShadow: "0 8px 22px rgba(30,20,10,0.28)",
          fontSize,
          lineHeight: 1,
          whiteSpace: "nowrap",
          ...TEXT,
        }}
      >
        <svg width={fontSize * 0.85} height={fontSize * 0.85} viewBox="0 0 24 24">
          {CHIP_ICON[kind]}
        </svg>
        {text}
      </div>
    </div>
  );
};

/* ---------- Burst ---------- */

type BurstProps = Timing & {
  at: Anchor;
  /** Kata komik pendek: "KREK!", "BRUKK!", "SELAMAT!". */
  text: string;
  /** Warna isi (default aksen tema). */
  color?: string;
  fontSize?: number;
  /** Kemiringan (derajat). */
  tilt?: number;
  dx?: number;
  dy?: number;
};

/**
 * Kata komik besar dengan outline tebal: muncul meletup, bergetar, lalu mengambang.
 * `<Burst at={[0, 1.5, 2]} text="KREK!" from={sfxFrame(beats, 1, "crack")} to={f + 40} />`
 */
export const Burst = ({ at, text, from, to, color, fontSize = 124, tilt = -8, dx = 0, dy = 0 }: BurstProps) => {
  const overlay = useOverlay(at, { from, to });
  if (!overlay) return null;
  const { frame, point, palette, out, opacity } = overlay;
  const fill = color ?? palette?.accent ?? "#e8590c";
  // Lebar alami (em → px, plus ruang outline); kata yang kepanjangan dikecilkan agar muat di layar.
  const natural = textWidthEm(text) * fontSize * 1.12 + fontSize * 0.5;
  const width = Math.min(REEL_WIDTH - ZONES.marginX * 2, natural);
  const size = (fontSize * width) / natural;
  const box = keepInside(point.x + dx, point.y + dy, width, size * 1.45);
  const scale = pop(frame, from, 1) * (1 + out * 0.35);
  const x = box.x + shake(frame, from, 16, 14, 0);
  const y = box.y + shake(frame, from, 12, 14, 1) + Math.sin((frame - from) / 9) * 4;
  const rotate = tilt + shake(frame, from, 5, 16, 2) + Math.sin((frame - from) / 13) * 1.2;
  const common = { x: 0, y: 0, textAnchor: "middle", dominantBaseline: "central", fontSize: size, strokeLinejoin: "round", style: { ...TEXT, letterSpacing: "0.01em" } } as const;
  return (
    <svg style={{ ...LAYER, opacity }} viewBox={`0 0 ${REEL_WIDTH} ${REEL_HEIGHT}`}>
      <g transform={`translate(${x} ${y}) rotate(${rotate}) skewX(-9) scale(${scale})`}>
        <text {...common} dx={size * 0.045} dy={size * 0.07} fill={NATURE.ink} stroke={NATURE.ink} strokeWidth={size * 0.2}>
          {text}
        </text>
        <text {...common} fill="#ffffff" stroke="#ffffff" strokeWidth={size * 0.3}>
          {text}
        </text>
        <text {...common} fill={fill} stroke={NATURE.ink} strokeWidth={size * 0.13} paintOrder="stroke">
          {text}
        </text>
      </g>
    </svg>
  );
};

/* ---------- StatCard ---------- */

type StatCardProps = Timing & {
  at: Anchor;
  /** Keterangan kecil di atas angka ("BURJ KHALIFA"). */
  label: string;
  /** Teks apa adanya ("828 m"), atau angka yang dihitung naik dari 0 lalu diberi `unit`. */
  value: string | number;
  unit?: string;
  dx?: number;
  dy?: number;
  locale?: string;
};

/**
 * Kartu angka: keterangan kecil + angka besar. `<StatCard at={{ x: 760, y: 620 }} label="Burj Khalifa" value={828} unit="m" from={f} />`
 */
export const StatCard = ({ at, label, value, unit, from, to, dx = 0, dy = 0, locale = "id-ID" }: StatCardProps) => {
  const overlay = useOverlay(at, { from, to });
  if (!overlay) return null;
  const { frame, point, palette, enter, out, opacity } = overlay;
  const shownValue = typeof value === "number" ? formatNumber(value * ramp(frame, from + 2, from + 22, EASE.out), locale, Number.isInteger(value) ? 0 : 1) : value;
  const finalValue = typeof value === "number" ? formatNumber(value, locale, Number.isInteger(value) ? 0 : 1) : value;
  const caption = label.toLocaleUpperCase();
  const width = Math.max(textWidthEm(caption) * 26 * 1.16, textWidthEm(finalValue) * 84 + (unit ? textWidthEm(unit) * 44 + 12 : 0)) + 64;
  const height = 176;
  const box = keepInside(point.x + dx, point.y + dy, width, height);
  return (
    <div style={{ ...LAYER, opacity }}>
      <div
        style={{
          position: "absolute",
          left: box.x,
          top: box.y,
          width,
          height,
          boxSizing: "border-box",
          transform: `translate(-50%, -50%) scale(${enter * (1 - out * 0.2)}) rotate(${(1 - enter) * -6}deg)`,
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          padding: "0 32px",
          borderRadius: 30,
          background: "rgba(255,255,255,0.94)",
          border: "3px solid rgba(28,25,23,0.1)",
          boxShadow: "0 14px 36px rgba(30,20,10,0.24)",
          whiteSpace: "nowrap",
          ...TEXT,
        }}
      >
        <div style={{ fontSize: 26, letterSpacing: "0.12em", color: "#6b635c", lineHeight: 1.2 }}>{caption}</div>
        <div style={{ display: "flex", alignItems: "baseline", gap: 12, color: NATURE.ink, lineHeight: 1.1 }}>
          <span style={{ fontSize: 84, fontVariantNumeric: "tabular-nums", letterSpacing: "-0.02em" }}>{shownValue}</span>
          {unit ? <span style={{ fontSize: 44, color: palette?.accentText ?? "#c2410c" }}>{unit}</span> : null}
        </div>
      </div>
    </div>
  );
};

/* ---------- Arrow ---------- */

type ArrowProps = Timing & {
  /** Pangkal → ujung (kepala panah di `to`-nya). */
  start: Anchor;
  end: Anchor;
  /** "load" merah = beban/masalah; "fix" biru = solusi/aliran. */
  kind?: "load" | "fix";
  color?: string;
  /** Lengkung: + melengkung ke kiri arah panah, − ke kanan (fraksi panjang). */
  bend?: number;
  width?: number;
  /** Lama menggambar (frame). */
  growFrames?: number;
};

/**
 * Panah 2D yang digambar dari pangkal ke ujung. `<Arrow start={[0, 0.3, 2]} end={[1.8, 0.05, 2]} kind="fix" bend={-0.2} from={f} />`
 */
export const Arrow = ({ start, end, kind = "load", color, bend = 0, width = 14, growFrames = 9, from, to }: ArrowProps) => {
  const head = useOverlay(end, { from, to });
  const tail = useOverlay(start, { from, to });
  if (!head || !tail) return null;
  const { frame, opacity } = head;
  const clampPoint = (p: { x: number; y: number }) => keepInside(p.x, p.y, width * 2, width * 2);
  const a = clampPoint(tail.point);
  const b = clampPoint(head.point);
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  if (length < 4) return null;
  const stroke = color ?? (kind === "load" ? NATURE.load : NATURE.fix);
  const grow = ramp(frame, from, from + growFrames, EASE.out);
  // Kurva kuadratik; kontrol digeser tegak lurus garis sebesar `bend`.
  const cx = (a.x + b.x) / 2 + ((b.y - a.y) / length) * bend * length;
  const cy = (a.y + b.y) / 2 - ((b.x - a.x) / length) * bend * length;
  const at = (t: number) => ({
    x: (1 - t) ** 2 * a.x + 2 * (1 - t) * t * cx + t ** 2 * b.x,
    y: (1 - t) ** 2 * a.y + 2 * (1 - t) * t * cy + t ** 2 * b.y,
  });
  const headLength = Math.min(width * 2.6, length * 0.45);
  const tipT = Math.max(0.02, grow);
  const tip = at(tipT);
  const before = at(Math.max(0, tipT - 0.04));
  const angle = (Math.atan2(tip.y - before.y, tip.x - before.x) * 180) / Math.PI;
  const steps = 18;
  const shaftEnd = Math.max(0, tipT - (headLength * 0.7) / length);
  const points = Array.from({ length: steps + 1 }, (_, i) => at((i / steps) * shaftEnd));
  const path = points.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(" ");
  const headPath = `M0 0L${-headLength} ${headLength * 0.62}L${-headLength} ${-headLength * 0.62}Z`;
  return (
    <svg style={{ ...LAYER, opacity }} viewBox={`0 0 ${REEL_WIDTH} ${REEL_HEIGHT}`}>
      <path d={path} fill="none" stroke="#ffffff" strokeWidth={width + 8} strokeLinecap="round" strokeLinejoin="round" />
      <path d={headPath} transform={`translate(${tip.x} ${tip.y}) rotate(${angle})`} fill="#ffffff" stroke="#ffffff" strokeWidth={8} strokeLinejoin="round" />
      <path d={path} fill="none" stroke={stroke} strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
      <path d={headPath} transform={`translate(${tip.x} ${tip.y}) rotate(${angle})`} fill={stroke} />
    </svg>
  );
};

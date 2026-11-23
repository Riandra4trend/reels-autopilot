import { splitTerm } from "../lib/text";
import type { Theme } from "../theme";

type TermTitleProps = {
  title: string;
  /** Istilah kunci; kosong = judul polos. */
  term: string;
  /** Ukuran font judul (px); dimensi kotak mengikuti ukuran ini. */
  fontSize: number;
  theme: Theme;
  /** Progres pop kotak istilah: 0 = belum tampil, 1 = diam (boleh overshoot). */
  chipIn?: number;
};

/**
 * Isi inline judul babak dengan istilah kunci di kotak aksen (di tempat bila ada di judul, kalau tidak ditempel
 * setelahnya). Tipografi & perataan diatur elemen pembungkus.
 */
export const TermTitle = ({ title, term, fontSize, theme, chipIn = 1 }: TermTitleProps) => {
  const parts = splitTerm(title, term);
  return (
    <>
      {parts.before}
      {parts.term ? (
        <span
          style={{
            display: "inline-block",
            padding: `${Math.round(fontSize * 0.04)}px ${Math.round(fontSize * 0.28)}px`,
            margin: "0 2px",
            borderRadius: Math.round(fontSize * 0.24),
            border: `${Math.max(3, Math.round(fontSize * 0.055))}px solid rgba(255,255,255,0.92)`,
            background: theme.accent,
            color: theme.onAccent,
            boxShadow: "0 4px 14px rgba(0,0,0,0.2)",
            textShadow: "none",
            lineHeight: 1.08,
            whiteSpace: "nowrap",
            opacity: Math.min(1, Math.max(0, chipIn * 3)),
            transform: `scale(${0.5 + 0.5 * chipIn}) rotate(${(1 - chipIn) * -6}deg)`,
          }}
        >
          {parts.term}
        </span>
      ) : null}
      {parts.after}
    </>
  );
};

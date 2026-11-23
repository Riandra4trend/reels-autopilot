import type { ThreeElements } from "@react-three/fiber";

/**
 * Palet alam siang hangat yang dipakai semua video supaya terlihat satu keluarga. Pakai nama ini, bukan hex acak;
 * warna khusus topik (cat, logo, kain) boleh ditambah seperlunya.
 */
export const NATURE = {
  skyTop: "#f7f3e8",
  sky: "#efe9da",
  haze: "#ece5d4",
  cloud: "#ffffff",
  stormSky: "#c3c7c6",

  grass: "#9cc05c",
  grassDark: "#7fa848",
  grassLight: "#b7d470",
  leaf: "#79ab4c",
  leafDark: "#568f43",
  trunk: "#8f6240",

  path: "#cfa474",
  topsoil: "#5e4030",
  soil: "#bb8a58",
  subsoil: "#9c6f47",
  clay: "#86583b",
  bedrock: "#8d877f",
  mud: "#6f4c36",
  sand: "#e4c891",

  water: "#72b6c6",
  waterDeep: "#4a93a8",
  foam: "#f4fbfb",

  wood: "#b98150",
  woodDark: "#80573a",
  bamboo: "#dcc271",
  stone: "#a8a195",
  gravel: "#b9b0a1",
  rock: "#9d968c",
  concrete: "#d3cdc1",
  concreteDark: "#aaa498",
  steel: "#8f9aa6",
  asphalt: "#44464d",
  asphaltFresh: "#2c2d33",
  roadLine: "#f7f1df",

  wall: "#f6ead6",
  roof: "#cf5f44",
  door: "#8a5a3a",
  glass: "#a8d5e2",

  /** Merah = beban/masalah. */
  load: "#e5484d",
  /** Biru = solusi/aliran. */
  fix: "#2f7df6",
  warn: "#f59f00",
  ok: "#2f9e44",
  ink: "#1f1b1a",
} as const;

/** Material clay matte (roughness tinggi, flat shading → low-poly). `<mesh><boxGeometry /><Clay color={NATURE.wood} /></mesh>` */
export const Clay = ({ color, smooth = false, ...rest }: { color: string; smooth?: boolean } & ThreeElements["meshStandardMaterial"]) => (
  <meshStandardMaterial color={color} roughness={0.92} metalness={0} flatShading={!smooth} {...rest} />
);

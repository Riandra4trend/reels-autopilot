import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { readJsonFile, slugify, writeJsonFile } from "../core/files";
import { paths } from "../core/paths";

const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Format warna harus #RRGGBB");

export const BrandProfileSchema = z.object({
  name: z.string().min(1),
  /** Username IG brand, mis. "@rucika_official" (dipakai di caption & collaborator). */
  instagram: z.string().optional(),
  /** Brief bebas: kategori, produk, keunggulan, target audiens, CTA, hal yang boleh/tidak boleh. */
  brief: z.string().min(1),
  colors: z.object({ primary: hexColor.optional(), secondary: hexColor.optional() }).optional(),
  /** Path logo (png/jpg/svg/webp), relatif ke folder proyek atau absolut. */
  logo: z.string().optional(),
  /** Teks disclosure, mis. "Kolaborasi berbayar dengan @rucika_official". */
  disclosure: z.string().optional(),
});
export type BrandProfile = z.infer<typeof BrandProfileSchema>;

export function brandFile(slug: string): string {
  return path.join(paths.brands, `${slug}.json`);
}

export function listBrands(): Array<{ slug: string; profile: BrandProfile }> {
  if (!fs.existsSync(paths.brands)) return [];
  return fs
    .readdirSync(paths.brands)
    .filter((file) => file.endsWith(".json"))
    .map((file) => {
      const slug = file.slice(0, -".json".length);
      return { slug, profile: loadBrand(slug) };
    });
}

export function loadBrand(slugOrName: string): BrandProfile {
  const file = brandFile(slugify(slugOrName));
  if (!fs.existsSync(file)) {
    throw new Error(`Brand "${slugOrName}" tidak ditemukan di folder brands/. Buat dulu: npm run brand -- add`);
  }
  const parsed = BrandProfileSchema.safeParse(readJsonFile<unknown>(file, {}));
  if (!parsed.success) throw new Error(`${file} tidak valid:\n${z.prettifyError(parsed.error)}`);
  return parsed.data;
}

export function saveBrand(profile: BrandProfile): string {
  const slug = slugify(profile.name);
  writeJsonFile(brandFile(slug), BrandProfileSchema.parse(profile));
  return slug;
}

export function resolveBrandLogo(profile: BrandProfile): string | null {
  if (!profile.logo) return null;
  const file = path.isAbsolute(profile.logo) ? profile.logo : path.join(paths.root, profile.logo);
  return fs.existsSync(file) ? file : null;
}

export function brandDisclosure(profile: BrandProfile, language: "id" | "en"): string {
  if (profile.disclosure) return profile.disclosure;
  const who = profile.instagram ?? profile.name;
  return language === "id" ? `Kolaborasi berbayar dengan ${who}` : `Paid partnership with ${who}`;
}

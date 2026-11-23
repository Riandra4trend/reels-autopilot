import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { paths } from "../core/paths";

const InstagramAuthSchema = z.object({
  igUserId: z.string().min(1),
  igUsername: z.string(),
  pageId: z.string(),
  pageName: z.string(),
  pageAccessToken: z.string().min(1),
  userAccessToken: z.string(),
  /** ISO date; null = tidak diketahui / tidak kedaluwarsa. */
  userTokenExpiresAt: z.string().nullable(),
  savedAt: z.string(),
  graphVersion: z.string(),
});

export type InstagramAuth = z.infer<typeof InstagramAuthSchema>;

/** REELS_INSTAGRAM_AUTH_FILE hanya untuk test; default data/instagram.json. */
export function authFilePath(): string {
  return process.env.REELS_INSTAGRAM_AUTH_FILE?.trim() || paths.instagramAuth;
}

/** null kalau file belum ada; throw kalau file ada tapi rusak. */
export function readAuth(): InstagramAuth | null {
  const file = authFilePath();
  if (!fs.existsSync(file)) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (err) {
    throw new Error(`${file} bukan JSON valid (${(err as Error).message}). Jalankan \`npm run ig:setup\` lagi.`);
  }
  const parsed = InstagramAuthSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(`${file} tidak lengkap/tidak valid. Jalankan \`npm run ig:setup\` lagi.\n${z.prettifyError(parsed.error)}`);
  }
  return parsed.data;
}

export function requireAuth(): InstagramAuth {
  const auth = readAuth();
  if (!auth) throw new Error("Instagram belum disetup. Jalankan `npm run ig:setup` dulu.");
  return auth;
}

export function writeAuth(auth: InstagramAuth): string {
  const file = authFilePath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(InstagramAuthSchema.parse(auth), null, 2)}\n`, "utf8");
  return file;
}

export function isInstagramConfigured(): boolean {
  try {
    return readAuth() !== null;
  } catch {
    return false;
  }
}

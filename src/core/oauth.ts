import crypto from "node:crypto";

/** Awal alur OAuth: buka `url` di browser; simpan `state` + `verifier` sampai callback datang. */
export type OAuthRequest = { url: string; state: string; verifier: string };

/** PKCE code_verifier: 64 karakter acak dari karakter unreserved RFC 7636 (A-Z a-z 0-9 - _). */
export const createVerifier = (): string => crypto.randomBytes(48).toString("base64url");

/** Token anti-CSRF untuk parameter `state`. */
export const createState = (): string => crypto.randomBytes(24).toString("base64url");

/** code_challenge standar RFC 7636 (dipakai Google): BASE64URL(SHA256(verifier)). */
export const challengeBase64Url = (verifier: string): string =>
  crypto.createHash("sha256").update(verifier).digest("base64url");

/** code_challenge TikTok Login Kit for Desktop: HEX(SHA256(verifier)), beda dari standar RFC 7636. */
export const challengeHex = (verifier: string): string => crypto.createHash("sha256").update(verifier).digest("hex");

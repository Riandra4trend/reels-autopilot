import { readAuth } from "./auth";
import { graphEnv } from "./graph";
import { getPublishingQuota } from "./publish";
import { debugToken, fetchIgUsername } from "./setup";

export type InstagramStatus = {
  configured: boolean;
  ok: boolean;
  username: string | null;
  igUserId: string | null;
  quotaUsage: number | null;
  quotaTotal: number | null;
  problems: string[];
};

/** Tidak pernah throw; semua masalah dikumpulkan ke `problems`. */
export async function checkInstagram(): Promise<InstagramStatus> {
  const status: InstagramStatus = {
    configured: false,
    ok: false,
    username: null,
    igUserId: null,
    quotaUsage: null,
    quotaTotal: null,
    problems: [],
  };
  const problem = (err: unknown) => status.problems.push(err instanceof Error ? err.message : String(err));

  let auth;
  try {
    auth = readAuth();
  } catch (err) {
    problem(err);
    return status;
  }
  if (!auth) {
    status.problems.push("Instagram belum disetup. Jalankan `npm run ig:setup`.");
    return status;
  }
  status.configured = true;
  status.igUserId = auth.igUserId;
  status.username = auth.igUsername;

  try {
    status.username = await fetchIgUsername(auth.igUserId, auth.pageAccessToken);
  } catch (err) {
    problem(err);
  }

  try {
    const quota = await getPublishingQuota(auth);
    if (quota) {
      status.quotaUsage = quota.usage;
      status.quotaTotal = quota.total;
      if (quota.usage >= quota.total) {
        status.problems.push(`Kuota posting 24 jam habis (${quota.usage}/${quota.total}).`);
      }
    }
  } catch (err) {
    problem(err);
  }

  const env = graphEnv();
  if (env.appId && env.appSecret) {
    try {
      const info = await debugToken(auth.pageAccessToken, env.appId, env.appSecret);
      if (!info.isValid) {
        status.problems.push("Token Page tidak valid lagi. Jalankan `npm run ig:setup` lagi.");
      } else if (info.missingScopes.includes("instagram_content_publish")) {
        status.problems.push("Token tidak punya izin instagram_content_publish. Jalankan `npm run ig:setup` dengan izin lengkap.");
      }
      const expiresAt = info.expiresAt ? Date.parse(info.expiresAt) : null;
      if (expiresAt !== null && expiresAt < Date.now() + 7 * 24 * 3600 * 1000) {
        const when = new Date(expiresAt).toLocaleString("id-ID");
        status.problems.push(
          `${expiresAt < Date.now() ? "Token sudah kedaluwarsa" : "Token akan kedaluwarsa"} (${when}). Jalankan \`npm run ig:setup\` lagi.`,
        );
      }
    } catch (err) {
      problem(err);
    }
  }

  // Error token yang sama bisa muncul dari beberapa request; tampilkan sekali saja.
  status.problems = [...new Set(status.problems)];
  status.ok = status.problems.length === 0;
  return status;
}

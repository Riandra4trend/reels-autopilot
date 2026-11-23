import { input, password, select } from "@inquirer/prompts";
import { log } from "../core/log";
import { paths } from "../core/paths";
import { type InstagramAuth, writeAuth } from "./auth";
import { REQUIRED_SCOPES, graphEnv, graphRequest, maskToken } from "./graph";
import { getPublishingQuota } from "./publish";

export type LongLivedToken = { accessToken: string; expiresAt: string | null };

export async function exchangeForLongLivedToken(
  appId: string,
  appSecret: string,
  shortLivedToken: string,
): Promise<LongLivedToken> {
  const res = await graphRequest<{ access_token?: string; expires_in?: number }>({
    path: "/oauth/access_token",
    params: {
      grant_type: "fb_exchange_token",
      client_id: appId,
      client_secret: appSecret,
      fb_exchange_token: shortLivedToken,
    },
  });
  if (!res.access_token) throw new Error("Meta tidak mengembalikan long-lived token.");
  return {
    accessToken: res.access_token,
    expiresAt: res.expires_in ? new Date(Date.now() + res.expires_in * 1000).toISOString() : null,
  };
}

export type TokenDebugInfo = {
  isValid: boolean;
  /** null = tidak kedaluwarsa (atau tidak diketahui). */
  expiresAt: string | null;
  scopes: string[];
  missingScopes: string[];
  appId: string | null;
  type: string | null;
};

export async function debugToken(token: string, appId: string, appSecret: string): Promise<TokenDebugInfo> {
  const res = await graphRequest<{
    data?: { is_valid?: boolean; expires_at?: number; scopes?: string[]; app_id?: string; type?: string };
  }>({
    path: "/debug_token",
    params: { input_token: token, access_token: `${appId}|${appSecret}` },
  });
  const data = res.data ?? {};
  const scopes = data.scopes ?? [];
  return {
    isValid: data.is_valid === true,
    expiresAt: data.expires_at ? new Date(data.expires_at * 1000).toISOString() : null,
    scopes,
    missingScopes: REQUIRED_SCOPES.filter((scope) => !scopes.includes(scope)),
    appId: data.app_id ?? null,
    type: data.type ?? null,
  };
}

export type PageWithInstagram = {
  pageId: string;
  pageName: string;
  pageAccessToken: string;
  igUserId: string | null;
  igUsername: string | null;
};

type AccountsPage = {
  data?: {
    id: string;
    name?: string;
    access_token?: string;
    instagram_business_account?: { id: string; username?: string };
  }[];
  paging?: { next?: string };
};

/** Semua Page milik user (paginasi diikuti), termasuk yang belum terhubung ke IG. */
export async function listPages(userAccessToken: string): Promise<PageWithInstagram[]> {
  const pages: PageWithInstagram[] = [];
  let next: string | undefined = "/me/accounts";
  let first = true;
  while (next) {
    const res: AccountsPage = await graphRequest<AccountsPage>({
      path: next,
      params: first ? { fields: "id,name,access_token,instagram_business_account{id,username}", limit: 100 } : undefined,
      token: userAccessToken,
    });
    first = false;
    for (const page of res.data ?? []) {
      if (!page.access_token) continue;
      pages.push({
        pageId: page.id,
        pageName: page.name ?? page.id,
        pageAccessToken: page.access_token,
        igUserId: page.instagram_business_account?.id ?? null,
        igUsername: page.instagram_business_account?.username ?? null,
      });
    }
    next = res.paging?.next;
  }
  return pages;
}

export async function fetchIgUsername(igUserId: string, pageAccessToken: string): Promise<string> {
  const res = await graphRequest<{ username?: string }>({
    path: `/${igUserId}`,
    params: { fields: "username" },
    token: pageAccessToken,
  });
  if (!res.username) throw new Error("Akun Instagram tidak mengembalikan username.");
  return res.username;
}

/** Tukar token → pilih Page → validasi; tanpa prompt, supaya bisa dites. */
export async function buildAuth(
  appId: string,
  appSecret: string,
  shortLivedToken: string,
  choosePage: (pages: PageWithInstagram[]) => Promise<PageWithInstagram>,
): Promise<{ auth: InstagramAuth; userDebug: TokenDebugInfo }> {
  log.step("Menukar token jadi long-lived token (±60 hari)…");
  const userToken = await exchangeForLongLivedToken(appId, appSecret, shortLivedToken);
  log.info(`Long-lived token: ${maskToken(userToken.accessToken)}`);

  const userDebug = await debugToken(userToken.accessToken, appId, appSecret);
  if (!userDebug.isValid) throw new Error("Token dari Meta dinyatakan tidak valid oleh debug_token.");

  log.step("Mengambil daftar Facebook Page…");
  const pages = await listPages(userToken.accessToken);
  const linked = pages.filter((page) => page.igUserId);
  if (linked.length === 0) {
    throw new Error(
      pages.length === 0
        ? "Tidak ada Facebook Page yang bisa diakses token ini. Saat memberi izin di Graph API Explorer, pastikan Page kamu dicentang."
        : `Ditemukan ${pages.length} Page, tapi tidak ada yang terhubung ke akun Instagram profesional (Business/Creator). ` +
            "Hubungkan akun IG ke Page di pengaturan Instagram/Meta Business Suite, lalu ulangi setup.",
    );
  }
  const page = linked.length === 1 ? linked[0] : await choosePage(linked);
  const igUserId = page.igUserId as string;

  log.step("Validasi akses ke akun Instagram…");
  const igUsername = await fetchIgUsername(igUserId, page.pageAccessToken);

  return {
    auth: {
      igUserId,
      igUsername,
      pageId: page.pageId,
      pageName: page.pageName,
      pageAccessToken: page.pageAccessToken,
      userAccessToken: userToken.accessToken,
      userTokenExpiresAt: userToken.expiresAt ?? userDebug.expiresAt,
      savedAt: new Date().toISOString(),
      graphVersion: graphEnv().version,
    },
    userDebug,
  };
}

const SETUP_GUIDE = [
  "Setup Instagram (Instagram API dengan Facebook Login). Langkah singkat:",
  "  1. Akun Instagram harus Professional (Business/Creator) dan terhubung ke sebuah Facebook Page.",
  "  2. Buka https://developers.facebook.com/apps → Create App → tipe Business.",
  "  3. Di app itu tambahkan produk 'Facebook Login for Business' dan 'Instagram'.",
  "  4. Buka https://developers.facebook.com/tools/explorer → pilih app kamu → 'User Token'.",
  `  5. Centang izin: ${REQUIRED_SCOPES.join(", ")}.`,
  "  6. Klik 'Generate Access Token', izinkan Page + akun IG kamu, lalu salin tokennya.",
  "  App ID & App Secret ada di App settings → Basic.",
];

export async function runInstagramSetup(): Promise<void> {
  for (const line of SETUP_GUIDE) log.info(line);

  const env = graphEnv();
  const appId =
    env.appId ??
    (await input({
      message: "META_APP_ID (App ID):",
      validate: (value) => /^\d+$/.test(value.trim()) || "App ID berupa angka.",
    })).trim();
  const appSecret =
    env.appSecret ??
    (await password({
      message: "META_APP_SECRET (App Secret):",
      mask: "*",
      validate: (value) => value.trim().length > 0 || "Wajib diisi.",
    })).trim();
  if (!env.appId || !env.appSecret) {
    log.warn(`Simpan META_APP_ID dan META_APP_SECRET di ${paths.env} supaya tidak perlu diketik lagi.`);
  }

  const shortToken = (
    await password({
      message: "Tempel User Access Token dari Graph API Explorer:",
      mask: "*",
      validate: (value) => value.trim().length > 20 || "Token terlalu pendek, salin ulang dari Graph API Explorer.",
    })
  ).trim();

  const { auth, userDebug } = await buildAuth(appId, appSecret, shortToken, (pages) =>
    select({
      message: "Pilih Facebook Page yang terhubung ke akun Instagram:",
      choices: pages.map((page) => ({ name: `${page.pageName} → @${page.igUsername ?? page.igUserId}`, value: page })),
    }),
  );

  const file = writeAuth(auth);
  log.ok(`Terhubung ke @${auth.igUsername} (IG ${auth.igUserId}) lewat Page "${auth.pageName}".`);
  log.info(`Disimpan ke ${file} (token Page: ${maskToken(auth.pageAccessToken)}). Jangan bagikan file ini.`);
  log.info(`Izin token: ${userDebug.scopes.join(", ") || "(tidak terbaca)"}`);
  if (userDebug.missingScopes.length) {
    log.warn(
      `Izin yang kurang: ${userDebug.missingScopes.join(", ")}. Tanpa instagram_content_publish posting akan gagal — ` +
        "generate token baru di Graph API Explorer dengan izin lengkap lalu jalankan setup lagi.",
    );
  }
  if (auth.userTokenExpiresAt) {
    log.info(
      `User token berlaku sampai ${new Date(auth.userTokenExpiresAt).toLocaleString("id-ID")}; ` +
        "token Page yang dipakai untuk posting tidak kedaluwarsa selama izin app tidak dicabut.",
    );
  }

  try {
    const quota = await getPublishingQuota(auth);
    if (quota) log.info(`Kuota posting 24 jam: ${quota.usage}/${quota.total} terpakai.`);
  } catch (err) {
    log.warn(`Kuota posting belum bisa dicek: ${(err as Error).message}`);
  }
}

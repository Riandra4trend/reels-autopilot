import type { ConnectionStatus } from "../core/platforms";
import { readTikTokAuth } from "./auth";
import { fetchTikTokUser, getTikTokAccessToken, hasTikTokClient } from "./oauth";

/** Tidak pernah throw; semua masalah dikumpulkan ke `problems`. */
export async function checkTikTok(): Promise<ConnectionStatus> {
  const status: ConnectionStatus = {
    platform: "tiktok",
    connected: false,
    ok: false,
    account: null,
    details: [],
    problems: [],
  };
  const problem = (err: unknown) => status.problems.push(err instanceof Error ? err.message : String(err));

  if (!hasTikTokClient()) {
    status.problems.push("TIKTOK_CLIENT_KEY / TIKTOK_CLIENT_SECRET belum diisi (Akun → TikTok).");
  }

  let auth;
  try {
    auth = readTikTokAuth();
  } catch (err) {
    problem(err);
    return status;
  }
  if (!auth) {
    status.problems.push("TikTok belum terhubung. Hubungkan di dashboard (Akun → TikTok).");
    return status;
  }
  status.connected = true;
  status.account = auth.username ? `@${auth.username}` : auth.displayName;

  if (!auth.scopes.includes("video.upload")) {
    status.problems.push(
      "Izin video.upload belum diberikan. Aktifkan Content Posting API + scope video.upload di aplikasi TikTok, lalu hubungkan ulang.",
    );
  }

  try {
    const user = await fetchTikTokUser(await getTikTokAccessToken());
    status.account = user.username ? `@${user.username}` : user.displayName;
  } catch (err) {
    problem(err);
  }

  // Baca ulang: refresh di atas memutar refresh token dan memperpanjang masa berlakunya.
  let latest = auth;
  try {
    latest = readTikTokAuth() ?? auth;
  } catch {
    // Sudah dilaporkan di atas kalau file rusak; pakai data awal.
  }
  const refreshExpiresAt = Date.parse(latest.refreshTokenExpiresAt);
  if (Number.isFinite(refreshExpiresAt)) {
    status.details.push(
      `Koneksi berlaku sampai ${new Date(refreshExpiresAt).toLocaleDateString("id-ID", { dateStyle: "long" })} (diperpanjang otomatis setiap refresh)`,
    );
  }
  status.details.push("Mode: draft ke inbox TikTok (posting diselesaikan di aplikasi)");

  // Error token yang sama bisa muncul dari beberapa langkah; tampilkan sekali saja.
  status.problems = [...new Set(status.problems)];
  status.ok = status.problems.length === 0;
  return status;
}

import type { ConnectionStatus } from "../core/platforms";
import { MISSING_CLIENT_MESSAGE, RECONNECT_HINT, hasYouTubeClient } from "./api";
import { type YouTubeAuth, readYouTubeAuth } from "./auth";
import { YOUTUBE_UPLOAD_SCOPE, fetchMyChannel, getYouTubeAccessToken } from "./oauth";

/** Cek koneksi YouTube (refresh token + baca channel). Tidak pernah throw; semua masalah masuk `problems`. */
export async function checkYouTube(): Promise<ConnectionStatus> {
  const status: ConnectionStatus = {
    platform: "youtube",
    connected: false,
    ok: false,
    account: null,
    details: [],
    problems: [],
  };
  const problem = (err: unknown) => status.problems.push(err instanceof Error ? err.message : String(err));

  if (!hasYouTubeClient()) status.problems.push(MISSING_CLIENT_MESSAGE);

  let auth: YouTubeAuth | null = null;
  try {
    auth = readYouTubeAuth();
    if (!auth) status.problems.push("YouTube belum terhubung. Hubungkan di dashboard (Akun → YouTube).");
  } catch (err) {
    problem(err);
  }
  if (auth) {
    status.connected = true;
    status.account = auth.channelHandle ?? auth.channelTitle;
    if (!auth.scopes.includes(YOUTUBE_UPLOAD_SCOPE)) {
      status.problems.push(`Izin upload video ke YouTube belum diberikan. ${RECONNECT_HINT} Centang semua izin saat login.`);
    }
    try {
      const channel = await fetchMyChannel(await getYouTubeAccessToken());
      status.account = channel.channelHandle ?? channel.channelTitle;
      status.details.push(`Channel: ${channel.channelTitle}${channel.channelHandle ? ` (${channel.channelHandle})` : ""}`);
    } catch (err) {
      problem(err);
    }
    status.details.push("Kuota upload: 100 video/hari per project Google Cloud");
  }

  // Error yang sama bisa muncul dari beberapa langkah; tampilkan sekali saja.
  status.problems = [...new Set(status.problems)];
  status.ok = status.connected && status.problems.length === 0;
  return status;
}

import spawn from "cross-spawn";

/** Buka file, folder, atau URL dengan aplikasi bawaan OS (browser / Explorer). Gagal dibuka = diabaikan. */
export function openInBrowser(target: string): void {
  const [command, args] =
    process.platform === "win32"
      ? ["cmd", ["/c", "start", "", target]]
      : process.platform === "darwin"
        ? ["open", [target]]
        : ["xdg-open", [target]];
  spawn(command, args, { stdio: "ignore", detached: true }).on("error", () => undefined);
}

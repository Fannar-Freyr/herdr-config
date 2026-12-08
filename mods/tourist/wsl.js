// LOCAL: Herdr on Windows with "This computer" in WSL. exec runs in the distro there, while
// appHome() and fs/promises stay on Windows, so paths handed to programs go through guest().
import { window, settings } from "herdr";

export const inWsl = () => window()?.platform === "windows" && Boolean(settings()?.wsl);
/** Windows without WSL: programs run on Windows itself (PowerShell, cmd). */
export const winHost = () => window()?.platform === "windows" && !settings()?.wsl;

/** A Windows path (C:\...) as the distro sees it (/mnt/c/...); forward slashes either way. */
export function guest(path) {
  const p = path.replace(/\\/g, "/");
  return inWsl() ? p.replace(/^([A-Za-z]):/, (_, d) => `/mnt/${d.toLowerCase()}`) : p;
}

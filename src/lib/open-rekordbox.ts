/**
 * Detect a running rekordbox process. Cue writes wait until rekordbox is closed
 * so it cannot rewrite the stick underneath Magic Cue.
 */

import { spawnSync } from "node:child_process";

export type ProcessProbe = (command: string, args: string[]) => { status: number | null; stdout: string };

function defaultProbe(command: string, args: string[]): { status: number | null; stdout: string } {
  const result = spawnSync(command, args, { encoding: "utf8" });
  return { status: result.status, stdout: result.stdout ?? "" };
}

/** True when the rekordbox process is alive — WAL may not exist yet, but the stick is still busy. */
export function isRekordboxRunning(
  platform = process.platform,
  probe: ProcessProbe = defaultProbe,
): boolean {
  if (platform === "darwin") {
    return probe("pgrep", ["-x", "rekordbox"]).status === 0;
  }
  if (platform === "win32") {
    const result = probe("tasklist", ["/FI", "IMAGENAME eq rekordbox.exe", "/NH"]);
    return /rekordbox\.exe/i.test(result.stdout);
  }
  return false;
}

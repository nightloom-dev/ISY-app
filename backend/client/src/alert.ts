import { appendFile, mkdir, readFile, rename, unlink } from "node:fs/promises";
import { isyHome, pendingAlertPath } from "./paths.js";

/**
 * One line to the developer that had nowhere to go at the moment it happened.
 *
 * Three things produce such a line: Kimi and Codex discard hook stdout on their
 * lifecycle events, and a sweep runs detached from any CLI at all — nobody is
 * watching its stdout. A parked line is shown at the next SessionStart, which
 * is the next time this developer is looking at a CLI rather than mid-thought.
 *
 * Never throws: an alert is not worth breaking a session over (§4.2).
 */
export async function parkAlert(message: string): Promise<void> {
  try {
    await mkdir(isyHome(), { recursive: true, mode: 0o700 });
    await appendFile(pendingAlertPath(), `${message}\n`);
  } catch {
    return;
  }
}

/**
 * The parked lines, taken rather than read: the file is renamed first, so a
 * park landing between the read and the truncate is not lost — it creates a
 * fresh file the next drain picks up. Two CLIs starting at once means one of
 * them wins the rename and shows the backlog; neither shows it twice.
 */
export async function drainAlerts(): Promise<string> {
  const claimed = `${pendingAlertPath()}.claimed-${process.pid}`;
  try {
    await rename(pendingAlertPath(), claimed);
    const parked = await readFile(claimed, "utf8");
    await unlink(claimed);
    return parked.trim();
  } catch {
    return "";
  }
}

/** What to show now, with anything parked earlier ahead of it. */
export async function withParkedAlerts(message: string): Promise<string> {
  const parked = await drainAlerts();
  return [parked, message].filter((part) => part.length > 0).join("\n");
}

// Ends a running step when the person says so, and hands the job back instead of leaving it held for hours.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { home } from "./config.mjs";

const PID = () => join(home(), "running.pid"), ASKED = () => join(home(), "stop");
export const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } };
/** Whether a step is running on this computer now. */
export const running = () => { try { const p = Number(readFileSync(PID(), "utf8")); return p > 0 && alive(p); } catch { return false; } };
let signaled = false;
/** A file, not a signal to a number: after a crash that number may belong to another program. */
export const stopping = () => signaled || existsSync(ASKED());
export const clearStop = () => { signaled = false; rmSync(ASKED(), { force: true }); };
export const askToStop = () => { if (!running()) return false; mkdirSync(home(), { recursive: true }); writeFileSync(ASKED(), ""); return true; };
/** Ctrl+C once ends the step and hands the job back. A second time ends TokenHero at once. */
export function stopOnSignal(print) {
  for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => { if (signaled) process.exit(130); signaled = true; print("Stopping, and handing the job back."); });
}

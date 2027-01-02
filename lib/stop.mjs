// Ends a running step when the person says so, and hands the job back instead of leaving it held for hours.
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { home } from "./config.mjs";

const PID = () => join(home(), "running.pid"), ASKED = () => join(home(), "stop");
export const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } };
/** Whether a step is running on this computer now. */
export const running = () => { try { const p = Number(readFileSync(PID(), "utf8")); return p > 0 && alive(p); } catch { return false; } };
let signaled = 0;
/** A file, not a signal to a number: after a crash that number may belong to another program. */
export const stopping = () => signaled > 0 || stopFor(ASKED(), process.pid);
/** The file names the run it is for, so one that comes too late never ends the next run. */
export const stopFor = (file, pid) => { try { return readFileSync(file, "utf8") === String(pid); } catch { return false; } };
export const stopFile = () => ASKED();
export const clearStop = () => { signaled = 0; rmSync(ASKED(), { force: true }); };
export const askToStop = () => { let p; try { p = readFileSync(PID(), "utf8"); } catch { return false; } if (!(Number(p) > 0 && alive(Number(p)))) return false; writeFileSync(ASKED(), p); return true; };
/** A command in the sandbox was broken off by a signal. This program got the same one, and hears it only after the command. */
export const STOPPED = 75;
export const heardStop = () => { signaled ||= Date.now(); };
/** Lets a waiting Ctrl+C be heard, and goes no further if there was one. */
export async function goOn() { await new Promise((r) => setTimeout(r, 20)); if (stopping()) throw new Error("stopped"); }
/** The same, before a job is taken: then there is nothing to hand back. */
export async function stoppedFirst() { await new Promise((r) => setTimeout(r, 20)); return stopping() ? { done: false, skipped: "You stopped it before it was taken." } : null; }
/** Ctrl+C ends the step and hands the job back. Pressing it again right away changes nothing, because the job would stay taken for hours. After 20 seconds it ends TokenHero. */
export function stopOnSignal(print) {
  for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => {
    if (signaled && Date.now() - signaled > 20_000) process.exit(130);
    print(signaled ? "Still handing the job back. This takes a few seconds." : "Stopping, and handing the job back."); signaled ||= Date.now();
  });
}

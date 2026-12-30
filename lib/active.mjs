// Is the donor using their agent right now? Then TokenHero stays out of the way.
// Only the times of the session files are looked at. Codex's first line is read too, because it says which folder a session belongs to.
import { closeSync, openSync, readSync, readdirSync, realpathSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { home } from "./config.mjs";
import { codexSessions } from "./usage.mjs";

export const QUIET_MIN = 15; // minutes without a sign of the donor before hourly work may start

const real = (p) => { try { return realpathSync(p); } catch { return p; } };
/** TokenHero's own Codex sessions are kept in the same place. Claude Code keeps none of ours. */
function ours(file) {
  const b = Buffer.alloc(4096), fd = openSync(file, "r"); let n; try { n = readSync(fd, b, 0, b.length, 0); } finally { closeSync(fd); }
  const cwd = /"cwd":"([^"]*)"/.exec(b.toString("utf8", 0, n))?.[1];
  return Boolean(cwd) && [home(), tmpdir()].some((d) => real(cwd).startsWith(real(d)));
}

/** Whether the donor's own agent, on this computer and on the same plan, did something after `since`. */
export function donorActive(agent, since) {
  const dir = agent === "claude" ? join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), "projects") : codexSessions();
  let names; try { names = readdirSync(dir, { recursive: true }); } catch (e) { if (e.code === "ENOENT") return false; throw e; }
  for (const n of names) {
    if (!n.endsWith(".jsonl")) continue;
    const f = join(dir, n);
    try { if (statSync(f).mtimeMs > since && !(agent === "codex" && ours(f))) return true; } catch (e) { if (e.code !== "ENOENT") throw e; } // it was just removed
  }
  return false;
}

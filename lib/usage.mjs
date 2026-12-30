// Reads how much of a plan is used and when it resets, from what the agents themselves report.
// The shapes were worked out by agents-contributing and Tokens of Appreciation (both MIT, see CREDITS.md)
// and checked against Claude Code 2.1.358 and Codex 0.180.0 on 30 December 2026.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

const HOUR = 3_600_000;
const NAMES = { 300: "five_hour", 1440: "one_day", 10080: "seven_day" };
const lines = (text, needle) => String(text).split("\n").filter((l) => l.includes(needle)).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });

/** Claude Code puts a rate_limit_event in its stream-json output. The last one is the newest. */
export function fromClaudeStream(text) {
  const info = lines(text, "rate_limit_event").filter((e) => e.type === "rate_limit_event").at(-1)?.rate_limit_info;
  if (!info) return null;
  const windows = Object.entries(info.unifiedWindows ?? {})
    .filter(([, w]) => typeof w?.utilization === "number" && typeof w?.resetsAt === "number")
    .map(([name, w]) => ({ name, used: Math.round(w.utilization * 1000) / 10, resetsAt: w.resetsAt * 1000 }));
  return { source: "Claude Code", windows, paid: info.isUsingOverage === true, refused: info.status === "rejected" };
}

/** Codex writes its limits into the session file after each turn. */
export function fromCodexSession(text) {
  const limits = lines(text, "rate_limits").map((e) => e.payload?.rate_limits).filter(Boolean).at(-1);
  if (!limits) return null;
  const windows = [limits.primary, limits.secondary]
    .filter((w) => typeof w?.used_percent === "number" && typeof w?.resets_at === "number")
    .map((w) => ({ name: NAMES[w.window_minutes] ?? `${w.window_minutes}_minutes`, used: w.used_percent, resetsAt: w.resets_at * 1000 }));
  const reached = Boolean(limits.rate_limit_reached_type);
  const credits = Boolean(limits.credits?.has_credits || limits.credits?.unlimited);
  return { source: "Codex", windows, paid: reached && credits, refused: reached && !credits };
}

const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
/** The next reset the donor typed in, for agents that don't report one. Usage is then unknown. */
export function fromClock(reset, now) {
  if (!reset) return null;
  const [h, m] = String(reset.at ?? "00:00").split(":").map(Number);
  const at = new Date(now);
  at.setHours(h, m || 0, 0, 0);
  if (reset.every === "week") {
    const day = DAYS.indexOf(String(reset.day).slice(0, 3).toLowerCase());
    if (day < 0) throw new Error(`reset.day "${reset.day}" is not a day of the week`);
    at.setDate(at.getDate() + ((day - at.getDay() + 7) % 7));
  }
  if (at.getTime() <= now) at.setDate(at.getDate() + (reset.every === "week" ? 7 : 1));
  if (Number.isNaN(at.getTime())) throw new Error("reset.at must look like 09:00");
  return { source: "the reset time you set", windows: [{ name: reset.every === "week" ? "seven_day" : "one_day", used: null, resetsAt: at.getTime() }], paid: false, refused: false };
}

function newestCodexFile(root) {
  let best = null;
  const walk = (dir) => { for (const n of readdirSync(dir)) {
    const p = join(dir, n), s = statSync(p);
    if (s.isDirectory()) walk(p);
    else if (/^rollout-.*\.jsonl$/.test(n) && (!best || s.mtimeMs > best.at)) best = { p, at: s.mtimeMs };
  } };
  if (existsSync(root)) walk(root);
  return best;
}
export const codexSessions = () => join(process.env.CODEX_HOME || join(homedir(), ".codex"), "sessions");

/** Asks the donor's agent with the smallest request it accepts. */
export function readUsage(cfg, now = Date.now()) {
  const opts = { cwd: tmpdir(), encoding: "utf8", timeout: 120_000, input: "" };
  let found = null, why = "";
  if (cfg.agent === "claude") {
    const r = spawnSync(process.env.TOKENHERO_CLAUDE || "claude", ["-p", "--safe-mode", "--model", "haiku", "--output-format", "stream-json", "--verbose", "--max-turns", "1",
      "--tools", "", "--strict-mcp-config", "--no-session-persistence", "--system-prompt", "Reply with: ok", "ok"], opts);
    found = fromClaudeStream(r.stdout ?? "");
    why = r.error?.message ?? r.stderr;
  } else {
    let file = newestCodexFile(codexSessions());
    if (!file || now - file.at > HOUR) { // an hour-old session file no longer says what is used
      const r = spawnSync(process.env.TOKENHERO_CODEX || "codex", ["exec", "--json", "--skip-git-repo-check", "--sandbox", "read-only", "--ignore-user-config", "-c", 'model_reasoning_effort="low"', "Reply with: ok"], opts);
      why = r.error?.message ?? r.stderr;
      file = newestCodexFile(codexSessions());
    }
    if (file) found = fromCodexSession(readFileSync(file.p, "utf8"));
  }
  if (found?.windows.length || found?.paid || found?.refused) return found;
  const clock = fromClock(cfg.reset, now);
  if (clock) return clock;
  throw new Error(`${cfg.agent} did not report your usage, and no reset time is set.${why ? " It said: " + String(why).trim().split("\n")[0].slice(0, 200) : ""}`);
}

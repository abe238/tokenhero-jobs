// Reads how much of a plan is used and when it resets, from what the agents themselves report.
// The shapes were worked out by agents-contributing and Tokens of Appreciation (both MIT, see CREDITS.md)
// and checked against Claude Code 2.1.358 and Codex 0.180.0 on 30 December 2026.
import { execFile, spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { planEnv } from "./protect.mjs";

const FRESH = 60_000;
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
  const last = lines(text, "rate_limits").filter((e) => e.payload?.rate_limits).at(-1), limits = last?.payload.rate_limits;
  if (!limits) return null;
  const windows = [limits.primary, limits.secondary]
    .filter((w) => typeof w?.used_percent === "number" && typeof w?.resets_at === "number")
    .map((w) => ({ name: NAMES[w.window_minutes] ?? `${w.window_minutes}_minutes`, used: w.used_percent, resetsAt: w.resets_at * 1000 }));
  const reached = Boolean(limits.rate_limit_reached_type);
  const credits = Boolean(limits.credits?.has_credits || limits.credits?.unlimited);
  return { source: "Codex", at: Date.parse(last.timestamp) || null, windows, paid: reached && credits, refused: reached && !credits };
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

/** The file of one conversation. */
export function rolloutFor(dir, thread) {
  if (!thread || !existsSync(dir)) return null;
  for (const f of readdirSync(dir, { recursive: true })) if (String(f).endsWith(`${thread}.jsonl`)) return join(dir, String(f));
  return null;
}

/** Starts an agent the way it is installed. On Windows, npm installs a .cmd file, which only the shell can start. The arguments are ours, never from a job. */
function ask(bin, args, opts) {
  if (process.platform !== "win32") return spawnSync(bin, args, opts);
  return spawnSync([bin, ...args].map((a) => (/^[\w.:=\\/-]+$/.test(a) ? a : `"${a.replaceAll('"', '\\"')}"`)).join(" "), { ...opts, shell: true });
}
export const agentWorks = (name) => ask(process.env[`TOKENHERO_${name.toUpperCase()}`] || name, ["--version"], { encoding: "utf8", env: planEnv(), timeout: 60_000 }).status === 0;

const SMALL = ["-p", "--safe-mode", "--model", "haiku", "--output-format", "stream-json", "--verbose", "--max-turns", "1",
  "--tools", "", "--strict-mcp-config", "--setting-sources", "", "--no-session-persistence", "--system-prompt", "Reply with: ok", "ok"];
/** The same small question, while a job runs. */
export const askClaude = (signal) => new Promise((resolve) => {
  const c = execFile(process.env.TOKENHERO_CLAUDE || "claude", SMALL, { cwd: tmpdir(), encoding: "utf8", timeout: 50_000, killSignal: "SIGKILL", signal, env: planEnv() }, (_, o) => resolve(fromClaudeStream(o ?? "")));
  c.on("error", () => {}); c.stdin?.on("error", () => {}); c.stdin?.end();
});

/** Asks the donor's agent with the smallest request it accepts. No answer means no work: what is unknown can't be kept or given. */
export function readUsage(cfg) {
  const opts = { cwd: tmpdir(), encoding: "utf8", timeout: 120_000, input: "", env: planEnv() };
  let found = null, r = null;
  if (cfg.agent === "claude") {
    r = ask(process.env.TOKENHERO_CLAUDE || "claude", SMALL, opts);
    found = fromClaudeStream(r.stdout ?? "");
  } else {
    const recent = () => { const f = newestCodexFile(codexSessions()); return f && Date.now() - f.at < FRESH ? fresh(fromCodexSession(readFileSync(f.p, "utf8"))) : null; }, fresh = (u) => (u?.at && Date.now() - u.at < FRESH ? u : null);
    found = recent();
    if (!found) { // an older reading no longer says what is used: the plan may have been used somewhere else since
      r = ask(process.env.TOKENHERO_CODEX || "codex", ["exec", "--json", "--skip-git-repo-check", "--sandbox", "read-only", "--ignore-user-config", "-c", 'model_reasoning_effort="low"', "Reply with: ok"], opts);
      const own = rolloutFor(codexSessions(), /"thread_id":"([\w-]+)"/.exec(r.stdout ?? "")?.[1]); found = own ? fresh(fromCodexSession(readFileSync(own, "utf8"))) : recent(); // another conversation may be newer, and know less
    }
  }
  if (found?.windows.length || found?.paid || found?.refused) return found;
  const why = String(r?.error?.message ?? r?.stderr ?? "").trim().split("\n")[0].slice(0, 200);
  throw new Error(`${cfg.agent} did not report how much of your plan is used, so TokenHero can't tell what is spare. It needs a plan you signed in to, not an API key.${why ? ` It said: ${why}` : ""}`);
}

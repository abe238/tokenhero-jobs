// Reads how much of a plan is used and when it resets, from what the agents themselves report.
// The shapes were worked out by agents-contributing and Tokens of Appreciation (both MIT, see CREDITS.md)
// and checked against Claude Code 2.1.358 and Codex 0.180.0 on 30 December 2026.
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AGENTS, known, program } from "./known.mjs";
import { guardAgent, planEnv, sandboxProblem } from "./protect.mjs";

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
  return chatgpt("Codex", limits.primary, limits.secondary, Boolean(limits.rate_limit_reached_type), limits.credits);
}
function chatgpt(source, a, b, reached, credits) {
  const windows = [a, b].map((w) => w && { ...w, reset: w.resets_at ?? w.reset_at }).filter((w) => typeof w?.used_percent === "number" && typeof w.reset === "number")
    .map((w) => ({ name: NAMES[w.window_minutes] ?? `${w.window_minutes}_minutes`, used: w.used_percent, resetsAt: w.reset * 1000 }));
  const more = Boolean(credits?.has_credits || credits?.unlimited);
  return { source, windows, paid: reached && more, refused: reached && !more };
}

/** Pi gets the same facts from the same plan, as a message of its own. pi-tools.mjs writes the newest one to a file. Tried with Pi 1.12.0. */
export function fromPiFile(text) {
  let m; try { m = JSON.parse(text); } catch { return null; }
  const l = m?.rate_limits; return l ? chatgpt("Pi", l.primary, l.secondary, l.limit_reached === true || l.allowed === false, m.credits) : null;
}
export const piArgs = (model) => ["-p", "--mode", "json", "--provider", "openai-codex", "--model", model || "sol"]; // "sol" is Pi's own search: the newest one the plan has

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
export const codexSessions = () => AGENTS.codex.sessions();

/** Starts an agent the way it is installed. On Windows, npm installs a .cmd file, which only the shell can start. The arguments are ours, never from a job. */
function ask(bin, args, opts) {
  if (process.platform !== "win32") return spawnSync(bin, args, opts);
  return spawnSync([bin, ...args].map((a) => (/^[\w.:=\\/-]+$/.test(a) ? a : `"${a.replaceAll('"', '\\"')}"`)).join(" "), { ...opts, shell: true });
}
export const agentWorks = (name) => ask(program(name), ["--version"], { encoding: "utf8", env: planEnv(), timeout: 60_000 }).status === 0;

/**
 * Which of their agents does the work, so nobody has to know or choose. The one from an earlier setup comes first, then the one that runs this setup, then the
 * order in known.mjs. The first that says how much of a plan is left gets it. If none does, the first one stays, with the reason.
 */
export function findAgent(chosen, env = process.env) {
  const have = Object.keys(AGENTS).filter(agentWorks), here = have.filter((a) => AGENTS[a].marks(env)), order = [...new Set([...have.filter((a) => a === chosen), ...(here.length === 1 ? here : []), ...have])];
  const able = order.filter((a) => !sandboxProblem(a)); let why = null;
  // The one chosen before stays, also when it can't say what is left right now. Only the first setup looks further.
  for (const agent of able.includes(chosen) ? [chosen] : able) try { readUsage({ agent, model: null }); return { agent, have, why: null }; } catch (e) { why ??= e.message; }
  return { agent: able.includes(chosen) ? chosen : able[0] ?? order[0] ?? null, have, why };
}

/** Asks the donor's agent with the smallest request it accepts. No answer means no work: what is unknown can't be kept or given. */
export function readUsage(cfg) {
  const opts = { cwd: tmpdir(), encoding: "utf8", timeout: 120_000, input: "", env: planEnv() };
  let found = null, r = null; known(cfg.agent);
  if (cfg.agent === "claude") {
    r = ask(program("claude"), ["-p", "--safe-mode", "--model", "haiku", "--output-format", "stream-json", "--verbose", "--max-turns", "1",
      "--tools", "", "--strict-mcp-config", "--no-session-persistence", "--system-prompt", "Reply with: ok", "ok"], opts);
    found = fromClaudeStream(r.stdout ?? "");
  } else if (cfg.agent === "pi") {
    const dir = mkdtempSync(join(tmpdir(), "tokenhero-")), usage = join(dir, "usage.json");
    try {
      const g = guardAgent({ agent: "pi", args: [...piArgs(cfg.model), "--thinking", "low"], repo: dir, tmp: dir, box: { usage } });
      r = ask(program("pi"), [...g.args, "Reply with: ok"], { ...opts, cwd: dir, env: g.env });
      found = existsSync(usage) ? fromPiFile(readFileSync(usage, "utf8")) : null;
    } finally { rmSync(dir, { recursive: true, force: true }); }
  } else {
    const recent = () => { const f = newestCodexFile(codexSessions()); return f && Date.now() - f.at < HOUR ? fromCodexSession(readFileSync(f.p, "utf8")) : null; };
    found = recent();
    if (!found) { // an hour-old session file no longer says what is used
      r = ask(program("codex"), ["exec", "--json", "--skip-git-repo-check", "--sandbox", "read-only", "--ignore-user-config", "-c", 'model_reasoning_effort="low"', "Reply with: ok"], opts);
      found = recent();
    }
  }
  if (found?.windows.length || found?.paid || found?.refused) return found;
  const why = String(r?.error?.message ?? r?.stderr ?? "").trim().split("\n")[0].slice(0, 200);
  throw new Error(`${known(cfg.agent).name} did not report how much of your plan is used, so TokenHero can't tell what is spare. It needs a plan you signed in to, not an API key.${cfg.agent === "pi" ? " In Pi that is a ChatGPT plan: run pi, type /login, and choose OpenAI Codex." : ""}${why ? ` It said: ${why}` : ""}`);
}

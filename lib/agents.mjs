// Runs the donor's own, unmodified agent once, on their own login, and watches how much of the plan it uses.
import { spawn } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { codexSessions, fromClaudeStream, fromCodexSession, fromPiFile, piArgs } from "./usage.mjs";
import { readdirSync } from "node:fs";
import { known, program } from "./known.mjs";
import { guardAgent } from "./protect.mjs";
import { capOf } from "./decide.mjs";
import { calm } from "./text.mjs";

export const REPORT = {
  build: { type: "object", additionalProperties: false, required: ["status", "title", "summary", "plain", "notes", "lesson", "libraries"], properties: {
    status: { type: "string", enum: ["done", "blocked"] }, title: { type: "string" }, summary: { type: "string" }, plain: { type: "string" }, notes: { type: "string" }, lesson: { type: "string" }, libraries: { type: "string" } } },
  check: { type: "object", additionalProperties: false, required: ["pass", "plain", "findings", "aside"], properties: {
    pass: { type: "boolean" }, plain: { type: "string" }, findings: { type: "array", items: { type: "string" } },
    aside: { type: "array", items: { type: "object", additionalProperties: false, required: ["what", "why"], properties: { what: { type: "string" }, why: { type: "string" } } } } } },
};

// New tokens only. Re-reading the cached conversation would multiply the number by the count of turns.
export function claudeTokens(o) {
  const per = Object.values(o.modelUsage ?? {});
  return per.length ? per.reduce((n, m) => n + (m.inputTokens || 0) + (m.outputTokens || 0) + (m.cacheCreationInputTokens || 0), 0) : null;
}

function rolloutFor(dir, thread) {
  if (!thread || !existsSync(dir)) return null;
  for (const f of readdirSync(dir, { recursive: true })) if (String(f).endsWith(`${thread}.jsonl`)) return join(dir, String(f));
  return null;
}

/**
 * How each agent does a job. args: what it is started with. usage: how much of the plan is used, read again and again while it works, from what it printed since the last
 * time (live) or from a file (kept). result: its report, its model and the tokens it took.
 */
const HOW = {
  claude: {
    args: ({ model, schema }) => ["-p", "--safe-mode", "--model", model || "sonnet", "--output-format", "stream-json", "--verbose", "--strict-mcp-config",
      "--no-session-persistence", "--setting-sources", "", "--permission-prompts", "none", "--json-schema", JSON.stringify(schema)],
    live: fromClaudeStream,
    result({ events, text }) {
      const end = events.filter((e) => e.type === "result").at(-1);
      return { model: events.find((e) => e.type === "system" && e.subtype === "init")?.model, report: end?.structured_output ?? null, tokens: end ? claudeTokens(end) : null, usage: fromClaudeStream(text),
        broke: Boolean(end?.is_error), error: end?.is_error ? String(end.result ?? end.subtype).slice(0, 300) : null, denied: (end?.permission_denials ?? []).length };
    },
  },
  codex: {
    args: ({ model, schemaFile, last, repoDir }) => ["exec", "--json", "--ignore-user-config", "--ignore-rules", ...(model ? ["-m", model] : []), "--output-schema", schemaFile, "-o", last, "-C", repoDir],
    end: ["-"],
    // It reports its usage in a file it writes after each step.
    kept: ({ text, seen }) => { seen.file ??= rolloutFor(codexSessions(), /"thread_id":"([\w-]+)"/.exec(text)?.[1]); return seen.file ? readFileSync(seen.file, "utf8") : null; },
    read: fromCodexSession,
    result({ events, last, kept }) {
      const turns = events.filter((e) => e.type === "turn.completed" && e.usage);
      return { model: /"model":"([^"]+)"/.exec(kept ?? "")?.[1], report: fileJson(last), usage: kept ? fromCodexSession(kept) : null,
        tokens: turns.length ? turns.reduce((n, { usage: u }) => n + Math.max(0, (u.input_tokens || 0) - (u.cached_input_tokens || 0)) + (u.output_tokens || 0), 0) : null,
        broke: events.filter((e) => /^turn\.(completed|failed)$/.test(e.type)).at(-1)?.type === "turn.failed", error: events.filter((e) => e.type === "turn.failed" || e.type === "error").at(-1)?.error?.message ?? null };
    },
  },
  pi: {
    args: ({ model }) => piArgs(model),
    box: ({ schema, last, usageFile }) => ({ schema, report: last, usage: usageFile }),
    outside: true, // pi-tools.mjs runs the commands in the project's folder. Pi itself starts next to it, where the project can't leave settings for it.
    drop: '{"type":"message_update"', // every few words it writes, with all of the message so far
    kept: ({ usageFile }) => (existsSync(usageFile) ? readFileSync(usageFile, "utf8") : null),
    read: fromPiFile,
    result({ events, last, kept }) {
      const said = events.filter((e) => e.type === "message_end" && e.message?.role === "assistant").map((e) => e.message), end = said.at(-1);
      return { model: end?.model, report: fileJson(last), usage: fromPiFile(kept), tokens: said.length ? said.reduce((n, { usage: u }) => n + (u?.input || 0) + (u?.output || 0) + (u?.cacheWrite || 0), 0) : null,
        broke: !["stop", "toolUse"].includes(end?.stopReason), error: end && !["stop", "toolUse"].includes(end.stopReason) ? String(end.errorMessage || end.stopReason).slice(0, 300) : null };
    },
  },
};
const fileJson = (f) => { try { return JSON.parse(readFileSync(f, "utf8")); } catch { return null; } };

/**
 * @param job {agent, model, kind, prompt, repoDir, jobDir, stopAt (used %), window, until (ms), busy (says whether the donor started using their agent)}
 * @returns {{ok, report, tokens, model, usage, stopped}}
 */
export function runAgent(job) {
  const { agent, model, kind, prompt, repoDir, jobDir } = job;
  if (job.until <= Date.now()) return Promise.resolve({ ok: false, report: null, tokens: 0, model: model || null, usage: null, stopped: "late", error: null }); // a timer would only stop it after it had started
  if (job.busy?.()) return Promise.resolve({ ok: false, report: null, tokens: 0, model: model || null, usage: null, stopped: "active", error: null });
  known(agent); const how = HOW[agent], schema = REPORT[kind], schemaFile = join(jobDir, "report-schema.json"), last = join(jobDir, "report.json"), usageFile = join(jobDir, "usage.json");
  writeFileSync(schemaFile, JSON.stringify(schema)); for (const f of [last, usageFile]) rmSync(f, { force: true });
  const files = { model, schema, schemaFile, last, repoDir, usageFile }, bin = program(agent), tmp = join(jobDir, "agent-tmp"); mkdirSync(tmp, { recursive: true });
  const at = { repo: realpathSync(repoDir), tmp: realpathSync(tmp) }, g = guardAgent({ agent, args: how.args(files), ...at, box: { ...how.box?.(files), ...at } }), setTmp = join(jobDir, "agent-env.sh");
  // Claude Code swaps a long TMPDIR for a shared folder, which is closed here. It runs this file before each command, so the job's own folder counts again. The agent can't change the file.
  if (agent === "claude") { writeFileSync(setTmp, `export TMPDIR='${realpathSync(tmp).replaceAll("'", `'\\''`)}'\n`); g.env.CLAUDE_ENV_FILE = setTmp; } // its environment holds no API key either: a key would cost money instead of using the plan

  return new Promise((resolve) => {
    // leash.mjs starts the agent and ends it should TokenHero itself be gone. It notices that by the fourth pipe.
    const child = spawn(process.execPath, [fileURLToPath(new URL("leash.mjs", import.meta.url)), bin, ...g.args, ...(how.end ?? [])], { cwd: how.outside ? jobDir : repoDir, env: g.env, stdio: ["pipe", "pipe", "pipe", "pipe"], detached: true });
    const log = createWriteStream(join(jobDir, `${kind}.jsonl`), { flags: "a" });
    let text = "", tail = "", stopped = null, err = "";
    const stop = (why) => { if (stopped) return; stopped = why; const kill = (s) => { try { process.kill(-child.pid, s); } catch {} }; kill("SIGTERM"); setTimeout(() => kill("SIGKILL"), 5000).unref(); };
    const timer = setTimeout(() => stop("time"), Math.max(0, job.until - Date.now()));
    const watch = (u) => {
      if (u?.paid) stop("paid");
      const w = u?.windows.find((x) => x.name === job.window);
      if (w && job.stopAt != null && w.used >= job.stopAt) stop("reserve");
      if (u?.windows.some((x) => x.name !== job.window && x.used >= capOf(x) && x.resetsAt > Date.now())) stop("short");
    };
    const seen = {}, kept = () => how.kept?.({ text, seen, usageFile }) ?? null;
    const poll = how.kept ? setInterval(() => { const k = kept(); if (k) watch(how.read(k)); }, Number(process.env.TOKENHERO_POLL_MS) || 5000) : null;
    const look = job.busy ? setInterval(() => { if (job.busy()) stop("active"); }, Number(process.env.TOKENHERO_POLL_MS) || 10_000) : null;
    child.stdin.on("error", () => {}); child.stdin.end(prompt);
    child.stdout.setEncoding("utf8"); child.stderr.setEncoding("utf8"); // a letter can arrive in two pieces
    child.stdout.on("data", (d) => {
      tail += d;
      const cut = tail.lastIndexOf("\n") + 1;
      if (!cut) return;
      const lines = how.drop ? tail.slice(0, cut).split("\n").filter((l) => !l.startsWith(how.drop)).join("\n") : tail.slice(0, cut);
      log.write(lines); text += lines; tail = tail.slice(cut);
      if (how.live) watch(how.live(lines));
    });
    child.stderr.on("data", (d) => { err = (err + d).slice(-2000); });
    const done = (code) => {
      try { process.kill(-child.pid, "SIGKILL"); } catch {} // nothing the agent left behind keeps running
      clearTimeout(timer); clearInterval(poll); clearInterval(look); text += tail; log.end(tail);
      const events = text.split("\n").flatMap((l) => { try { return l ? [JSON.parse(l)] : []; } catch { return []; } });
      const { broke, ...r } = how.result({ events, text, last, kept: kept() }), out = { ok: false, stopped, ...r, model: r.model ?? (model || null) };
      if (out.report) out.report = calm(out.report);
      out.ok = !stopped && !broke && code === 0 && Boolean(out.report); // a report handed in before the agent broke off doesn't count
      if (!out.ok && !out.error) out.error = stopped ? `stopped: ${stopped}` : err.trim().split("\n").at(-1) || `exit ${code}`;
      resolve(out);
    };
    child.stdio[3].on("error", () => {});
    // The agent doesn't go on without its watcher. After an ordinary end nothing is cut off here, because something it started may still be writing.
    child.on("exit", (_, signal) => { if (!signal) return; stop("the program that watches over it ended"); try { process.kill(-child.pid, "SIGKILL"); } catch {} });
    child.on("error", (e) => { err = e.message; done(-1); });
    child.on("close", done);
  });
}

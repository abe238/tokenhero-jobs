// Runs the donor's own, unmodified agent once, on their own login, and watches how much of the plan it uses.
import { spawn } from "node:child_process";
import { createWriteStream, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { askClaude, codexSessions, fromClaudeStream, fromCodexSession, rolloutFor } from "./usage.mjs";
import { guardAgent } from "./protect.mjs";
import { capOf } from "./decide.mjs";
import { stopping } from "./stop.mjs";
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

/**
 * @param job {agent, model, kind, prompt, repoDir, jobDir, stopAt (used %), window, until (ms), busy (says whether the donor started using their agent)}
 * @returns {{ok, report, tokens, model, usage, stopped}}
 */
export function runAgent(job) {
  const { agent, model, kind, prompt, repoDir, jobDir } = job;
  if (job.until <= Date.now()) return Promise.resolve({ ok: false, report: null, tokens: 0, model: model || null, usage: null, stopped: "late", error: null }); // a timer would only stop it after it had started
  if (stopping()) return Promise.resolve({ ok: false, report: null, tokens: 0, model: model || null, usage: null, stopped: "asked", error: null });
  if (job.busy?.()) return Promise.resolve({ ok: false, report: null, tokens: 0, model: model || null, usage: null, stopped: "active", error: null });
  const schema = REPORT[kind], schemaFile = join(jobDir, "report-schema.json"), last = join(jobDir, "report.json");
  writeFileSync(schemaFile, JSON.stringify(schema));
  const [bin, args] = agent === "claude"
    ? [process.env.TOKENHERO_CLAUDE || "claude", ["-p", "--safe-mode", "--model", model || "sonnet", "--output-format", "stream-json", "--verbose", "--strict-mcp-config",
        "--no-session-persistence", "--setting-sources", "", "--permission-prompts", "none", "--json-schema", JSON.stringify(schema)]]
    : [process.env.TOKENHERO_CODEX || "codex", ["exec", "--json", "--ignore-user-config", "--ignore-rules", ...(model ? ["-m", model] : []), "--output-schema", schemaFile, "-o", last, "-C", repoDir]];
  const tmp = join(jobDir, "agent-tmp"); mkdirSync(tmp, { recursive: true });
  const g = guardAgent({ agent, args, repo: realpathSync(repoDir), tmp: realpathSync(tmp) }), setTmp = join(jobDir, "agent-env.sh");
  // Claude Code swaps a long TMPDIR for a shared folder, which is closed here. It runs this file before each command, so the job's own folder counts again. The agent can't change the file.
  if (agent === "claude") { writeFileSync(setTmp, `export TMPDIR='${realpathSync(tmp).replaceAll("'", `'\\''`)}'\n`); g.env.CLAUDE_ENV_FILE = setTmp; } // its environment holds no API key either: a key would cost money instead of using the plan

  return new Promise((resolve) => {
    // leash.mjs starts the agent and ends it should TokenHero itself be gone. It notices that by the fourth pipe.
    const child = spawn(process.execPath, [fileURLToPath(new URL("leash.mjs", import.meta.url)), bin, ...g.args, ...(agent === "codex" ? ["-"] : [])], { cwd: repoDir, env: g.env, stdio: ["pipe", "pipe", "pipe", "pipe"], detached: true });
    const log = createWriteStream(join(jobDir, `${kind}.jsonl`), { flags: "a" });
    let text = "", tail = "", stopped = null, err = "", latest = null, ended = false, last9 = null, heard = Date.now(), reading = null, unseen = 0, worked = false, looked = Date.now(); const open = new Set(); const probe = new AbortController();
    const stop = (why) => { if (stopped || ended) return; stopped = why; const kill = (s) => { try { process.kill(-child.pid, s); } catch {} }; kill("SIGTERM"); last9 = setTimeout(() => kill("SIGKILL"), 5000); };
    const every = Number(process.env.TOKENHERO_ASK_MS) || 60_000;
    const timer = setTimeout(() => stop("time"), Math.max(0, job.until - Date.now()));
    const watch = (u) => {
      if (!u || ended) return;
      if (u.windows.length || u.paid || u.refused) latest = u;
      if (u.paid || u.refused) stop("paid");
      const w = u.windows.find((x) => x.name === job.window); if (w && !(u.at && u.at === reading)) { heard = Date.now(); reading = u.at ?? null; unseen = 0; worked = false; } // the same line of a file, read again, says nothing new
      if (w && job.picked && Math.abs(w.resetsAt - job.resetsAt) > 10 * 60_000) stop("reset"); // what is in a new allowance was not offered
      if (w && job.stopAt != null && w.used >= job.stopAt) stop(job.picked ? "picked" : "reserve");
      if (u.windows.some((x) => x.name !== job.window && x.used >= capOf(x) && x.resetsAt > Date.now())) stop("short");
    };
    // Codex reports its usage in a file it writes after each step, so that file is read again every few seconds.
    // A long test run brings no new reading and uses nothing. Only when it finished something, runs nothing and still reports nothing for minutes is something wrong.
    const session = () => rolloutFor(codexSessions(), /"thread_id":"([\w-]+)"/.exec(text)?.[1]);
    let file = null;
    const poll = agent === "codex" ? setInterval(() => { file ??= session(); try { if (file) watch(fromCodexSession(readFileSync(file, "utf8"))); } catch {} if (worked && !open.size) unseen += Date.now() - looked; looked = Date.now(); if ((reading ? unseen : looked - heard) > 5 * every) stop("blind"); }, Number(process.env.TOKENHERO_POLL_MS) || 5000) : null;
    const look = job.busy ? setInterval(() => { if (job.busy()) stop("active"); }, Number(process.env.TOKENHERO_POLL_MS) || 10_000) : null;
    // Claude Code says how much is used at its first step, and maybe not again. So it is asked apart from the job, once a minute. Nobody works on without a reading.
    let asking = false;
    const ask = agent === "claude" ? setInterval(async () => {
      if (Date.now() - heard > 5 * every) stop("blind");
      if (asking || stopped) return; asking = true;
      const u = await askClaude(probe.signal).catch(() => null); asking = false; watch(u);
    }, every) : null;
    // The timer above stands still while a computer sleeps. The clock doesn't.
    const halt = setInterval(() => { if (stopping()) stop("asked"); if (Date.now() >= job.until) stop("time"); }, 300);
    child.stdin.on("error", () => {}); child.stdin.end(prompt);
    child.stdout.on("data", (d) => {
      log.write(d); text += d; tail += d;
      const cut = tail.lastIndexOf("\n") + 1;
      if (!cut) return;
      if (agent === "claude") watch(fromClaudeStream(tail.slice(0, cut))); else for (const l of tail.slice(0, cut).split("\n")) { let e; try { e = JSON.parse(l); } catch { continue; } if (e?.type === "item.started" && e.item?.id) open.add(e.item.id); if (e?.type === "item.completed") { open.delete(e.item?.id); worked = true; } }
      tail = tail.slice(cut);
    });
    child.stderr.on("data", (d) => { err = (err + d).slice(-2000); });
    const done = (code) => {
      ended = true; clearTimeout(last9); probe.abort();
      try { process.kill(-child.pid, "SIGKILL"); } catch {} // nothing the agent left behind keeps running
      clearTimeout(timer); clearInterval(poll); clearInterval(look); clearInterval(ask); clearInterval(halt); log.end();
      const events = text.split("\n").flatMap((l) => { try { return l ? [JSON.parse(l)] : []; } catch { return []; } });
      const out = { ok: false, report: null, tokens: null, model: model || null, usage: null, stopped, error: null };
      if (agent === "claude") {
        const end = events.filter((e) => e.type === "result").at(-1);
        out.model = events.find((e) => e.type === "system" && e.subtype === "init")?.model ?? out.model;
        out.report = end?.structured_output ?? null; out.tokens = end ? claudeTokens(end) : null; out.usage = latest ?? fromClaudeStream(text);
        out.error = end?.is_error ? String(end.result ?? end.subtype).slice(0, 300) : null;
        out.denied = (end?.permission_denials ?? []).length;
      } else {
        const turns = events.filter((e) => e.type === "turn.completed" && e.usage);
        if (turns.length) out.tokens = turns.reduce((n, { usage: u }) => n + Math.max(0, (u.input_tokens || 0) - (u.cached_input_tokens || 0)) + (u.output_tokens || 0), 0);
        file ??= session();
        if (file) { const t = readFileSync(file, "utf8"); out.usage = fromCodexSession(t); out.model = /"model":"([^"]+)"/.exec(t)?.[1] ?? out.model; }
        try { out.report = JSON.parse(readFileSync(last, "utf8")); } catch {}
        out.error = events.filter((e) => e.type === "turn.failed" || e.type === "error").at(-1)?.error?.message ?? null;
      }
      if (out.report) out.report = calm(out.report);
      out.ok = !stopped && code === 0 && Boolean(out.report);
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

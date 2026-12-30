// TokenHero stays out of the way while the donor uses their own agent.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BIN, scene } from "../fakes/world.mjs";
import { donorActive } from "../lib/active.mjs";

const session = (w, minutesAgo) => { const d = join(w.root, "claude/projects/mine"), f = join(d, "s.jsonl"), t = new Date(Date.now() - minutesAgo * 60_000); mkdirSync(d, { recursive: true }); writeFileSync(f, "{}\n"); utimesSync(f, t, t); };

scene("hourly work waits while the donor uses their agent, and asks the plan nothing", (w) => {
  session(w, 5); let r = w.th("ann", ["run", "--scheduled"], { FAKE_AGENT: "good", TOKENHERO_CLAUDE: "/does/not/exist" }); assert.equal(r.code, 0, r.out); assert.match(r.out, /You are using your agent/); assert.equal(w.job().timeline.length, 2);
  session(w, 20); r = w.th("ann", ["run", "--scheduled"], { FAKE_AGENT: "good" }); assert.equal(w.job().phase, "checking", r.out);
});
const comments = (w) => w.read().repos["hero/jobs"].issues[7].log.map((c) => c.body).join("\n");
scene("what went wrong on the donor's computer stays on their screen", (w) => {
  mkdirSync(join(w.root, "home-ann"), { recursive: true }); writeFileSync(join(w.root, "home-ann/jobs"), "not a folder");
  const r = w.th("ann", ["run", "--job", "7"], { FAKE_AGENT: "good" }); assert.match(r.out, /This computer had a problem: E\w+/); assert.match(comments(w), /could not finish on the donor/); assert.ok(!/home-ann|ENOTDIR|EEXIST|mkdir/.test(comments(w)), comments(w)); assert.equal(w.job().phase, "open");
});
scene("a donor who types run gets the work, although their agent is open", (w) => { session(w, 0); w.th("ann", ["run", "--job", "7"], { FAKE_AGENT: "good" }); assert.equal(w.job().phase, "checking"); });
scene("a donor who comes back gets their agent back, and the job can be tried again", async (w) => {
  w.th("ann", ["pause"]); w.th("ann", ["resume"]);
  const t = Date.now(), p = spawn(process.execPath, [BIN, "run", "--scheduled"], { env: w.environ("ann", { FAKE_AGENT: "wait", TOKENHERO_POLL_MS: "200" }) }); let out = ""; p.stdout.on("data", (d) => (out += d));
  while (!/Working on job/.test(out) && Date.now() - t < 20_000) await new Promise((r) => setTimeout(r, 50));
  await new Promise((r) => setTimeout(r, 2500)); session(w, 0); await new Promise((r) => p.on("close", r));
  assert.ok(Date.now() - t < 30_000); assert.match(out, /made room/); assert.match(comments(w), /TokenHero paused on the donor/); assert.ok(!/made room|using their agent/.test(comments(w))); assert.equal(w.job().phase, "open"); assert.equal(w.job().attempts, 0);
  session(w, 20); w.th("ann", ["run", "--scheduled"], { FAKE_AGENT: "good" }); assert.equal(w.job().phase, "checking");
});
scene("a job leaves the last part of the five-hour allowance free", (w) => { const t = Date.now(), r = w.th("ann", ["run", "--job", "7"], { FAKE_AGENT: "short" }); assert.match(r.out, /shorter allowance the donor keeps/); assert.ok(!/allowance/.test(comments(w))); assert.ok(Date.now() - t < 30_000); assert.equal(w.job().attempts, 0); });
scene("TokenHero's own Codex sessions don't count as the donor's", (w) => {
  const keep = { ...process.env }, days = join(w.root, "codex/sessions/2026"); mkdirSync(days, { recursive: true }); process.env.CODEX_HOME = join(w.root, "codex"); process.env.TOKENHERO_HOME = join(w.root, "home-ann"); process.env.TMPDIR = join(w.root, "tmp");
  try {
    const put = (n, cwd) => writeFileSync(join(days, `rollout-${n}.jsonl`), JSON.stringify({ type: "session_meta", payload: { cwd } }) + "\n");
    put(1, join(w.root, "home-ann/jobs/7-a/repo")); assert.equal(donorActive("codex", Date.now() - 60_000), false);
    put(2, "/Users/someone/work"); assert.equal(donorActive("codex", Date.now() - 60_000), true); assert.equal(donorActive("codex", Date.now() + 60_000), false);
  } finally { for (const k of ["CODEX_HOME", "TOKENHERO_HOME", "TMPDIR"]) { if (keep[k] === undefined) delete process.env[k]; else process.env[k] = keep[k]; } }
});

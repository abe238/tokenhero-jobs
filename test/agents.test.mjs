// Which agent does the work, and a whole job with Pi. pi-tools.mjs and the sandbox are the real ones here, the model is a stand-in.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { here, scene } from "../fakes/world.mjs";

const none = "/does/not/exist", only = { TOKENHERO_CLAUDE: none, TOKENHERO_CODEX: none, TOKENHERO_PI: none, CLAUDECODE: "", CODEX_THREAD_ID: "", PI_CODING_AGENT: "", OPENCODE: "" };
const pi = (w, more = {}) => { const f = join(w.root, "bin/fake-pi"); writeFileSync(f, `#!/bin/sh\n${Object.entries(more).map(([k, v]) => `export ${k}='${v}'\n`).join("")}exec "${process.execPath}" "${join(here, "fake-pi.mjs")}" "$@"\n`, { mode: 0o755 }); return f; };
const settings = (w, who = "eve") => JSON.parse(readFileSync(join(w.root, `home-${who}/config.json`), "utf8"));
const use = (w, who) => { const h = join(w.root, "home-" + who); mkdirSync(h, { recursive: true }); writeFileSync(join(h, "config.json"), JSON.stringify({ jobs_repo: "hero/jobs", agent: "pi", max_job_minutes: 1 })); };

const writeFresh = (w) => { const h = join(w.root, "home-eve"); mkdirSync(h, { recursive: true }); writeFileSync(join(h, "config.json"), JSON.stringify({ jobs_repo: "hero/jobs" })); };

scene("setup finds the agent by itself", (w) => {
  const HOME = join(w.root, "person"), base = { ...only, HOME, CLAUDE_CONFIG_DIR: join(HOME, ".claude") }, setup = (env, ...a) => w.th("eve", ["setup", ...a], { ...base, ...env }); mkdirSync(HOME);
  let r = setup({}); assert.equal(r.code, 1); assert.match(r.out, /needs Claude Code, Codex or Pi on this computer/); assert.ok(!existsSync(join(HOME, ".agents")), "nothing is written when there is no agent");
  assert.match(setup({ OPENCODE: "1" }).out, /can't do jobs with OpenCode yet/);
  const claude = join(w.root, "bin/agent"), both = { TOKENHERO_CLAUDE: claude, TOKENHERO_PI: pi(w) };
  r = setup({ TOKENHERO_PI: pi(w) }); assert.match(r.out, /Your Pi will do the work/, r.out); assert.equal(settings(w).agent, "pi"); assert.doesNotMatch(r.out, /You also have/);
  if (process.platform === "darwin") {
    r = setup(both); assert.match(r.out, /Your Pi will do the work/, "a plain setup keeps the one from before"); const fresh = () => rmSync(join(w.root, "home-eve"), { recursive: true }); fresh(); writeFresh(w);
    r = setup(both); assert.match(r.out, /Your Claude Code will do the work/, r.out); assert.match(r.out, /You also have Pi\. To use that one: .*--agent pi/);
    fresh(); writeFresh(w); r = setup({ ...both, PI_CODING_AGENT: "true" }); assert.match(r.out, /Your Pi will do the work/); assert.match(r.out, /You also have Claude Code/);
    const out = { ...both, TOKENHERO_PI: pi(w, { FAKE_PI_OUT: "1" }), PI_CODING_AGENT: "true" };
    r = setup(out); assert.match(r.out, /can't work yet/, r.out); assert.equal(settings(w).agent, "pi", "the one chosen before stays, also when it is signed out"); assert.match(r.out, /You also have Claude Code/);
    fresh(); writeFresh(w); r = setup({ ...both, TOKENHERO_PI: pi(w, { FAKE_PI_OUT: "1" }), PI_CODING_AGENT: "true" }); assert.match(r.out, /Your Claude Code will do the work/, "the one that isn't signed in to a plan is passed over");
  }
  writeFileSync(join(w.root, "home-eve/config.json"), JSON.stringify({ jobs_repo: "hero/jobs", agent: "claude", model: "sonnet" }));
  pi(w); r = setup(both, "--agent", "pi"); assert.match(r.out, /Your Pi will/); assert.equal(settings(w).model, null, "a model of the other agent isn't kept");
  r = setup({ TOKENHERO_PI: pi(w, { FAKE_PI_OUT: "1" }) }); assert.match(r.out, /can't work yet/); assert.match(r.out, /type \/login/); assert.doesNotMatch(r.out, /Ready/);
  r = setup({ TOKENHERO_PI: pi(w, { FAKE_PI_OUT: "1" }) }, "--agent", "pi"); assert.match(r.out, /can't work yet/, "also when it was named"); assert.doesNotMatch(r.out, /Ready/);
  w.th("eve", ["set", "model", "gpt-6.2-sol"], base); assert.match(w.th("eve", ["set", "agent", "codex"], base).out, /agent is now "codex"/); assert.equal(settings(w).agent, "codex"); assert.equal(settings(w).model, null, "a model of the other agent isn't kept");
  r = w.th("eve", ["set", "agent", '["pi"]'], base); assert.equal(r.code, 1); assert.equal(settings(w).agent, "codex");
  for (const a of [["--agent", "opencode"], ["--agent"], ["--agent", "constructor"]]) { r = setup(both, ...a); assert.equal(r.code, 1); assert.match(r.out, /works with Claude Code, Codex or Pi/); }
  assert.match(setup({ TOKENHERO_CLAUDE: claude }, "--agent", "pi").out, /Pi is not on this computer/);
});
scene("a whole job with Pi, in TokenHero's own sandbox", (w) => {
  for (const who of ["ann", "bob", "cy"]) use(w, who); const env = { ...only, TOKENHERO_PI: pi(w) };
  let r = w.th("ann", ["run", "--job", "7"], env); assert.equal(w.job().phase, "checking", r.out); const b = w.job().build; assert.equal(b.proof.proven, true); assert.equal(b.agent, "pi"); assert.equal(b.model, "gpt-6.2-sol"); assert.equal(b.tokens, 1500);
  for (const who of ["bob", "cy"]) { r = w.th(who, ["run", "--job", "7"], env); assert.match(r.out, /Check passed/, r.out); }
  r = w.th("ann", ["send", "7"], env); assert.equal(r.code, 0, r.out); const pr = w.read().repos["maker/app"].pulls[0]; assert.match(pr.body, /Pi/); assert.match(pr.body, /provider=openai/);
});
scene("Pi stops at the reserve, and starts nothing that isn't the plan", (w) => {
  use(w, "ann"); const run = (more) => w.th("ann", ["run", "--job", "7"], { ...only, TOKENHERO_POLL_MS: "200", TOKENHERO_PI: pi(w, more) });
  const t = Date.now(); assert.match(run({ FAKE_AGENT: "over-reserve" }).out, /donor keeps/); assert.ok(Date.now() - t < 30_000); assert.equal(w.job().phase, "open");
  for (const more of [{ FAKE_PI_PROVIDER: "openrouter" }, { FAKE_PI_TOOL: "write" }]) { const n = w.job().timeline.length; assert.match(run(more).out, /did not report how much/); assert.equal(w.job().timeline.length, n, "nothing is claimed"); }
});
scene("a check doesn't count when Pi fails after its report", (w) => {
  for (const who of ["ann", "bob"]) use(w, who); const run = (who, more) => w.th(who, ["run", "--job", "7"], { ...only, TOKENHERO_PI: pi(w, more) });
  assert.equal(run("ann").code, 0); assert.equal(w.job().phase, "checking");
  for (const end of ["error", "aborted", "length"]) { const r = run("bob", { FAKE_PI_AFTER: end }); assert.doesNotMatch(r.out, /Check passed/, end); assert.equal(w.job().phase, "checking", end); }
  const r = run("bob", { FAKE_PI_AFTER: "report" }); assert.match(r.out, /Check passed/, r.out); assert.doesNotMatch(JSON.stringify(w.job()), /Another one/, "the first report is the one that counts");
});

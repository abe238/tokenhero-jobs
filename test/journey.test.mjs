import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BIN, scene } from "../fakes/world.mjs";

scene("from a request to a pull request, with three different people", (w) => {
  const seen = join(w.root, "seen.json");
  let r = w.th("ann", ["run", "--job", "7"], { FAKE_AGENT: "good", FAKE_SEEN: seen }); assert.equal(r.code, 0, r.out);
  assert.equal(w.job().phase, "checking", r.out); assert.equal(w.job().build.proof.proven, true); assert.equal(w.job().build.tokens, 2000);
  assert.equal(w.job().build.repo, "ann/app"); assert.equal(JSON.parse(readFileSync(seen)).key, null); // no paid key reaches the agent
  assert.equal(w.read().repos["maker/app"].pulls.length, 0); // nothing reaches the maintainer before the checks
  r = w.th("ann", ["run", "--job", "7"], { FAKE_AGENT: "good" }); assert.match(r.out, /no job for you/);
  assert.notEqual(w.th("ann", ["send", "7"]).code, 0);
  for (const who of ["bob", "cy"]) { r = w.th(who, ["run", "--job", "7"]); assert.match(r.out, /Check passed/, r.out); }
  assert.equal(w.job().phase, "ready"); assert.equal(w.read().repos["maker/app"].pulls.length, 0); // waits for ann's yes
  assert.notEqual(w.th("bob", ["send", "7"]).code, 0);
  r = w.th("ann", ["send", "7", "--preview"]); assert.match(r.out, /Fixes #3/); assert.equal(w.read().repos["maker/app"].pulls.length, 0);
  r = w.th("ann", ["send", "7"]); assert.equal(r.code, 0, r.out); const pr = w.read().repos["maker/app"].pulls[0];
  assert.match(pr.head, /^ann:tokenhero\/7-/); assert.match(pr.body, /AI disclosure/); assert.match(pr.body, /I found this request through \[tokenhero\.org\]\(https:\/\/tokenhero\.org\)\. An AI wrote this fix with my spare tokens\.\n\nagents-contributing: v1[^\n]*$/); assert.ok(!/would have lost/.test(pr.body)); assert.ok(!/@someone/.test(pr.body)); assert.equal(w.job().phase, "sent");
  assert.notEqual(w.th("ann", ["send", "7"]).code, 0); assert.equal(w.read().repos["maker/app"].pulls.length, 1);
});
scene("someone with Claude alone can finish a practice job, and the two checks use different models", (w) => {
  const run = (more = {}) => w.th("cy", ["run", "--job", "7"], { FAKE_AGENT: "good", ...more }), models = () => w.job().checks.map((c) => c.model);
  let r = run(); assert.equal(w.job().phase, "checking", r.out);
  r = run(); assert.deepEqual(models(), ["sonnet"], r.out); assert.equal(w.job().phase, "checking", "one check is not enough");
  r = run(); assert.deepEqual(models(), ["sonnet", "opus"], r.out); assert.equal(w.job().phase, "ready");
  assert.equal(JSON.parse(readFileSync(join(w.root, "home-cy", "config.json"), "utf8")).model, undefined, "their own choice stays");
}, ["request", "approved", "practice"]);
scene("a branch changed after the checks can't be sent", (w) => {
  w.th("ann", ["run", "--job", "7"], { FAKE_AGENT: "good" }); w.th("bob", ["run", "--job", "7"]); w.th("cy", ["run", "--job", "7"]); const b = w.job().build;
  spawnSync("git", ["-C", join(w.root, "ann/app.git"), "update-ref", `refs/heads/${b.branch}`, b.base]); const r = w.th("ann", ["send", "7"]); assert.match(r.out, /changed after it was checked/); assert.equal(w.read().repos["maker/app"].pulls.length, 0);
});
scene("a checker can set an old problem aside with a reason, and the maintainer reads it", (w) => {
  w.th("ann", ["run", "--job", "7"], { FAKE_AGENT: "good" }); w.th("bob", ["run", "--job", "7"], { FAKE_AGENT: "aside" }); w.th("cy", ["run", "--job", "7"]);
  assert.equal(w.job().phase, "ready"); assert.match(w.job().checks[0].aside[0], /Set aside: it does the same on base/);
  const r = w.th("ann", ["send", "7", "--preview"]); assert.match(r.out, /set aside by the checkers/); assert.match(r.out, /hi\(null\) crashed before/);
  assert.match(w.read().repos["hero/jobs"].issues[7].log.map((c) => c.body).join("\n"), /Set aside, for the maintainer to know/);
});
for (const act of ["no-why", "minor"]) scene(`a problem blocks the change unless it was set aside with a reason (${act})`, (w) => {
  w.th("ann", ["run", "--job", "7"], { FAKE_AGENT: "good" }); const r = w.th("bob", ["run", "--job", "7"], { FAKE_AGENT: act });
  assert.match(r.out, /Check failed/); assert.equal(w.job().phase, "open"); assert.match(w.job().lessons.at(-1).text, /hi\(/);
});
scene("anyone can be set up and look at jobs, and show says who asked", (w) => {
  let r = w.th("eve", ["jobs"]); assert.equal(r.code, 0, r.out); assert.match(r.out, /open to everyone yet/);
  r = w.th("eve", ["show", "7"]); assert.equal(r.code, 0, r.out); assert.match(r.out, /Who needs it: A clinic/); assert.match(r.out, /Names print wrong/); assert.equal(w.job().phase, "open", "looking takes nothing");
  assert.notEqual(w.th("eve", ["show", "x"]).code, 0);
});
scene("setup works from its own folder, without a terminal, and leaves a starter that runs", (w) => {
  const home = join(w.root, "someone"), hero = join(home, ".tokenhero"), app = join(hero, "app"); mkdirSync(app, { recursive: true }); for (const f of ["bin", "lib", "skill", "package.json"]) cpSync(join(BIN, "../..", f), join(app, f), { recursive: true });
  const env = { ...w.environ("eve"), HOME: home }; delete env.CLAUDE_CONFIG_DIR;
  writeFileSync(join(hero, "config.json"), JSON.stringify({ jobs_repo: "hero/jobs" }));
  symlinkSync(home, join(w.root, "link")); // the same folder under another name must not be taken for a different copy and wiped
  for (const h of [hero, join(w.root, "link", ".tokenhero")]) { const r = spawnSync(process.execPath, [join(app, "bin/tokenhero.mjs"), "setup", "--agent", "claude"], { env: { ...env, TOKENHERO_HOME: h }, encoding: "utf8", input: "" }); assert.equal(r.status, 0, r.stdout + r.stderr); assert.match(r.stdout, /Ready/); assert.ok(existsSync(join(app, "bin/tokenhero.mjs"))); }
  assert.match(readFileSync(join(home, ".claude/skills/tokenhero/SKILL.md"), "utf8"), /screen --json/);
  // Setting it up again, as after an update, keeps what they chose
  writeFileSync(join(hero, "config.json"), JSON.stringify({ jobs_repo: "hero/jobs", agent: "codex", reserve_pct: 40 }));
  const again = spawnSync(process.execPath, [join(app, "bin/tokenhero.mjs"), "setup"], { env: { ...env, TOKENHERO_HOME: hero, TOKENHERO_CLAUDE: "/usr/bin/true", TOKENHERO_CODEX: "/usr/bin/true" }, encoding: "utf8", input: "" }); assert.equal(again.status, 0, again.stdout + again.stderr);
  assert.deepEqual(JSON.parse(readFileSync(join(hero, "config.json"), "utf8")), { jobs_repo: "hero/jobs", agent: "codex", reserve_pct: 40 });
  const before = readFileSync(join(hero, "config.json"), "utf8"), other = spawnSync(process.execPath, [join(app, "bin/tokenhero.mjs"), "setup", "--agent", "claude"], { env: { ...env, TOKENHERO_HOME: hero, TOKENHERO_CLAUDE: "/usr/bin/false" }, encoding: "utf8", input: "" }); assert.notEqual(other.status, 0); assert.match(other.stdout + other.stderr, /You chose Claude Code, and it does not start[^\n]*Nothing was changed/); assert.equal(readFileSync(join(hero, "config.json"), "utf8"), before);
  const gone = spawnSync(process.execPath, [join(app, "bin/tokenhero.mjs"), "setup"], { env: { ...env, TOKENHERO_HOME: hero, TOKENHERO_CODEX: "/usr/bin/false" }, encoding: "utf8", input: "" }); assert.notEqual(gone.status, 0); assert.match(gone.stdout + gone.stderr, /You chose Codex, and it does not start[^\n]*--agent claude/); assert.equal(JSON.parse(readFileSync(join(hero, "config.json"), "utf8")).agent, "codex");
  writeFileSync(join(hero, "config.json"), JSON.stringify({ jobs_repo: "hero/jobs", agent: "codex", model: "gpt-x" })); // another agent can't use this one's model
  spawnSync(process.execPath, [join(app, "bin/tokenhero.mjs"), "setup", "--agent", "claude"], { env: { ...env, TOKENHERO_HOME: hero }, encoding: "utf8", input: "" }); assert.deepEqual(JSON.parse(readFileSync(join(hero, "config.json"), "utf8")), { jobs_repo: "hero/jobs", agent: "claude", model: null });
  const r = spawnSync(join(hero, "bin/tokenhero"), ["--version"], { env, encoding: "utf8" }); assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /^\d/);
});
scene("someone who is not signed in to GitHub is told how, in one sentence", (w) => {
  for (const c of [["setup", "--agent", "claude"], ["jobs"], ["show", "7"]]) { const r = w.th("eve", c, { FAKE_SIGNED_OUT: "1" }); assert.equal(r.code, 1); assert.match(r.out, /not signed in to GitHub yet\. Run this first: \S+tokenhero gh auth login --web/); assert.ok(!/failed|gh api/.test(r.out), r.out); }
});

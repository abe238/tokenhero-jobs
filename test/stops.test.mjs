import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BIN, scene } from "../fakes/world.mjs";

scene("a crashed agent hands the job back without blaming it", (w) => { w.th("ann", ["run", "--job", "7"], { FAKE_AGENT: "crash" }); assert.equal(w.job().phase, "open"); assert.equal(w.job().attempts, 0); });
scene("an agent that reaches the reserve is stopped", (w) => { const t = Date.now(), r = w.th("ann", ["run", "--job", "7"], { FAKE_AGENT: "over-reserve" }); assert.match(r.out, /donor keeps/); assert.ok(Date.now() - t < 30_000); assert.equal(w.job().phase, "open"); });
scene("the next agent gets the lesson from a failed check", (w) => {
  w.th("ann", ["run", "--job", "7"], { FAKE_AGENT: "good" }); w.th("bob", ["run", "--job", "7"], { FAKE_AGENT: "reject" }); assert.equal(w.job().phase, "open");
  const seen = join(w.root, "s.json"); w.th("cy", ["run", "--job", "7"], { FAKE_AGENT: "good", FAKE_SEEN: seen }); assert.match(JSON.parse(readFileSync(seen)).job.lessons[0], /empty names/); assert.equal(w.job().phase, "checking");
});
scene("nothing starts when it should not", (w) => {
  assert.match(w.th("ann", ["run", "--job", "7"], { FAKE_HOURS: 140 }).out, /in case you still need it/); assert.match(w.th("ann", ["run", "--job", "7", "--force"], { FAKE_USED: 93 }).out, /you keep/); assert.match(w.th("ann", ["run", "--job", "7", "--force"], { FAKE_PAID: "1" }).out, /cost money/);
  w.th("ann", ["pause"]); assert.match(w.th("ann", ["run", "--job", "7", "--force"]).out, /paused/); assert.equal(w.read().repos["hero/jobs"].issues[7].log.length, 1);
});
scene("a maintainer who takes back the label, or has enough, gets nothing", (w) => {
  let d = w.read(); d.repos["maker/app"].pulls.push({ number: 1, state: "open", body: "agents-contributing: v1 x" }); w.write(d); assert.match(w.th("ann", ["run", "--job", "7"]).out, /as many agent pull requests/);
  d = w.read(); d.repos["maker/app"].pulls = []; d.repos["maker/app"].issues[3].labels = []; w.write(d); assert.match(w.th("ann", ["run", "--job", "7"]).out, /has not put the/); assert.equal(w.job().phase, "open");
});
scene("a maintainer who takes back the label while the project is set up is heard before the agent starts", (w) => {
  const back = () => { const d = w.read(); d.repos["maker/app"].issues[3].labels = [{ name: label }]; w.write(d); }, label = w.read().repos["maker/app"].issues[3].labels[0].name;
  const during = (who) => { const d = w.read(); d.unlabel_on_comment = true; w.write(d); return w.th(who, ["run", "--job", "7"], { FAKE_AGENT: "good" }); };
  let r = during("ann"); assert.match(r.out, /Handed back.*has not put the/, r.out); assert.equal(w.job().phase, "open"); assert.equal(w.job().build, null);
  back(); r = w.th("ann", ["run", "--job", "7"], { FAKE_AGENT: "good" }); assert.equal(w.job().phase, "checking", r.out);
  r = during("bob"); assert.match(r.out, /Handed back.*has not put the/, r.out); assert.equal(w.job().checks.length, 0);
});
scene("two donors at once: one works, one steps aside", (w) => {
  const d = w.read(); d.before_comment = { body: 'x <!-- tokenhero {"type":"claim","kind":"build","run":"zz","hours":3,"agent":"codex"} -->', user: { login: "bob", id: 2 }, author_association: "NONE" }; w.write(d);
  const r = w.th("ann", ["run", "--job", "7"], { FAKE_AGENT: "good" }); assert.match(r.out, /took it first/); assert.equal(w.job().lease.by, "bob"); assert.ok(!existsSync(join(w.root, "ann/app.git")));
});
scene("a pause during a job stops the next one, and so does a new allowance", (w) => {
  const config = join(w.root, "home-ann/config.json");
  assert.match(w.th("ann", ["run", "--scheduled"], { FAKE_AGENT: "good", FAKE_PAUSE: config }).out, /paused TokenHero, so it stops/);
  assert.match(w.th("bob", ["run", "--scheduled"], { FAKE_AGENT: "good", FAKE_RESET: "1" }).out, /allowance has reset/); assert.equal(w.job().checks.length, 1);
});
scene("Codex is stopped at the reserve too, and an old reading is not trusted", (w) => {
  const home = join(w.root, "home-ann"), codex = join(w.root, "codex"), days = join(codex, "sessions"); for (const d of [home, days]) mkdirSync(d, { recursive: true });
  writeFileSync(join(home, "config.json"), JSON.stringify({ jobs_repo: "hero/jobs", agent: "codex", max_job_minutes: 1 }));
  const say = (used) => JSON.stringify({ payload: { rate_limits: { primary: { used_percent: used, window_minutes: 10080, resets_at: Math.floor(Date.now() / 1000) + 18000 } } } });
  const old = join(days, "rollout-old.jsonl"); writeFileSync(old, say(40)); utimesSync(old, new Date(Date.now() - 72e5), new Date(Date.now() - 72e5));
  const bin = join(w.root, "bin/codex"), env = { TOKENHERO_CODEX: bin, CODEX_HOME: codex, TOKENHERO_POLL_MS: "200" };
  writeFileSync(bin, "#!/bin/sh\nexit 1\n", { mode: 0o755 }); assert.match(w.th("ann", ["run", "--job", "7"], env).out, /did not report how much/); assert.equal(w.job().timeline.length, 2);
  writeFileSync(bin, `#!/bin/sh\ncase "$*" in *--output-schema*) echo '{"type":"thread.started","thread_id":"t-1"}'; echo '${say(96)}' > "$CODEX_HOME/sessions/rollout-t-1.jsonl"; sleep 50;; *) echo '${say(50)}' > "$CODEX_HOME/sessions/rollout-now.jsonl";; esac\n`, { mode: 0o755 });
  const t = Date.now(), r = w.th("ann", ["run", "--job", "7"], env); assert.match(r.out, /donor keeps/); assert.ok(Date.now() - t < 30_000); assert.equal(w.job().phase, "open");
});
scene("a lock left empty by a crash does not block work for good", (w) => {
  const home = join(w.root, "home-ann"), f = join(home, "running.pid"); mkdirSync(home, { recursive: true }); writeFileSync(f, "");
  assert.match(w.th("ann", ["run", "--job", "7"]).out, /already working/); utimesSync(f, new Date(Date.now() - 6e4), new Date(Date.now() - 6e4)); assert.match(w.th("ann", ["run", "--job", "7"], { FAKE_HOURS: 140 }).out, /in case you still need it/);
});
scene("nothing starts until the donor picks a job", (w) => {
  const r = w.th("ann", ["run", "--force"], { FAKE_AGENT: "good" }); assert.match(r.out, /^7  build  /m); assert.match(r.out, /Pick one/); assert.equal(w.job().phase, "open"); assert.equal(w.job().timeline.filter((e) => e.type === "claim").length, 0);
  assert.notEqual(w.th("ann", ["run", "--job"], { FAKE_AGENT: "good" }).code, 0); assert.equal(w.job().phase, "open");
});
scene("a build whose branch is gone goes back to the queue", (w) => {
  w.th("ann", ["run", "--job", "7"], { FAKE_AGENT: "good" }); const g = join(w.root, "ann/app.git"), b = w.job().build.branch; spawnSync("git", ["-C", g, "update-ref", "-d", `refs/heads/${b}`]);
  w.th("bob", ["run", "--job", "7"], { FAKE_AGENT: "good" }); assert.equal(w.job().phase, "open"); assert.match(w.job().lessons[0].text, /no longer holds/);
});
scene("someone who may push to a project that isn't theirs still works on their own copy", (w) => {
  const d = w.read(); d.pushers = ["ann"]; w.write(d); const r = w.th("ann", ["run", "--job", "7"], { FAKE_AGENT: "good" }); assert.equal(w.job().build?.repo, "ann/app", r.out);
});
scene("a job handed back does not come straight back to the same person, unless they ask for it", (w) => {
  w.th("ann", ["run", "--job", "7"], { FAKE_AGENT: "crash" }); const n = w.job().timeline.length; assert.match(w.th("ann", ["run", "--scheduled"], { FAKE_AGENT: "good" }).out, /no job for you/); assert.equal(w.job().timeline.length, n);
  w.th("ann", ["run", "--job", "7"], { FAKE_AGENT: "good" }); assert.equal(w.job().phase, "checking");
});

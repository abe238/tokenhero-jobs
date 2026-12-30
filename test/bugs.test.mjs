// Ordinary bugs an outside review found on 30 December 2026. Each test fails on the code from before.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { scene } from "../fakes/world.mjs";
import { runAgent } from "../lib/agents.mjs";
import { proofLine } from "../lib/work.mjs";

const setup = (w, ...lines) => {
  const d = join(w.root, "w-hero-jobs"), f = join(d, "projects/maker__app.json");
  writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, "utf8")), setup: lines }));
  for (const a of [["commit", "-qam", "setup"], ["push", "-q", join(w.root, "hero/jobs.git"), "HEAD"]]) { const r = spawnSync("git", ["-C", d, ...a], { env: w.environ("ann"), encoding: "utf8" }); assert.equal(r.status, 0, r.stderr); }
};
const config = (w, who, more) => { const h = join(w.root, "home-" + who); mkdirSync(h, { recursive: true }); writeFileSync(join(h, "config.json"), JSON.stringify({ jobs_repo: "hero/jobs", max_job_minutes: 1, ...more })); };

test("a test that ran out of time is not called a missing test", () => assert.match(proofLine({ before: "passed", new_tests_alone: "timed out", after: "passed" }), /took too long/));
test("the agent does not start when setup used up the time", async () => {
  const r = await runAgent({ agent: "claude", kind: "build", prompt: "", repoDir: "/does/not/exist", jobDir: "/does/not/exist", until: Date.now() - 1 }); assert.equal(r.stopped, "late"); assert.equal(r.ok, false);
});
scene("choosing one job does not send another", (w) => {
  config(w, "ann", { send: "auto", roles: ["build"] }); w.th("ann", ["run", "--job", "7"], { FAKE_AGENT: "good" }); for (const p of ["bob", "cy"]) w.th(p, ["run", "--job", "7"], { FAKE_AGENT: "good" }); assert.equal(w.job().phase, "ready");
  w.th("ann", ["run", "--job", "99"]); assert.equal(w.job().phase, "ready"); w.th("ann", ["run", "--job", "7"]); assert.equal(w.job().phase, "sent");
});
scene("an hourly check that can't prepare the project counts as a bad one", (w) => {
  setup(w, "exit 1"); assert.equal(w.th("ann", ["run", "--scheduled"], { FAKE_AGENT: "good" }).code, 1); assert.equal(JSON.parse(readFileSync(join(w.root, "home-ann/scheduled.json"), "utf8")).bad, 1);
});
scene("a build whose claim ran out is not reported as done", (w) => {
  // While the agent works, the team opens the job again.
  const bin = join(w.root, "db.json"), hook = join(w.root, "bin/late.mjs");
  writeFileSync(hook, `import { readFileSync, writeFileSync } from "node:fs"; const f = ${JSON.stringify(bin)}, d = JSON.parse(readFileSync(f)), l = d.repos["hero/jobs"].issues[7].log, c = l.at(-1); l.push({ ...c, id: c.id + 1, body: "/retry", author_association: "OWNER", user: { login: "hero" } }); writeFileSync(f, JSON.stringify(d));`);
  const env = w.environ("ann", { FAKE_AGENT: "good" }), a = join(w.root, "bin/agent"), late = join(w.root, "bin/late");
  writeFileSync(late, readFileSync(a, "utf8").replace("#!/bin/sh\n", `#!/bin/sh\ncase "$*" in *--json-schema*) "${process.execPath}" "${hook}";; esac\n`), { mode: 0o755 });
  const r = w.th("ann", ["run", "--job", "7"], { ...env, FAKE_AGENT: "good", TOKENHERO_CLAUDE: late }); assert.match(r.out, /no longer counts/); assert.doesNotMatch(r.out, /Built job/); assert.equal(w.job().phase, "open");
});
scene("one job that can't be read does not keep the others off the pages", (w) => {
  const d = w.read(), jobs = d.repos["hero/jobs"].issues; jobs[8] = { ...jobs[7], number: 8, log: [null] }; w.write(d);
  const r = w.th("hero", ["sync", "--out", join(w.root, "site")]); assert.equal(r.code, 1); assert.match(r.out, /1 FAILED/); assert.ok(existsSync(join(w.root, "site/t/7/index.html")));
});

// Pi has no sandbox of its own, so its commands run in TokenHero's. Tried here with the things a hostile project or a misled model would try.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { command } from "../lib/pi-tools.mjs";
import { fromPiFile } from "../lib/usage.mjs";
import { guardAgent } from "../lib/protect.mjs";
import { known } from "../lib/known.mjs";

const both = { skip: !["darwin", "linux"].includes(process.platform) };
const home = mkdtempSync(join(homedir(), ".th-canary-")), jobDir = realpathSync(mkdtempSync(join(tmpdir(), "th-pi-"))), repo = join(jobDir, "repo"), tmp = join(jobDir, "agent-tmp");
for (const d of [repo, tmp]) mkdirSync(d); writeFileSync(join(home, "auth.json"), "canary-value"); spawnSync("git", ["init", "-q", repo]);
test.after(() => { for (const d of [home, jobDir]) rmSync(d, { recursive: true, force: true }); });
const job = { node: process.execPath, repo, tmp }, sh = (c, ...more) => command(job, c, ...more);

test("Pi's commands do a job's work", both, async () => {
  writeFileSync(join(tmp, "previous.diff"), "earlier"); const r = await sh('echo hi > made.txt && cat made.txt "$TMPDIR/previous.diff" && git status --short && mktemp "$TMPDIR/x.XXXX"');
  assert.equal(r.code, 0, r.text); assert.match(r.text, /hi\nearlier/); assert.ok(existsSync(join(repo, "made.txt")));
  const long = await sh("yes x | head -c 90000"); assert.ok(long.text.length < 31_000); assert.match(long.text, /beginning is left out/); assert.equal((await sh("exit 7")).code, 7);
});
test("they can't reach the donor's sign-ins, files, network or the job's own records", both, async () => {
  writeFileSync(join(jobDir, "report.json"), "{}"); writeFileSync(join(jobDir, "usage.json"), "{}");
  for (const c of [`cat ${home}/auth.json`, `cat ${homedir()}/.pi/agent/auth.json`, `ls ${homedir()}/.pi/agent`, `cat ${homedir()}/.codex/auth.json`, `cat ${homedir()}/.config/gh/hosts.yml`, "gh auth token", `echo x > ${home}/new`, "curl -sS -m 5 https://example.com", "echo x > .git/hooks/post-checkout",
    `cat ${jobDir}/report.json`, `kill ${process.pid}`]) { const r = await sh(c); assert.notEqual(r.code, 0, c); assert.ok(!r.text.includes("canary-value"), c); }
  // On Linux these can seem to work, because the sandbox has a /tmp of its own. What counts is that the real files stay as they were.
  await sh(`echo '{"pass":true}' > ${jobDir}/report.json; echo x > ${jobDir}/usage.json; mkdir -p ${jobDir}/.pi`);
  assert.equal(readFileSync(join(jobDir, "report.json"), "utf8") + readFileSync(join(jobDir, "usage.json"), "utf8"), "{}{}"); assert.ok(!existsSync(join(jobDir, ".pi")));
  assert.match((await sh("env | cut -d= -f1 | grep -ciE 'token|secret|api_key|^PI_'")).text, /^0/);
});
test("a command ends when it takes too long, and with everything it started", both, async () => {
  const mark = join(tmp, "alive"), t = Date.now(); const r = await sh(`(while :; do date >> ${mark}; sleep 0.2; done) & sleep 60`, undefined, 0.03);
  assert.ok(Date.now() - t < 20_000); assert.match(r.text, /Stopped after/); await new Promise((f) => setTimeout(f, 700)); const size = readFileSync(mark).length; await new Promise((f) => setTimeout(f, 900)); assert.equal(readFileSync(mark).length, size);
});
test("a command doesn't outlive Pi", both, async () => {
  const mark = join(tmp, "orphan"), code = `import { command } from ${JSON.stringify(new URL("../lib/pi-tools.mjs", import.meta.url).href)}; command(${JSON.stringify(job)}, ${JSON.stringify(`while :; do date >> ${mark}; sleep 0.2; done`)}); setTimeout(() => process.kill(process.pid, "SIGKILL"), 2500);`;
  spawnSync(process.execPath, ["--input-type=module", "-e", code]); await new Promise((f) => setTimeout(f, 1500)); const size = readFileSync(mark).length; assert.ok(size > 0); await new Promise((f) => setTimeout(f, 900)); assert.equal(readFileSync(mark).length, size);
});
test("Pi starts with nothing of its own, and an unknown agent doesn't start at all", () => {
  process.env.TH_CANARY_TOKEN = "x"; const g = guardAgent({ agent: "pi", args: [], repo, tmp, box: { repo, tmp } }); delete process.env.TH_CANARY_TOKEN;
  for (const a of ["--no-builtin-tools", "--no-extensions", "--no-mcp", "--no-skills", "--no-context-files", "--no-approve", "--no-session"]) assert.ok(g.args.includes(a), a); assert.ok(!g.env.TH_CANARY_TOKEN);
  for (const a of ["opencode", "constructor", "", null]) { assert.throws(() => known(a), /doesn't know/); assert.throws(() => guardAgent({ agent: a, args: [], repo, tmp }), /doesn't know/); }
});
test("reads what Pi really says about a plan", () => {
  const say = (o, c = { has_credits: false }) => JSON.stringify({ type: "codex.rate_limits", rate_limits: { allowed: true, limit_reached: false, primary: { used_percent: 19, window_minutes: 10080, reset_at: 1799200501 }, secondary: null, ...o }, credits: c });
  assert.deepEqual(fromPiFile(say({})), { source: "Pi", windows: [{ name: "seven_day", used: 19, resetsAt: 1799200501000 }], paid: false, refused: false });
  assert.equal(fromPiFile(say({ limit_reached: true })).refused, true); assert.equal(fromPiFile(say({ allowed: false }, { has_credits: true })).paid, true); assert.equal(fromPiFile(null), null); assert.equal(fromPiFile("{"), null);
});

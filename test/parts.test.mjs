import test from "node:test";
import assert from "node:assert/strict";
import { decide, learnBurn } from "../lib/decide.mjs";
import { fromClaudeStream, fromCodexSession } from "../lib/usage.mjs";
import { DEFAULTS, configProblems } from "../lib/config.mjs";
import { sameModel, decode, encode, fold as read } from "../lib/state.mjs";
import { parseConsent, rulesFrom } from "../lib/project.mjs";
import { outOfBounds } from "../lib/policy.mjs";
import { calm } from "../lib/text.mjs";
import { ring, jobPage } from "../lib/trail.mjs";
import { plist } from "../lib/schedule.mjs";

const H = 3_600_000, NOW = Date.UTC(2026, 11, 30, 12);
const week = (used, hours, more = []) => ({ source: "x", paid: false, refused: false, windows: [{ name: "seven_day", used, resetsAt: NOW + hours * H }, ...more] });
const code = (r, c = {}) => decide(r, { ...DEFAULTS, ...c }, NOW).code;

test("when to spend: near the reset, with something to spare, and never money", () => {
  assert.equal(code(week(50, 140)), "early");
  assert.equal(code(week(50, 10)), "go");
  assert.equal(code(week(95, 10)), "reserve");
  assert.equal(code(week(90, 10)), "reserve");
  assert.equal(code(week(95, 2), { reserve_pct: 0 }), "go");
  assert.equal(code(week(50, 0.2)), "too-late");
  assert.equal(code(week(50, -1)), "stale");
  assert.equal(code({ ...week(50, 10), paid: true }), "paid");
  assert.equal(code({ ...week(50, 10), refused: true }), "limit");
  assert.equal(code(week(50, 10), { paused: true }), "paused");
  assert.equal(code(week(50, 10), { window: "one_day" }), "no-window");
});
test("the start time follows how much is spare and how the plan limits it", () => {
  const start = (r, c = {}) => (r.windows[0].resetsAt - decide(r, { ...DEFAULTS, ...c }, NOW).startAt) / H;
  assert.ok(start(week(10, 140)) > start(week(70, 140)));
  const five = [{ name: "five_hour", used: 10, resetsAt: NOW + 2 * H }];
  assert.equal(start(week(50, 140, five)), 27); // 40% spare is five five-hour blocks, plus two hours
  assert.equal(start(week(50, 140), { start_hours: 6 }), 6);
  assert.equal(code(week(50, 10, [{ ...five[0], used: 97 }])), "short-window");
  assert.equal(code(week(50, 10, [{ ...five[0], used: 80 }])), "short-window"); assert.equal(code(week(50, 10, [{ ...five[0], used: 79 }])), "go"); // the last part stays free for the donor
  assert.equal(code(week(50, 1, [{ ...five[0], used: 100 }])), "short-window"); // it resets after the week does
});
test("burn rate moves toward what was measured, and ignores a reset in between", () => {
  assert.equal(learnBurn(DEFAULTS, week(10, 9), week(20, 9), 60), 5.8);
  assert.equal(learnBurn(DEFAULTS, week(90, 1), week(2, 168), 60), 4);
  assert.equal(learnBurn({ ...DEFAULTS, burn_pct_per_hour: 100 }, week(10, 9), week(80, 9), 5), 100);
});
test("reads what Claude Code and Codex really print", () => {
  const c = fromClaudeStream('noise\n{"type":"rate_limit_event","rate_limit_info":{"status":"allowed","resetsAt":1799136000,"rateLimitType":"seven_day","isUsingOverage":false,"unifiedWindows":{"seven_day":{"utilization":0.08,"resetsAt":1799136000,"status":"allowed"}}}}');
  assert.deepEqual(c.windows, [{ name: "seven_day", used: 8, resetsAt: 1799136000000 }]);
  const x = fromCodexSession('{"payload":{"rate_limits":{"primary":{"used_percent":12.0,"window_minutes":10080,"resets_at":1799200502},"secondary":null,"credits":{"has_credits":false}}}}');
  assert.deepEqual(x.windows, [{ name: "seven_day", used: 12, resetsAt: 1799200502000 }]);
  assert.equal(fromClaudeStream("nothing here"), null);
});
test("settings typed by hand are checked", () => {
  assert.deepEqual(configProblems(DEFAULTS), []);
  assert.equal(configProblems({ ...DEFAULTS, reserve_pct: "10", send: "always", agent: "x" }).length, 3);
});

const issue = (labels = ["request", "approved"]) => ({ number: 7, title: "T", html_url: "u", user: { login: "nora" }, created_at: "2026-12-30T00:00:00Z", labels, state: "open", body: "### Who needs this?\n\nA clinic\n\n### Issue in the project\n\nhttps://github.com/o/p/issues/3" });
const yes = (title) => ({ id: 0, user: { login: "hero", id: 4 }, author_association: "OWNER", created_at: "2026-12-30T00:30:00Z", updated_at: "2026-12-30T00:30:00Z", body: "ok " + encode({ type: "approved", title: title, request: { who: "A clinic", problem: "p", repo: "o/p", issue: 3 } }) });
const fold = (i, comments, now) => read(i, [yes(i.title), ...comments], now);
let n = 0; const T0 = Date.parse("2026-12-30T01:00:00Z");
const say = (by, e, min, more = {}) => { const at = new Date(T0 + min * 60_000).toISOString(); return { id: ++n, user: { login: by }, body: typeof e === "string" ? e : "text " + encode(e), created_at: at, updated_at: at, author_association: "NONE", ...more }; };
const team = { author_association: "OWNER" }, sha = "a".repeat(40);
const claim = (by, run, min, kind = "build", agent = "claude") => say(by, { type: "claim", kind, run, hours: 3, agent }, min);
const built = (by, run, min) => say(by, { type: "submitted", run, sha, base: sha, repo: "o/p", branch: "tokenhero/7-1", files: ["f"], lines: 3, tokens: 10, agent: "claude", proof: { proven: true, after: "passed" }, plain: "p", summary: "s" }, min);
const checked = (by, run, min, pass = true) => say(by, { type: "checked", run, sha, pass, plain: "ok", findings: [], agent: "claude", tokens: 5 }, min);
const at = (min) => T0 + min * 60_000;

test("a job goes from asked to helped", () => {
  const c = [claim("ann", "1", 0), built("ann", "1", 10), claim("bob", "2", 11, "check"), claim("cy", "3", 12, "check"), checked("bob", "2", 20), checked("cy", "3", 21), say("ann", { type: "sent", number: 9 }, 30),
    say("abe", { type: "merged", sha, by: "m", at: "2026-12-30T05:00:00Z" }, 40, team), say("abe", { type: "in-release", tag: "v1", url: "https://github.com/o/p/releases/v1" }, 50, team), say("nora", "/helped Friday report works", 60)];
  const phases = c.map((_, i) => fold(issue(), c.slice(0, i + 1), at(61)).phase);
  assert.deepEqual(phases, ["building", "checking", "checking", "checking", "checking", "ready", "sent", "merged", "released", "helped"]);
  assert.equal(fold(issue(), c, at(61)).helped.note, "Friday report works");
  assert.deepEqual(fold(issue(), [...c].reverse(), at(61)), fold(issue(), c, at(61)));
  const early = [...c.slice(0, 8), say("nora", "/helped early", 45), say("abe", { type: "in-release", tag: "v1", url: "u" }, 50, team)]; // she tried it before the release
  assert.equal(fold(issue(), early, at(61)).phase, "helped"); assert.equal(fold(issue(), early, at(61)).released.tag, "v1");
});
test("only one of two simultaneous claims wins", () => {
  const s = fold(issue(), [claim("ann", "1", 0), claim("bob", "2", 0)], at(1));
  assert.equal(s.lease.by, "ann"); assert.equal(s.ignored.length, 1);
});
test("a claim that runs out goes back to the queue, and late work is not accepted", () => {
  const c = [claim("ann", "1", 0), built("ann", "1", 200)];
  assert.equal(fold(issue(), c.slice(0, 1), at(179)).phase, "building");
  assert.equal(fold(issue(), c, at(201)).phase, "open");
  assert.equal(fold(issue(), [...c, claim("bob", "2", 202)], at(203)).lease.by, "bob");
});
test("a failed check sends it back with the lesson, and three failures stop it for a person", () => {
  const round = (i) => [claim("ann", `b${i}`, i * 20), built("ann", `b${i}`, i * 20 + 1), claim("bob", `c${i}`, i * 20 + 2, "check"), checked("bob", `c${i}`, i * 20 + 3, false)];
  const one = fold(issue(), round(0), at(5)); assert.equal(one.phase, "open"); assert.equal(one.lessons.length, 1);
  const three = [0, 1, 2].flatMap(round); assert.equal(fold(issue(), three, at(99)).phase, "stopped");
  assert.equal(fold(issue(), [...three, say("abe", "/retry", 70, team)], at(99)).phase, "open");
  assert.equal(fold(issue(), [...three, say("bob", "/retry", 70)], at(99)).phase, "stopped");
  const stuck = [claim("ann", "1", 0), built("ann", "1", 1)]; // the team can also free a job someone walked away from, and only the team
  assert.equal(fold(issue(), [...stuck, say("abe", "/retry", 2, team)], at(3)).phase, "open"); assert.equal(fold(issue(), [...stuck, say("ann", "/retry", 2)], at(3)).phase, "checking");
});
test("a check that ends after another one sent the change back still counts as a lesson, and changes nothing else", () => {
  const c = [claim("ann", "1", 0), built("ann", "1", 1), claim("bob", "2", 2, "check"), claim("cy", "3", 3, "check"), checked("bob", "2", 4, false), claim("ann", "4", 5), checked("cy", "3", 6, false), checked("cy", "3", 7, false)];
  const s = fold(issue(), c, at(8)); assert.equal(s.phase, "building"); assert.equal(s.lessons.length, 2); assert.equal(s.checks.length, 1); assert.equal(s.ignored.length, 1); assert.equal(s.attempts, 1);
});
test("nobody can skip a step or speak for someone else", () => {
  const base = [claim("ann", "1", 0), built("ann", "1", 1)], phase = (...x) => fold(issue(), [...base, ...x], at(30)).phase;
  assert.equal(fold(issue(), [...base, claim("ann", "2", 2, "check")], at(3)).checking.length, 0); // checking your own work
  assert.equal(phase(checked("eve", "9", 2), checked("eve", "8", 3)), "checking"); // no claim
  assert.equal(phase(say("eve", { type: "sent", number: 1 }, 2)), "checking");
  assert.equal(phase(say("eve", { type: "merged", sha, by: "x" }, 2)), "checking");
  assert.equal(fold(issue(), [claim("ann", "1", 0), built("eve", "1", 1)], at(2)).phase, "building");
  assert.equal(fold(issue(), [{ ...claim("ann", "1", 0), updated_at: "2026-12-31T00:00:00Z" }], at(2)).phase, "open"); // edited
  const two = [claim("bob", "2", 2, "check"), checked("bob", "2", 3), claim("bob", "3", 4, "check")]; assert.equal(fold(issue(), [...base, ...two], at(5)).checking.length, 0); // same person twice
  assert.equal(fold(issue(["request"]), base, at(2)).phase, "requested");
});
test("one person's two agents may check only in practice jobs", () => {
  const c = [claim("ann", "1", 0), built("ann", "1", 1), claim("ann", "2", 2, "check", "codex")];
  assert.equal(fold(issue(["request", "approved", "practice"]), c, at(3)).checking.length, 1);
});
test("in a practice job one model passes once, and a problem it finds always counts", () => {
  const ask = (run, min, model) => say("ann", { type: "claim", kind: "check", run, hours: 3, agent: "claude", model }, min), says = (run, min, model, pass) => say("ann", { type: "checked", run, sha, pass, agent: "claude", model, plain: "p", findings: pass ? [] : ["bad"] }, min);
  const all = [claim("ann", "1", 0), built("ann", "1", 1), ask("2", 2, "best"), ask("3", 3, "sonnet")], job = (...c) => fold(issue(["request", "approved", "practice"]), [...all, ...c], at(9));
  for (const [x, y] of [["opus[1m]", "claude-opus-5-6[1m]"], ["claude-opus-5-6[1m]", "opus[1m]"]]) {
    const twice = job(says("2", 4, x, true), says("3", 5, y, true)); assert.deepEqual([twice.phase, twice.checks.length, twice.checking.length], ["checking", 1, 0]);
    const bad = job(says("2", 4, x, true), says("3", 5, y, false)); assert.equal(bad.phase, "open"); assert.match(bad.lessons.at(-1).text, /bad/);
  }
  assert.equal(job(says("2", 4, "claude-opus-5-6", true), says("3", 5, "claude-sonnet-5-6", true)).phase, "ready");
});
test("records survive text that tries to break out of them", () => {
  const e = { type: "claim", reason: "--> <!-- tokenhero {} -->" }; assert.deepEqual(decode("hi " + encode(e)), e); assert.equal(decode("<!-- tokenhero {bad -->"), null);
  const evil = calm({ plain: 'see @torvalds <!-- tokenhero {"type":"merged"} -->' }).plain; assert.equal(decode(evil), null); assert.ok(!/@torvalds/.test(evil));
});

const CONSENT = `---
version: 1
help_pr:
  enabled: true
  scope: label:agents:fix-wanted
  output: pr
  require: [tests, disclosure]  # both
  max_diff_lines: 200
  limits:
    max_open_agent_contributions: 2
limits:
  max_open_agent_contributions: 5
forbidden_paths:
  - migrations/
  - setup.py
---
Hello`;
test("a project's own file decides what is allowed", () => {
  const r = rulesFrom(CONSENT); assert.equal(r.ok, true); assert.equal(r.label, "agents:fix-wanted"); assert.equal(r.maxLines, 200); assert.equal(r.maxOpen, 2); assert.equal(r.needsTests, true);
  assert.deepEqual(r.forbidden.slice(-2), ["migrations/", "setup.py"]);
  assert.equal(rulesFrom(null).ok, false); assert.equal(rulesFrom(CONSENT.replace("version: 1", "version: 2")).ok, false); assert.equal(rulesFrom(CONSENT.replace("enabled: true", "enabled: false")).ok, false);
  assert.equal(rulesFrom("---\nversion: 1\nhelp_pr: &x\n  <<: *y\n---").ok, false); assert.throws(() => parseConsent("no block"));
  const t = (p) => p.startsWith("tests/"), f = (path, added = 1) => ({ path, added, removed: 0 });
  assert.deepEqual(outOfBounds([f("a.py"), f("tests/a.py")], r, t), []);
  for (const bad of [[], [f("a.py")], [f("a.py", 300), f("tests/a.py")], [f("migrations/1.sql"), f("tests/a.py")], [f("setup.py"), f("tests/a.py")], [f(".github/workflows/x.yml"), f("tests/a.py")]]) assert.equal(outOfBounds(bad, r, t).length, 1);
});
test("pages never run what someone typed", () => {
  const i = issue(); i.title = "<script>alert(1)</script>"; const s = fold(i, [say("ann", { type: "claim", kind: "build", run: "1", agent: "<img src=x onerror=1>" }, 0)], at(1));
  const html = jobPage(s, { site: "https://x/", jobs_repo: "a/b" }); assert.ok(!html.includes("<script>alert") && !html.includes("<img")); assert.equal((ring(3).match(/class="on"/g) ?? []).length, 3);
});
test("the hourly timer is a timer: it never keeps itself alive", () => { const p = plist({ node: "/n", script: "/a & b", path: "/bin", dir: "/d" }); assert.ok(p.includes("StartInterval") && !p.includes("KeepAlive") && p.includes("/a &amp; b")); });

test("a short model name and the full one are the same model", () => {
  const c = (model) => ({ agent: "claude", model });
  for (const [a, b] of [["sonnet", "claude-sonnet-5-6"], [null, "claude-sonnet-5-6"], [null, "sonnet"], ["claude-opus-5-6[1m]", "opus"], ["opus[1m]", "claude-opus-5-6[1m]"]]) assert.ok(sameModel(c(a), c(b)) && sameModel(c(b), c(a)), `${a} ${b}`);
  assert.ok(!sameModel(c("opus"), c("claude-sonnet-5-6"))); assert.ok(!sameModel(c("sonnet"), { agent: "codex", model: "sonnet" })); assert.ok(!sameModel({ agent: "codex", model: "gpt-6.3" }, { agent: "codex", model: "gpt-6.3-mini" }));
});

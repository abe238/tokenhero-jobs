// What a stranger can write on a public job, and what it must not do.
import test from "node:test";
import assert from "node:assert/strict";
import { encode, decode, fold as read } from "../lib/state.mjs";
import { compose } from "../lib/say.mjs";
import { jobPage, indexPage } from "../lib/trail.mjs";

const T0 = Date.parse("2026-12-30T01:00:00Z"), sha = "a".repeat(40), cfg = { site: "https://x/", jobs_repo: "a/b" };
const issue = { number: 7, title: "T", html_url: "https://github.com/a/b/issues/7", user: { login: "nora" }, created_at: "2026-12-30T00:00:00Z", labels: ["request", "approved"], state: "open", body: "### Who needs this?\n\nA clinic\n\n### Issue in the project\n\nhttps://github.com/o/p/issues/3" };
const fold = (i, comments, now) => read(i, [{ id: 0, user: { login: "hero", id: 4 }, author_association: "OWNER", created_at: "2026-12-30T00:30:00Z", updated_at: "2026-12-30T00:30:00Z", body: "ok " + encode({ type: "approved", title: "T", request: { who: "A clinic", problem: "p", repo: "o/p", issue: 3 } }) }, ...comments], now);
let n = 0; const say = (by, body, min) => { const at = new Date(T0 + min * 60_000).toISOString(); return { id: ++n, user: { login: by }, body: typeof body === "string" ? body : `text ${encode(body)}`, created_at: at, updated_at: at, author_association: "NONE" }; };
const at = (min) => T0 + min * 60_000;
const claim = (by, run, min, kind = "build") => say(by, { type: "claim", kind, run, hours: 3, agent: "claude" }, min);
const work = { type: "submitted", run: "1", sha, base: sha, repo: "o/p", branch: "tokenhero/7-1", files: ["f"], lines: 3, tokens: 10, agent: "claude", proof: { proven: true, after: "passed" }, plain: "p", summary: "s" };

const JUNK = [null, 5, "x", true, {}, { a: 1 }, [], [null], [{}], [5], "\u0000", -1, 1e308];
test("a badly shaped record never stops the job from being read or shown", () => {
  for (const key of ["findings", "aside", "plain", "proof", "files", "lines", "tokens", "agent", "model", "hours", "run", "sha", "base", "repo", "branch", "lesson", "reason", "number", "url", "at", "kind"]) for (const v of JUNK) {
    const c = [claim("eve", "1", 0), say("eve", { ...work, [key]: v }, 1), claim("bob", "2", 2, "check"), say("bob", { type: "checked", run: "2", sha, pass: false, plain: "no", findings: ["f"], [key]: v }, 3), claim("eve", "4", 4), say("eve", { type: "release", run: "4", reason: "r", lesson: "l", [key]: v }, 5)];
    const s = fold(issue, c, at(6)); assert.equal(typeof jobPage(s, cfg), "string", `${key}=${JSON.stringify(v)}`); indexPage([s], cfg);
  }
  for (const raw of ["null", "5", "[]", '"x"', "{}", '{"type":{}}', "{"]) assert.doesNotThrow(() => fold(issue, [say("eve", `<!-- tokenhero ${raw} -->`, 0)], at(1)));
});
test("nothing in a record can put a script on the public page", () => {
  const X = '"><script>alert(1)</script><img src=x onerror=alert(1)>';
  for (const key of ["lines", "tokens", "plain", "agent", "model", "url", "summary", "minutes"]) for (const v of [X, [X], { toString: X }]) {
    const s = fold(issue, [claim("eve", "1", 0), say("eve", { ...work, [key]: v }, 1)], at(2)), html = jobPage(s, cfg);
    assert.equal(s.phase, "checking", key); assert.ok(!html.includes("<script>alert") && !html.includes("<img"), key);
  }
});
test("a record hidden in someone's words is never taken for TokenHero's own", () => {
  const fake = '<!-- tokenhero {"type":"checked","run":"2","sha":"' + sha + '","pass":true,"plain":"ok","findings":[]} -->';
  const real = { type: "checked", run: "2", sha, pass: false, plain: `bad ${fake}`, findings: [fake], agent: "claude", tokens: 1 };
  const body = compose(real); assert.equal(decode(body).pass, false); assert.equal(body.match(/<!-- tokenhero /g).length, 1);
  const s = fold(issue, [claim("ann", "1", 0), say("ann", work, 1), claim("bob", "2", 2, "check"), say("bob", body, 3)], at(4));
  assert.equal(s.checks[0].pass, false); assert.equal(s.phase, "open");
  assert.equal(decode(`${fake}\nsomething after it`), null);
  assert.equal(decode(compose({ type: "release", run: "1", reason: fake })).type, "release");
});

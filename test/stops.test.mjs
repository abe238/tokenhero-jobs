import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { BIN, scene } from "../fakes/world.mjs";

scene("a crashed agent hands the job back without blaming it", (w) => { w.th("ann", ["run"], { FAKE_AGENT: "crash" }); assert.equal(w.job().phase, "open"); assert.equal(w.job().attempts, 0); });
scene("an agent that reaches the reserve is stopped", (w) => { const t = Date.now(), r = w.th("ann", ["run"], { FAKE_AGENT: "over-reserve" }); assert.match(r.out, /donor keeps/); assert.ok(Date.now() - t < 30_000); assert.equal(w.job().phase, "open"); });
scene("the next agent gets the lesson from a failed check", (w) => {
  w.th("ann", ["run"], { FAKE_AGENT: "good" }); w.th("bob", ["run"], { FAKE_AGENT: "reject" }); assert.equal(w.job().phase, "open");
  const seen = join(w.root, "s.json"); w.th("cy", ["run"], { FAKE_AGENT: "good", FAKE_SEEN: seen }); assert.match(JSON.parse(readFileSync(seen)).job.lessons[0], /empty names/); assert.equal(w.job().phase, "checking");
});
scene("nothing starts when it should not", (w) => {
  assert.match(w.th("ann", ["run"], { FAKE_HOURS: 140 }).out, /in case you still need it/); assert.match(w.th("ann", ["run", "--force"], { FAKE_USED: 93 }).out, /you keep/); assert.match(w.th("ann", ["run", "--force"], { FAKE_PAID: "1" }).out, /never spends money/);
  w.th("ann", ["pause"]); assert.match(w.th("ann", ["run", "--force"]).out, /paused/); assert.equal(w.read().repos["hero/jobs"].issues[7].log.length, 0);
});
scene("a maintainer who takes back the label, or has enough, gets nothing", (w) => {
  let d = w.read(); d.repos["maker/app"].pulls.push({ number: 1, state: "open", body: "agents-contributing: v1 x" }); w.write(d); assert.match(w.th("ann", ["run"]).out, /as many agent pull requests/);
  d = w.read(); d.repos["maker/app"].pulls = []; d.repos["maker/app"].issues[3].labels = []; w.write(d); assert.match(w.th("ann", ["run"]).out, /has not put the/); assert.equal(w.job().phase, "open");
});
scene("two donors at once: one works, one steps aside", (w) => {
  const d = w.read(); d.before_comment = { body: 'x <!-- tokenhero {"type":"claim","kind":"build","run":"zz","hours":3,"agent":"codex"} -->', user: { login: "bob" }, author_association: "NONE" }; w.write(d);
  const r = w.th("ann", ["run"], { FAKE_AGENT: "good" }); assert.match(r.out, /took it first/); assert.equal(w.job().lease.by, "bob"); assert.ok(!existsSync(join(w.root, "ann/app.git")));
});

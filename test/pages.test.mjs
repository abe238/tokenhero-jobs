import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { BIN, scene } from "../fakes/world.mjs";

scene("three bad hourly starts switch the schedule off until a person resumes", (w) => {
  const bad = { TOKENHERO_CLAUDE: "/does/not/exist" }; for (let i = 0; i < 3; i++) assert.equal(w.th("ann", ["run", "--scheduled"], bad).code, 1);
  let r = w.th("ann", ["run", "--scheduled"], { FAKE_AGENT: "good" }); assert.equal(r.out, ""); assert.equal(w.job().phase, "open");
  w.th("ann", ["resume"]); r = w.th("ann", ["run", "--scheduled"], { FAKE_AGENT: "good" }); assert.equal(w.job().phase, "checking", r.out);
});
scene("a second run on the same computer waits its turn", async (w) => {
  w.th("ann", ["history"]); const child = spawn(process.execPath, [BIN, "run", "--job", "7"], { env: w.environ("ann", { FAKE_AGENT: "over-reserve", FAKE_USED: 50 }) }); const over = new Promise((r) => child.on("close", r));
  for (let i = 0; i < 100 && !existsSync(join(w.root, "home-ann/running.pid")); i++) await new Promise((r) => setTimeout(r, 50));
  assert.match(w.th("ann", ["run", "--job", "7"]).out, /already working/); await over; assert.ok(!existsSync(join(w.root, "home-ann/running.pid")));
});
scene("merges, releases and the public pages follow what the project did", (w) => {
  for (const [who, a] of [["ann", "good"], ["bob"], ["cy"]]) w.th(who, ["run", "--job", "7"], { FAKE_AGENT: a }); w.th("ann", ["send", "7"]);
  const run = () => w.th("hero", ["sync", "--out", join(w.root, "site")]);
  assert.equal(run().code, 0); assert.equal(w.job().phase, "sent");
  let d = w.read(); Object.assign(d.repos["maker/app"].pulls[0], { state: "closed", merged_at: new Date().toISOString(), merge_commit_sha: "f".repeat(40), merged_by: { login: "maker" } }); d.repos["maker/app"].releases = [{ tag_name: "v0.9", published_at: new Date(Date.now() + 1e6).toISOString(), html_url: "r" }]; w.write(d);
  run(); assert.equal(w.job().phase, "merged"); // v0.9 does not contain it
  d = w.read(); d.repos["maker/app"].releases.unshift({ tag_name: "v1.0", published_at: new Date(Date.now() + 2e6).toISOString(), html_url: "r1" }); d.repos["maker/app"].contains = { "v1.0": true }; w.write(d);
  run(); assert.equal(w.job().released.tag, "v1.0"); const events = w.read().repos["hero/jobs"].issues[7].log.length; run(); assert.equal(w.read().repos["hero/jobs"].issues[7].log.length, events);
  const html = readFileSync(join(w.root, "site/t/7/index.html"), "utf8"); assert.match(html, /5 of 6/); assert.match(html, /Did it work for you\?/); assert.ok(existsSync(join(w.root, "site/d/ann/index.html")));
  // Nothing on the pages is cut off: not a job's title in the list, and not the line on its page.
  const read = (f) => readFileSync(join(w.root, "site", f), "utf8"); assert.ok(read("index.html").includes(`<span class="q">${w.job().title}</span>`)); assert.doesNotMatch(read("style.css") + read("trail.js"), /line-clamp|text-overflow|clip-?path/i);
});
scene("someone else's merged pull request can't be passed off as the job's", (w) => {
  for (const [who, a] of [["ann", "good"], ["bob"], ["cy"]]) w.th(who, ["run", "--job", "7"], { FAKE_AGENT: a }); w.th("ann", ["send", "7"]);
  const d = w.read(); Object.assign(d.repos["maker/app"].pulls[0], { state: "closed", merged_at: new Date().toISOString(), merge_commit_sha: "f".repeat(40), head: "maker:other" }); w.write(d);
  w.th("hero", ["sync", "--out", join(w.root, "site")]); assert.equal(w.job().phase, "closed"); assert.equal(w.job().merged, null);
});

// What people read here follows TokenHero's language guide: test/words.json holds the words it avoids, and what to say instead.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { scene } from "../fakes/world.mjs";
import { parseRequest } from "../lib/state.mjs";
import { join } from "node:path";
import { indexPage } from "../lib/trail.mjs";
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8"), WORDS = JSON.parse(read("test/words.json")).words;
const check = (name, text) => { for (const [avoid, say, re] of WORDS) { const hit = text.replace(/\bhero(\/|\.example)|github\.com\/hero\b/g, "").match(new RegExp(re, "i")); assert.ok(!hit, `${name}: "${hit?.[0]}". The guide avoids: ${avoid}. Say: ${say}`); } };

test("the pages, forms and guides people read follow the language guide", () => {
  assert.throws(() => check("x", "We save lives in the village")); assert.ok(WORDS.length >= 15);
  for (const f of ["README.md", "SAFETY.md", "SECURITY.md", "CONTRIBUTING.md", "CREDITS.md", "later/request.yml", "lib/say.mjs", "lib/terms.mjs", "bin/tokenhero.mjs", "web/ga.js", "skill/SKILL.md", ...readdirSync(new URL("../projects/", import.meta.url)).map((p) => `projects/${p}`)]) check(f, read(f));
});
test("every question in the form reaches the job", () => {
  const labels = [...read("later/request.yml").matchAll(/id: (who|problem|affects|done|issue)\s+attributes: \{ label: "([^"]+)"/g)]; assert.equal(labels.length, 5);
  const r = parseRequest({ body: labels.map(([, id, l]) => `### ${l}\n\n${id === "issue" ? "https://github.com/a/b/issues/3" : `the ${id}`}`).join("\n\n") });
  assert.deepEqual(r, { who: "the who", problem: "the problem", done_when: "the done", affects: "the affects", repo: "a/b", issue: 3 });
});
test("while requests are closed, nothing invites strangers or points to terms that are not out", () => {
  const t = JSON.parse(read("tokenhero.json")); if (t.requests || t.terms) return;
  assert.match(read(".github/ISSUE_TEMPLATE/config.yml"), /blank_issues_enabled: false/); assert.deepEqual(readdirSync(new URL("../.github/ISSUE_TEMPLATE/", import.meta.url)), ["config.yml"]);
  for (const f of ["README.md", "SAFETY.md", "SECURITY.md", "CONTRIBUTING.md", "CREDITS.md", "skill/SKILL.md"]) assert.ok(!/tokenhero\.org\/terms|issues\/new/.test(read(f)), f);
  const closed = indexPage([], { ...t, jobs_repo: "a/b" }); assert.match(closed, /isn’t open to others yet/); assert.match(read("README.md"), /isn't open to others yet/); assert.ok(!/npx/.test(read("README.md"))); assert.ok(!/npx|issues\/new|\/terms/.test(closed)); assert.ok(!/ga\.js|Analytics/.test(indexPage([], { ...t, privacy: undefined })), "no visit counting without a privacy page"); assert.match(indexPage([], { ...t, privacy: "https://x.example/privacy", disclaimer: "https://x.example/no" }), /ga\.js[^]*Analytics[^]*x\.example\/privacy[^]*x\.example\/no/); assert.match(indexPage([], { ...t, jobs_repo: "a/b", requests: true }), /tokenhero\.org\/start[^]*issues\/new/);
});
scene("the job pages and the pull request follow the language guide", (w) => {
  for (const [who, a] of [["ann", "good"], ["bob"], ["cy"]]) w.th(who, ["run", "--job", "7"], { FAKE_AGENT: a }); check("the pull request", w.th("ann", ["send", "7", "--preview"]).out); w.th("ann", ["send", "7"]);
  w.th("hero", ["sync", "--out", join(w.root, "site")]); const d = join(w.root, "site");
  for (const f of readdirSync(d, { recursive: true }).filter((f) => f.endsWith(".html"))) check(f, readFileSync(join(d, f), "utf8"));
});

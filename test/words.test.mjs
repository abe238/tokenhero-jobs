// What people read here follows TokenHero's language guide: test/words.json holds the words it avoids, and what to say instead.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { scene } from "../fakes/world.mjs";
import { parseRequest } from "../lib/state.mjs";
import { join } from "node:path";
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8"), WORDS = JSON.parse(read("test/words.json")).words;
const check = (name, text) => { for (const [avoid, say, re] of WORDS) { const hit = text.replace(/\bhero(\/|\.example)|github\.com\/hero\b/g, "").match(new RegExp(re, "i")); assert.ok(!hit, `${name}: "${hit?.[0]}". The guide avoids: ${avoid}. Say: ${say}`); } };

test("the pages, forms and guides people read follow the language guide", () => {
  assert.throws(() => check("x", "We save lives in the village")); assert.ok(WORDS.length >= 15);
  for (const f of ["README.md", "SAFETY.md", "SECURITY.md", "CONTRIBUTING.md", "CREDITS.md", ".github/ISSUE_TEMPLATE/request.yml", "lib/say.mjs", "lib/terms.mjs", "bin/tokenhero.mjs", "web/ga.js", "skill/SKILL.md", ...readdirSync(new URL("../projects/", import.meta.url)).map((p) => `projects/${p}`)]) check(f, read(f));
});
test("every question in the form reaches the job", () => {
  const labels = [...read(".github/ISSUE_TEMPLATE/request.yml").matchAll(/id: (who|problem|affects|done|issue)\s+attributes: \{ label: "([^"]+)"/g)]; assert.equal(labels.length, 5);
  const r = parseRequest({ body: labels.map(([, id, l]) => `### ${l}\n\n${id === "issue" ? "https://github.com/a/b/issues/3" : `the ${id}`}`).join("\n\n") });
  assert.deepEqual(r, { who: "the who", problem: "the problem", done_when: "the done", affects: "the affects", repo: "a/b", issue: 3 });
});
scene("the job pages and the pull request follow the language guide", (w) => {
  for (const [who, a] of [["ann", "good"], ["bob"], ["cy"]]) w.th(who, ["run"], { FAKE_AGENT: a }); check("the pull request", w.th("ann", ["send", "7", "--preview"]).out); w.th("ann", ["send", "7"]);
  w.th("hero", ["sync", "--out", join(w.root, "site")]); const d = join(w.root, "site");
  for (const f of readdirSync(d, { recursive: true }).filter((f) => f.endsWith(".html"))) check(f, readFileSync(join(d, f), "utf8"));
});

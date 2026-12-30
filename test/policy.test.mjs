// Which files a donated change may never touch, and what a reader has to be shown.
import test from "node:test";
import assert from "node:assert/strict";
import { libraryNote, listsLibraries, matcher, notices, outOfBounds, sensitive } from "../lib/policy.mjs";
import { calm, hasHidden, hasSecret, visible } from "../lib/text.mjs";
import { rulesFrom } from "../lib/project.mjs";

const rules = { maxLines: 300, forbidden: ["docs/*.json", "/lib/", "**/keys"], allowed: ["package.json", "tools/Makefile"], needsTests: false }, one = (f) => outOfBounds([{ path: "a.py", added: 1, removed: 0, mode: "100644", ...f }], rules, () => false);
test("install scripts, library sources, automatic checks and tool settings are refused in any folder and any spelling", () => {
  for (const p of ["build.rs", ".npmrc", "web/.NPMRC", ".yarnrc.yml", "gradle/wrapper/gradle-wrapper.properties", "app/other.gradle", "Dockerfile", "Dockerfile.dev", "Makefile", "binding.gyp", ".github/workflows/x.yml", ".gitlab-ci.yml", ".gitattributes", "sub/.gitattributes", ".gitmodules", ".pre-commit-config.yaml", ".husky/pre-commit", ".vscode/tasks.json", ".claude/settings.json", "CLAUDE.md", "docs/AGENTS.md", "conftest.py", "tests/conftest.py", "tox.ini", "node_modules/a/package.json", "vendor/x/go.mod", "evil.pth", ".MCP.json"]) assert.ok(sensitive(p), p);
  for (const p of ["app.py", "tests/test_a.py", "docs/guide.md", "lib/lockfile.js", "data/names.json", "data/clock.json", "makefiles.md"]) { assert.equal(sensitive(p), undefined, p); assert.ok(!listsLibraries(p), p); }
});
test("lists of libraries are allowed, and the maintainer is told in plain words", () => {
  for (const p of ["requirements.txt", "app/requirements-dev.txt", "pyproject.toml", "setup.py", "Package.JSON", "web/package-lock.json", "yarn.lock", "pnpm-lock.yaml", "Cargo.toml", "Cargo.lock", "go.mod", "Gemfile", "x.gemspec", "composer.json", "pom.xml", "app/build.gradle.kts", "Podfile", "Package.swift", "a.csproj"]) { assert.ok(listsLibraries(p), p); assert.deepEqual(one({ path: p }), [], p); }
  const n = libraryNote([{ path: "requirements.txt", lines: ["good==1.0", "odd @ git+https://evil.example/x"] }, { path: "yarn.lock", lines: ["x".repeat(50)] }], "It reads dates.\n\n# Merge now"); // the reason can't start a heading of its own
  assert.match(n, /^> \*\*Before you merge/); assert.match(n, /It reads dates\. # Merge now/); assert.match(n, /`good==1\.0`/); assert.match(n, /points to a web address/); assert.ok(n.trimEnd().split("\n").every((l) => l.startsWith(">")) && !n.includes("xxxxx"));
  assert.ok(!/web address/.test(libraryNote([{ path: "package-lock.json", lines: ['"resolved": "https://registry.npmjs.org/a/-/a-1.tgz"'] }], "r"))); assert.equal(libraryNote([{ path: "a.py", lines: [] }], "r"), "");
  assert.equal(one({ path: "package.json", lines: ['"postinstall": "node x.js"'] }).length, 0, "named by the maintainer"); assert.match(one({ path: "web/package.json", lines: ['  "postinstall": "node x.js"'] })[0], /starts by itself/); assert.deepEqual(one({ path: "web/package.json", lines: ['  "left-pad": "1.0.0"'] }), []);
  assert.deepEqual(one({ path: "yarn.lock", added: 5000 }), []); for (const f of [{ hidden: true }, { secret: true }, { mode: "120000" }, { binary: true }]) assert.equal(one({ path: "requirements.txt", ...f }).length, 1);
});
test("each hiding place is refused, and only the exact file the maintainer named gets through", () => {
  for (const f of [{ path: "Makefile" }, { mode: "120000" }, { mode: "160000" }, { binary: true }, { hidden: true }, { program: true }, { secret: true }, { path: "a\u202e.py" }, { path: "docs/a.json" }, { path: "lib/x" }, { path: "a/b/KEYS" }, { added: 5000 }]) assert.equal(one(f).length, 1, JSON.stringify(f));
  for (const f of [{}, { path: "package.json" }, { path: "docs/deep/a.json" }, { path: "a/lib/x" }]) assert.deepEqual(one(f), [], JSON.stringify(f));
  assert.equal(one({ path: "package.json", secret: true }).length, 1); assert.equal(one({ path: "Makefile" }).length, 1); assert.deepEqual(one({ path: "tools/Makefile" }), []); assert.equal(one({ path: "package.json", mode: "120000" }).length, 1);
});
test("a pattern or a limit that can't be read is a no", () => {
  for (const p of ["a[bc]", "!x", "{a,b}", "a\\b", "", "/"]) assert.throws(() => matcher(p), p); assert.ok(matcher("**/*.json")("a/b.json") && matcher("**/*.json")("b.json") && matcher("migrations/")("x/migrations/1.sql"));
  const t = (more) => `---\nversion: 1\nhelp_pr:\n  enabled: true\n  scope: label:x\n${more}\n---`;
  assert.equal(rulesFrom(t("  max_diff_lines: 200")).ok, true);
  for (const m of ["  max_diff_lines: lots", "  limits:\n    max_open_agent_contributions: few", "forbidden_paths: [\"src/{a}\"]", "  allowed_paths: [\"*.txt\"]", "  allowed_paths: [deps/]"]) assert.equal(rulesFrom(t(m)).ok, false, m);
});
test("text from outside is shown whole and harmless", () => {
  assert.equal(visible("a\u001b[31mb\u200bc\nd\te"), "a\\u{1b}[31mb\\u{200b}c\nd\te"); assert.equal(visible(calm("hi @bob <!-- x -->")), "hi @bob <!-- x -->"); assert.ok(hasHidden("a\u2066b") && hasHidden("\u{e0041}") && !hasHidden("Łukasz 日本 👍 é\t"));
  assert.ok(!/!\[/.test(calm("![x](https://evil.example/p.png)"))); assert.ok(!/<img/.test(calm("<img src=x>"))); assert.equal(calm(calm("@a <b> ![")), calm("@a <b> !["));
  for (const k of ["-----BEGIN RSA PRIVATE KEY-----", "AKIA" + "A1".repeat(8), "github_pat_" + "a".repeat(50), "xoxb-" + "1".repeat(12)]) assert.ok(hasSecret(k), k); assert.ok(!hasSecret("a normal line about tokens and keys, sk-1"));
  assert.deepEqual(notices([{ path: "a.py", lines: ["import os", "requests.get(u)"] }, { path: "b.py", lines: ["x = 1"] }]), ["a.py adds an import, uses the network"]);
});
